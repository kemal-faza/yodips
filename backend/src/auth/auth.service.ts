import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { HttpException, HttpStatus } from '@nestjs/common';
import { createHash } from 'crypto';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { ERROR_CODES } from '../common/error-codes';
import {
  generateSessionGeneration,
  isClientId,
  isSessionGeneration,
  isStoredClientId,
  LEGACY_CLIENT_ID,
} from '../session/session-contract';
import type { SessionRef } from '../session/session-contract';
import { sameCapturedSession, SessionStore } from '../session/session-store';
import { readLiveSession, sessionDead } from '../session/live-session';
import { KulonService } from '../kulon/kulon.service';
import { SiapService } from '../siap/siap.service';
import { HandoffDto } from './dto/handoff.dto';
import { UpstreamSessionRenewalDto } from './dto/upstream-session-renewal.dto';
import { CachePolicy } from '../cache/cache-policy';
import {
  createNoopTelemetryRuntime,
  elapsedMs,
  recordTelemetry,
  TELEMETRY_RUNTIME,
  type TelemetryRuntime,
} from '../observability/telemetry';
import type { CacheReadEventInput } from '../observability/telemetry-contract';

const MAX_PROBE_CACHE_ENTRIES = 1000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly probeCache = new Map<string, { valid: boolean; at: number }>();
  private readonly runtime: TelemetryRuntime;

  /** Cookie values never sit in the map key (heap-dump/PII safety). */
  private probeCacheKey(sub: string, service: string, cookie: string): string {
    const digest = createHash('sha256').update(cookie, 'utf8').digest('hex');
    return `${sub}:${service}:${digest}`;
  }

  constructor(
    private readonly sessionStore: SessionStore,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly kulon: KulonService,
    private readonly siap: SiapService,
    @Optional() @Inject(TELEMETRY_RUNTIME) runtime?: TelemetryRuntime,
  ) {
    this.runtime = runtime ?? createNoopTelemetryRuntime();
  }

  /**
   * Remote-production login: accept session cookies already captured on the
   * user's device (via the capture tool). No credentials ever reach the backend.
   * Verify the Kulon session, derive identity, store per-user, issue a JWT.
   *
   * The Kulon probe is retried on `stale` because after the SSO→Kulon cascade
   * the MoodleSession cookie is set BEFORE the Kulon session is fully
   * established (a few seconds of in-flight redirects). A single immediate
   * probe would reject a perfectly fresh login. `no-cookie` is NOT retried —
   * waiting cannot conjure a cookie that was never sent.
   */
  async handleSessionHandoff(dto: HandoffDto) {
    const clientId = this.resolveHandoffClientId(dto.clientId);
    const retryMs = Number(this.config.get('HANDOFF_KULON_RETRY_DELAY_MS') ?? 2000);
    let check = await this.kulon.checkSessionValid(dto.kulonCookie);
    for (let attempt = 1; !check.valid && check.reason === 'stale' && attempt < 3; attempt++) {
      this.logger.warn(
        `Kulon probe stale (attempt ${attempt}/3) — retrying in ${retryMs}ms`,
      );
      await new Promise((r) => setTimeout(r, retryMs));
      check = await this.kulon.checkSessionValid(dto.kulonCookie);
    }
    if (!check.valid) {
      const code = check.reason === 'no-cookie' ? 'KULON_NO_COOKIE' : 'KULON_STALE';
      throw new HttpException(
        {
          message: 'Session Kulon tidak valid. Silakan login ulang',
          code,
          reason: check.reason,
        },
        HttpStatus.UNAUTHORIZED,
      );
    }
    const derived = await this.kulon.getSessionIdentity(dto.kulonCookie);
    // B4: never trust a client-supplied identity. If we cannot derive one from
    // the Kulon session (the only verifiable source), fail instead of storing
    // the attacker's cookie under a spoofed identity.
    const identity = derived;
    if (!identity) {
      throw new HttpException(
        { message: 'Identitas tidak dapat ditentukan', code: 'IDENTITY_UNRESOLVED' },
        HttpStatus.BAD_REQUEST,
      );
    }
    // B5: validate the SIAP cookie BEFORE storing so a stale cookie is never
    // persisted (mirrors how an unverified Kulon cookie is stripped above).
    // The SIAP probe is retried on `stale` exactly like Kulon: after the
    // SSO→Kulon→SIAP cascade the `sia_app_session` cookie is set before the
    // Laravel session is fully established server-side. Without this retry, a
    // freshly-completed cascade spuriously reports hasSiap:false → the client
    // re-opens SIAP login → cookie churn → reloginCount climbs until a retry
    // happens to land after propagation. `no-cookie` is NOT retried.
    let siapCheck =
      dto.siapCookie && dto.siapCookie !== ''
        ? await this.siap.checkSessionValid(dto.siapCookie)
        : { valid: false, reason: 'no-cookie' as const };
    for (
      let attempt = 1;
      !siapCheck.valid && siapCheck.reason === 'stale' && attempt < 3;
      attempt++
    ) {
      this.logger.warn(
        `SIAP probe stale (attempt ${attempt}/3) — retrying in ${retryMs}ms`,
      );
      await new Promise((r) => setTimeout(r, retryMs));
      siapCheck = await this.siap.checkSessionValid(dto.siapCookie ?? '');
    }
    // emailSso is required to mint the SIAP API token. Fetch it from the (now
    // public) scrape of the profile — but ONLY if the SIAP session is valid, and
    // NEVER let a scrape failure fail the handoff (a stale SIAP session must not
    // block Kulon-valid logins). A missing emailSso is handled downstream by the
    // resolveSiapIdentity fallback-scrape.
    let emailSso = '';
    if (siapCheck.valid && dto.siapCookie) {
      try {
        const profile = await this.siap.fetchProfile(dto.siapCookie);
        emailSso = profile.emailSso ?? '';
      } catch {
        emailSso = ''; // ignore; resolveSiapIdentity will fallback-scrape once
      }
    }
    const capturedAt = this.runtime.wallNowMs();
    const sessionGeneration = generateSessionGeneration();
    // Cap live devices per NIM: a NEW device evicts the oldest capturedAt
    // record; a re-login of an existing device replaces its own record and
    // never counts against the cap. Never evict a different user's record.
    const existing = await this.sessionStore.listBySub(identity);
    const configuredMax = Number(this.config.get('SESSION_MAX_PER_USER') ?? 10);
    const max =
      Number.isFinite(configuredMax) && configuredMax > 0 ? configuredMax : 10;
    const hasCurrent = existing.some((s) => s.clientId === clientId);
    if (!hasCurrent && existing.length >= max) {
      const oldest = [...existing].sort((a, b) => a.capturedAt - b.capturedAt)[0];
      if (oldest) {
        await this.sessionStore.clearIfGeneration({
          sub: oldest.identity,
          clientId: oldest.clientId,
          sessionGeneration: oldest.sessionGeneration,
        });
      }
    }
    await this.sessionStore.set({
      identity,
      clientId,
      ssoCookie: dto.ssoCookie ?? '',
      microsoftCookie: dto.microsoftCookie ?? '',
      kulonCookie: dto.kulonCookie,
      siapCookie: siapCheck.valid ? dto.siapCookie ?? '' : '',
      ...(emailSso ? { emailSso } : {}),
      capturedAt,
      sessionGeneration,
    });
    const payload = { sub: identity, clientId, via: 'handoff', sessionGeneration };
    const accessToken = await this.jwt.signAsync(payload);
    return {
      accessToken,
      capturedAt,
      sessionGeneration,
      reused: false,
      hasSso: !!dto.ssoCookie,
      hasMicrosoft: !!dto.microsoftCookie,
      hasKulon: true,
      hasSiap: siapCheck.valid,
    };
  }

  /**
   * Silent JWT rotation. The incoming token may be expired (JWT_EXPIRES_IN=12h
   * is far shorter than the 7d sliding session), so verify the SIGNATURE only
   * (ignoreExpiration) and mint a fresh JWT iff BOTH the backend session record
   * is still alive AND its collision-proof `sessionGeneration` exactly matches
   * the token's `sessionGeneration` claim. A dead record, a legacy record
   * without a generation, or a generation mismatch means the user must
   * re-login (SESSION_DEAD); a missing/ill-typed claim (legacy token) is
   * INVALID_TOKEN. Re-mints are signed with the CURRENT record generation, so
   * a future-generation token can never be produced from an old one.
   * `capturedAt` is lifetime only and never binds a JWT.
   */
  async refresh(token: string) {
    let payload: {
      sub?: unknown;
      clientId?: unknown;
      sessionGeneration?: unknown;
      via?: unknown;
    };
    try {
      payload = await this.jwt.verifyAsync(token, {
        secret: this.config.get<string>('JWT_SECRET'),
        ignoreExpiration: true,
        algorithms: ['HS256'],
        issuer: 'yodips',
        audience: 'yodips-web',
      });
    } catch {
      throw new HttpException(
        { message: 'Token tidak valid', code: 'INVALID_TOKEN' },
        HttpStatus.UNAUTHORIZED,
      );
    }
    const sub = typeof payload?.sub === 'string' && payload.sub.length > 0 ? payload.sub : null;
    const generation = payload?.sessionGeneration;
    const clientId = this.resolveTokenClientId(payload?.clientId);
    if (!sub || !isSessionGeneration(generation) || !clientId) {
      throw new HttpException(
        { message: 'Token tidak valid', code: 'INVALID_TOKEN' },
        HttpStatus.UNAUTHORIZED,
      );
    }
    const ref: SessionRef = { sub, clientId, sessionGeneration: generation };
    const session = await readLiveSession(this.sessionStore, ref);
    if (!session) {
      throw sessionDead();
    }
    const accessToken = await this.jwt.signAsync({
      sub,
      clientId,
      via: typeof payload.via === 'string' ? payload.via : 'handoff',
      sessionGeneration: session.sessionGeneration,
    });
    return { accessToken };
  }

  /**
   * Replace one upstream cookie on the JWT's exact live generation. The cookie is
   * validated read-only before the store's compare-and-swap; no identity or
   * generation is accepted from the request body.
   */
  async renewUpstreamSession(
    dto: UpstreamSessionRenewalDto,
    user: { sub?: unknown; clientId?: unknown; sessionGeneration?: unknown },
  ): Promise<{ service: 'kulon' | 'siap'; status: 'renewed' }> {
    const sub =
      typeof user?.sub === 'string' && user.sub.length > 0 ? user.sub : null;
    const generation = user?.sessionGeneration;
    const clientId =
      typeof user?.clientId === 'string' && isStoredClientId(user.clientId)
        ? user.clientId
        : null;
    if (!sub || !clientId || !isSessionGeneration(generation)) throw sessionDead();
    const ref: SessionRef = { sub, clientId, sessionGeneration: generation };

    const expected = await readLiveSession(this.sessionStore, ref);
    if (
      !expected ||
      expected.identity !== sub ||
      expected.clientId !== clientId
    ) {
      throw sessionDead();
    }

    const service = dto?.service;
    if (
      (service !== 'kulon' && service !== 'siap') ||
      !isRenewableCookie(dto.cookie, service)
    ) {
      throw upstreamSessionInvalid(service);
    }

    let validation: Awaited<
      ReturnType<KulonService['validateSessionCookieForRenewal']>
    >;
    try {
      validation = service === 'kulon'
        ? await this.kulon.validateSessionCookieForRenewal(dto.cookie)
        : await this.siap.validateSessionCookieForRenewal(dto.cookie);
    } catch {
      throw upstreamUnavailable(service);
    }
    if (validation.kind === 'unavailable') throw upstreamUnavailable(service);
    if (validation.kind !== 'valid' || validation.identity !== sub) {
      throw upstreamSessionInvalid(service);
    }

    // Some upstreams re-authenticate without rotating the cookie value. A
    // validated no-op is safe only while the complete snapshot is still live.
    if (dto.cookie === (service === 'kulon' ? expected.kulonCookie : expected.siapCookie)) {
      const current = await readLiveSession(this.sessionStore, ref);
      if (!current) throw sessionDead();
      if (!sameSessionExceptOtherCookie(current, expected, service)) throw upstreamSessionConflict(service);
      this.probeCache.delete(this.probeCacheKey(sub, service, dto.cookie));
      return { service, status: 'renewed' };
    }

    const replacement = service === 'kulon'
      ? { ...expected, kulonCookie: dto.cookie }
      : { ...expected, siapCookie: dto.cookie };
    let outcome = await this.sessionStore.replaceIfUnchanged(
      ref,
      expected,
      replacement,
    );
    if (outcome === 'conflict') {
      const current = await readLiveSession(this.sessionStore, ref);
      if (!current) throw sessionDead();
      // A simultaneous renewal of the OTHER service can be merged once.
      // Never overwrite a newer cookie for this service or a new session.
      if (sameSessionExceptOtherCookie(current, expected, service)) {
        const merged = service === 'kulon'
          ? { ...current, kulonCookie: dto.cookie }
          : { ...current, siapCookie: dto.cookie };
        outcome = await this.sessionStore.replaceIfUnchanged(ref, current, merged);
      }
    }
    if (outcome === 'dead') throw sessionDead();
    if (outcome === 'conflict') throw upstreamSessionConflict(service);

    this.probeCache.delete(this.probeCacheKey(sub, service, dto.cookie));
    return { service, status: 'renewed' };
  }

  /**
   * Server-side logout. Verifies the SIGNATURE only (ignoreExpiration) so an
   * expired-but-valid JWT can still clear its session, then applies the
   * atomic session-generation semantics via `clearIfGeneration`:
   *  - valid token + live record with a MATCHING generation → cleared, ok.
   *  - valid token + no record (or expired/absolute-dead) → idempotent ok.
   *  - valid token + live record with a DIFFERENT generation, or the CAS lost
   *    to a newer record → SESSION_DEAD, newer session NEVER cleared.
   *  - missing/ill-typed claim, bad signature/iss/aud, or garbage → INVALID_TOKEN,
   *    nothing cleared.
   * `sub` comes only from the signed token (B4); a body-supplied identity is
   * never trusted.
   */
  async logout(bearerToken: string): Promise<{ ok: true }> {
    let payload: {
      sub?: unknown;
      clientId?: unknown;
      sessionGeneration?: unknown;
    };
    try {
      payload = await this.jwt.verifyAsync(bearerToken, {
        secret: this.config.get<string>('JWT_SECRET'),
        ignoreExpiration: true,
        algorithms: ['HS256'],
        issuer: 'yodips',
        audience: 'yodips-web',
      });
    } catch {
      throw new HttpException(
        { message: 'Token tidak valid', code: 'INVALID_TOKEN' },
        HttpStatus.UNAUTHORIZED,
      );
    }
    const sub = typeof payload?.sub === 'string' && payload.sub.length > 0 ? payload.sub : null;
    const generation = payload?.sessionGeneration;
    const clientId = this.resolveTokenClientId(payload?.clientId);
    if (!sub || !isSessionGeneration(generation) || !clientId) {
      throw new HttpException(
        { message: 'Token tidak valid', code: 'INVALID_TOKEN' },
        HttpStatus.UNAUTHORIZED,
      );
    }
    const cleared = await this.sessionStore.clearIfGeneration({
      sub,
      clientId,
      sessionGeneration: generation,
    });
    if (!cleared) {
      // Mismatch or CAS lost to a newer live session — never cleared.
      throw sessionDead();
    }
    this.logger.log('SSO session cleared');
    return { ok: true };
  }

  async me(user: {
    sub?: unknown;
    clientId?: unknown;
    sessionGeneration?: unknown;
    via?: unknown;
  }) {
    const sub = typeof user?.sub === 'string' && user.sub.length > 0 ? user.sub : null;
    // The one guarded read: guard validated A, but a B-replacement before this
    // read must NOT surface B's cookies/validity to an A-token. A miss (no
    // record, dead, legacy, mismatch) is unauthenticated — never a silent
    // switch to the replacement. The ref carries the device ID too, so another
    // device's live record can never answer this token.
    const session = await readLiveSession(this.sessionStore, {
      sub,
      clientId: typeof user?.clientId === 'string' ? user.clientId : null,
      sessionGeneration: user?.sessionGeneration,
    });
    const present = !!session;
    // B1: live-probe validity (Kulon/SIAP) instead of only checking cookie
    // presence. Results are cached ~60s so the boot gate & polls get accurate
    // answers without hammering upstream on every /me.
    const kulonValid =
      present && session?.kulonCookie
        ? await this.probeValid(`${sub}:kulon`, session.kulonCookie, () =>
            this.kulon.checkSessionValid(session.kulonCookie),
          )
        : false;
    const siapValid =
      present && session?.siapCookie
        ? await this.probeValid(`${sub}:siap`, session.siapCookie, () =>
            this.siap.checkSessionValid(session.siapCookie),
          )
        : false;
    // Token via='pair' (perangkat pairing) tidak mensyaratkan presence
    // ssoCookie: sesi sumber Android tidak pernah mengirimnya
    // (HandoffModels.handoffBody hanya siap+kulon) — syarat lama membuat
    // perangkat paired bounce balik ke login selamanya.
    const requireSsoCookie = user?.via !== 'pair';
    return {
      sub,
      clientId:
        session?.clientId ??
        (typeof user.clientId === 'string' ? user.clientId : null),
      authenticated: present,
      hasSso: present ? !!session?.ssoCookie : false,
      hasMicrosoft: present ? !!session?.microsoftCookie : false,
      hasKulon: kulonValid,
      hasSiap: siapValid,
      complete:
        present &&
        (!requireSsoCookie || !!session?.ssoCookie) &&
        kulonValid &&
        siapValid,
    };
  }

  /** P1 rollout flag; both a validated boolean and a raw `'true'` enable it. */
  private legacyClientEnabled(): boolean {
    const raw = this.config.get<boolean | string>(
      'SESSION_LEGACY_CLIENT_ENABLED',
    );
    return raw === true || raw === 'true';
  }

  /**
   * Handoff input is client-controlled, so an EXPLICIT malformed value (a bad
   * shape OR the reserved `legacy` sentinel) is rejected loudly — never
   * silently remapped to the legacy client. Only a missing/empty value falls
   * back to `legacy` while the rollout flag is on.
   */
  private resolveHandoffClientId(supplied: unknown): string {
    if (supplied !== undefined && supplied !== null && supplied !== '') {
      if (!isClientId(supplied)) {
        throw new HttpException(
          {
            message: 'clientId tidak valid',
            code: ERROR_CODES.INVALID_CLIENT_ID,
          },
          HttpStatus.BAD_REQUEST,
        );
      }
      return supplied;
    }
    if (this.legacyClientEnabled()) return LEGACY_CLIENT_ID;
    throw new HttpException(
      { message: 'clientId wajib diisi', code: ERROR_CODES.CLIENT_ID_REQUIRED },
      HttpStatus.BAD_REQUEST,
    );
  }

  /**
   * Token claim resolution. An absent claim maps to `legacy` while the rollout
   * flag is on (P1 tokens are minted by clients that do not send an ID yet);
   * a malformed supplied claim is INVALID_TOKEN. `legacy` is a stored-only ID,
   * accepted from a signed token only while the flag is on.
   */
  private resolveTokenClientId(raw: unknown): string | null {
    if (isClientId(raw)) return raw;
    if (raw === undefined || raw === null || raw === '') {
      return this.legacyClientEnabled() ? LEGACY_CLIENT_ID : null;
    }
    if (raw === LEGACY_CLIENT_ID && this.legacyClientEnabled()) {
      return LEGACY_CLIENT_ID;
    }
    return null;
  }

  /**
   * Run `probe()` and cache its boolean result for CachePolicy.AUTH_PROBE, keyed by
   * `key` (which embeds the user sub + service). The cookie value acts as a
   * natural invalidation signal: a changed cookie produces a different key.
   */
  private async probeValid(
    key: string,
    cookie: string,
    probe: () => Promise<{ valid: boolean }>,
  ): Promise<boolean> {
    // `key` is `${sub}:${service}`; hash the raw cookie instead of embedding it.
    const sep = key.lastIndexOf(':');
    const sub = sep >= 0 ? key.slice(0, sep) : '';
    const service = sep >= 0 ? key.slice(sep + 1) : key;
    const cacheKey = this.probeCacheKey(sub, service, cookie);
    const started = this.monotonicNowNs();
    const now = this.runtime.wallNowMs();
    const hit = this.probeCache.get(cacheKey);
    if (hit && now - hit.at < CachePolicy.AUTH_PROBE) {
      this.emitProbeRead('hit', started);
      return hit.valid;
    }
    this.emitProbeRead('miss', started);
    const result = await probe();
    if (this.probeCache.size >= MAX_PROBE_CACHE_ENTRIES) {
      const cutoff = this.runtime.wallNowMs() - CachePolicy.AUTH_PROBE;
      for (const [k, entry] of this.probeCache) {
        if (entry.at <= cutoff) this.probeCache.delete(k);
      }
      // Still full (all entries fresh): drop oldest to keep a hard bound.
      while (this.probeCache.size >= MAX_PROBE_CACHE_ENTRIES) {
        const oldest = this.probeCache.keys().next().value;
        if (oldest === undefined) break;
        this.probeCache.delete(oldest);
      }
    }
    this.probeCache.set(cacheKey, { valid: result.valid, at: this.runtime.wallNowMs() });
    return result.valid;
  }

  private emitProbeRead(outcome: 'hit' | 'miss', started: bigint): void {
    const event: CacheReadEventInput = {
      event: 'cache.read',
      cache: 'auth.probe',
      backend: 'memory',
      outcome,
      durationMs: this.durationMs(started),
    };
    recordTelemetry(this.runtime, event);
  }

  private monotonicNowNs(): bigint {
    try {
      const now = this.runtime.monotonicNowNs();
      return typeof now === 'bigint' ? now : 0n;
    } catch {
      return 0n;
    }
  }

  private durationMs(started: bigint): number {
    try {
      return elapsedMs(started, this.monotonicNowNs());
    } catch {
      return 0;
    }
  }
}

function sameSessionExceptOtherCookie(
  current: Parameters<typeof sameCapturedSession>[0],
  expected: Parameters<typeof sameCapturedSession>[1],
  service: 'kulon' | 'siap',
): boolean {
  const expectedWithOtherCookie = service === 'kulon'
    ? { ...expected, siapCookie: current.siapCookie }
    : { ...expected, kulonCookie: current.kulonCookie };
  return sameCapturedSession(current, expectedWithOtherCookie);
}

function isRenewableCookie(cookie: unknown, service: 'kulon' | 'siap'): cookie is string {
  if (
    typeof cookie !== 'string' ||
    cookie.length === 0 ||
    cookie.length > 8192 ||
    !/^[\x20-\x7e]+$/.test(cookie)
  ) {
    return false;
  }
  return cookie.split(';').some((part) => {
    const separator = part.indexOf('=');
    if (separator < 0) return false;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    const matches = service === 'kulon'
      ? /^MoodleSession(?:_[A-Za-z0-9-]+)?$/.test(name)
      : /^(?:sia_|sipp|siapp|ciapp_)/i.test(name);
    return matches && value.length > 0;
  });
}

function upstreamSessionInvalid(service?: 'kulon' | 'siap'): HttpException {
  return new HttpException(
    {
      message: `Cookie sesi ${service === 'siap' ? 'SIAP' : 'Kulon'} tidak valid`,
      code: ERROR_CODES.UPSTREAM_SESSION_INVALID,
    },
    HttpStatus.UNPROCESSABLE_ENTITY,
  );
}

function upstreamSessionConflict(service: 'kulon' | 'siap'): HttpException {
  return new HttpException(
    {
      message: `Sesi berubah saat pembaruan ${service === 'siap' ? 'SIAP' : 'Kulon'} diproses`,
      code: ERROR_CODES.UPSTREAM_SESSION_CONFLICT,
    },
    HttpStatus.CONFLICT,
  );
}

function upstreamUnavailable(service: 'kulon' | 'siap'): HttpException {
  return new HttpException(
    {
      message: `Sesi ${service === 'siap' ? 'SIAP' : 'Kulon'} tidak dapat diverifikasi saat ini`,
      code: ERROR_CODES.UPSTREAM_UNAVAILABLE,
    },
    HttpStatus.BAD_GATEWAY,
  );
}
