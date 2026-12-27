import { readFileSync, statSync } from 'fs';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export enum Env {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

/** Reject the shipped placeholder and trivially weak secrets in production. */
function isWeakJwtSecret(secret: string): boolean {
  const normalized = secret.trim().toLowerCase();
  if (!normalized) return true;
  if (normalized === 'change-me-in-production-32chars-min') return true;
  if (
    normalized.includes('change-me') ||
    normalized.includes('changeme') ||
    normalized.includes('placeholder')
  ) {
    return true;
  }
  // A single repeated character (e.g. 32 x "a") is not a usable secret.
  return new Set(normalized).size < 8;
}

/**
 * Parse boolean env vars BEFORE `enableImplicitConversion` touches them.
 *
 * class-transformer converts with `Boolean(value)`, so the string `'false'`
 * becomes `true` — a config var that looks disabled would silently enable the
 * feature (observed in production with SESSION_KEEPALIVE_ENABLED). Normalising
 * here (an empty value means false) keeps the validated config honest for
 * every `ConfigService.get<boolean>()` consumer and rejects typos loudly.
 */
function parseBooleanEnv(key: string, value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0' || normalized === '') {
    return false;
  }
  throw new Error(`${key} must be one of true/false/1/0`);
}

const BOOLEAN_ENV_KEYS = [
  'CAPTURE_REUSE_ENABLED',
  'SESSION_KEEPALIVE_ENABLED',
  'NOTIFICATIONS_ENABLED',
  'WEB_PUSH_ENABLED',
  'SESSION_LEGACY_CLIENT_ENABLED',
  'REDIS_TLS_VERIFY',
] as const;

function validateRedisTlsCa(value: string): void {
  const trimmed = value.trim();
  if (!trimmed) throw new Error('REDIS_TLS_CA must not be empty when set');
  let pem = trimmed;
  if (!trimmed.includes('-----BEGIN CERTIFICATE-----')) {
    try {
      if (!statSync(trimmed).isFile()) throw new Error('not a file');
      pem = readFileSync(trimmed, 'utf8');
    } catch {
      throw new Error('REDIS_TLS_CA must be a PEM certificate or a readable file path');
    }
  }
  if (
    !pem.includes('-----BEGIN CERTIFICATE-----') ||
    !pem.includes('-----END CERTIFICATE-----')
  ) {
    throw new Error('REDIS_TLS_CA must contain a PEM certificate');
  }
}

export class EnvConfig {
  @IsEnum(Env)
  NODE_ENV: Env = Env.Production;

  @IsString()
  @IsNotEmpty()
  SSO_BASE_URL: string;

  @IsString()
  @IsNotEmpty()
  SSO_LOGIN_PATH: string = '/sso/auth_v2';

  @IsString()
  @IsNotEmpty()
  @MinLength(32)
  JWT_SECRET: string;

  @IsString()
  JWT_EXPIRES_IN: string = '12h';

  @IsOptional()
  @Min(1)
  PORT: number = 3000;

  // Microsoft Entra (legacy OIDC; required only outside production)
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  MS_TENANT_ID?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  MS_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  MS_CLIENT_SECRET?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  MS_REDIRECT_URI?: string;

  // Playwright and interactive browser settings are dev/test-only.
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  CDP_URL?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  SSO_DASHBOARD_URL?: string;

  // Interactive login (headed browser)
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  SSO_LOGIN_URL?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  CHROME_PROFILE_DIR?: string;

  // Browser binary for the interactive login window (optional — code defaults
  // to Google Chrome). Declared here or `whitelist` strips it → fallback Chrome.
  @IsOptional()
  @IsString()
  CHROME_PATH?: string;

  // How long the interactive capture waits for a valid Kulon session (ms).
  @IsOptional()
  @Min(1000)
  SSO_CAPTURE_TIMEOUT_MS: number = 180000;

  @IsOptional()
  @IsBoolean()
  /** Allow the deprecated single-session auto-reuse path in POST /api/auth/sso/capture.
   *  Default OFF — do NOT enable in production (an unauthenticated caller with a
   *  single-session store could otherwise receive another user's session+JWT). */
  CAPTURE_REUSE_ENABLED?: boolean;

  // ---- Device pairing -------------------------------------------------------
  /** Origin frontend utk URL absolut (qrUrl pairing). Opsional; kosong = qrUrl relatif (dev). */
  @IsOptional()
  @IsString()
  FRONTEND_BASE_URL?: string;

  /** Umur kode pairing (ms). Default 10 menit. */
  @IsOptional()
  @Min(30_000)
  PAIRING_TTL_MS: number = 600_000;

  // Session store persistence
  @IsIn(['memory', 'redis'])
  SESSION_BACKEND: 'memory' | 'redis' = 'memory';

  @IsOptional()
  @IsString()
  REDIS_URL?: string;

  /** CA Redis ber-TLS: isi PEM atau path file PEM; mengaktifkan verifikasi CA. */
  @IsOptional()
  @IsString()
  @MaxLength(65536)
  REDIS_TLS_CA?: string;

  /** Opt-in strict TLS dengan system CA (Heroku self-signed butuh REDIS_TLS_CA). */
  @IsOptional()
  @IsBoolean()
  REDIS_TLS_VERIFY: boolean = false;

  @IsOptional()
  @Min(60000)
  SESSION_TTL_MS: number = 604800000; // 7 days

  @IsOptional()
  @Min(60000)
  /** Absolute maximum session age (ms). Independent of the sliding TTL: a
   *  session captured longer ago than this can no longer be refreshed, even
   *  while the sliding TTL keeps its record alive. Default equals SESSION_TTL_MS
   *  (7 days). NOTE: the default is an INTENTIONAL behavior change — a session
   *  now dies hard at capturedAt + 7 days even when it is refreshed daily
   *  (previously refresh within each 7-day idle window could keep it alive
   *  indefinitely). Set shorter (e.g. 86400000 = 24h) to tighten the cap. */
  SESSION_ABSOLUTE_TTL_MS: number = 604800000; // 7 days

  /** Temporary rollout fallback: missing clientId maps to the reserved `legacy` client. */
  @IsOptional()
  @IsBoolean()
  SESSION_LEGACY_CLIENT_ENABLED: boolean = true;

  /** Maximum live device sessions per NIM; the oldest capturedAt is evicted. */
  @IsOptional()
  @IsInt()
  @Min(1)
  SESSION_MAX_PER_USER: number = 10;

  // ---- Session keep-alive ---------------------------------------------------
  /** Probe captured sessions periodically and persist rotated cookies.
   *  Default OFF: canary first, then enable for all users. */
  @IsOptional()
  @IsBoolean()
  SESSION_KEEPALIVE_ENABLED: boolean = false;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  SESSION_KEEPALIVE_CRON: string = '*/30 * * * *';

  @IsOptional()
  @Min(1)
  @Max(10)
  SESSION_KEEPALIVE_CONCURRENCY: number = 4;

  @IsOptional()
  @Min(60000)
  SESSION_KEEPALIVE_CYCLE_BUDGET_MS: number = 1_200_000;

  @IsOptional()
  @Min(0)
  @Max(60000)
  SESSION_KEEPALIVE_JITTER_MS: number = 15_000;

  /** Canary window: comma-separated NIMs. Empty = every session. */
  @IsOptional()
  @IsString()
  SESSION_KEEPALIVE_ALLOWLIST?: string;

  @IsOptional()
  @Min(1000)
  CACHE_TTL_MS: number = 300000;

  // ---- SIAP official API (api.siap.undip.ac.id/index.php) ------------------
  /** Version-code app resmi SIAP (VERSION_CODE). Version-gate wajib per request. */
  @IsOptional()
  @IsString()
  SIAP_APP_VER: string = '24';

  /** Base URL API resmi SIAP (tanpa trailing slash). */
  @IsOptional()
  @IsString()
  SIAP_API_BASE: string = 'https://api.siap.undip.ac.id/index.php';

  @IsOptional()
  @IsString()
  @MinLength(32)
  SESSION_ENC_KEY?: string;

  // CORS origins (comma-separated) for the frontend
  @IsOptional()
  @IsString()
  CORS_ORIGIN?: string;

  // ---- Proxy / throttling (YD-RATE-001) ------------------------------------
  /** Selektor topologi proxy untuk Express `trust proxy` (bukan hop-count numerik
   *  mentah — lihat http/trust-proxy.ts: nilai di-map ke policy CIDR fail-closed).
   *  DEFAULT 0 = FAIL-SAFE: trust none (X-Forwarded-For diabaikan; tracker =
   *  socket IP; spoof tidak mempan). Operator WAJIB set eksplisit per topologi:
   *  1 = satu proxy lokal/privat (VPS Caddy same-origin / Heroku router saja),
   *  2 = Heroku prod `backend.crunchy.my.id` = Cloudflare + Heroku router
   *  (trust group lokal/privat + seluruh range CIDR Cloudflare resmi). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2)
  TRUST_PROXY_HOPS: number = 0;

  // ---- Push notifications (FCM) -------------------------------------------
  // Scheduler hanya hidup bila enabled DAN kredensial Firebase ada;
  // endpoint registrasi device tetap hidup walau scheduler off.
  @IsOptional()
  @IsBoolean()
  NOTIFICATIONS_ENABLED?: boolean;

  /** Service-account key JSON, base64-encoded (ramah config-var Heroku). */
  @IsOptional()
  @IsString()
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;

  /** Ekspresi cron polling notifikasi. */
  @IsOptional()
  @IsString()
  NOTIF_POLL_CRON?: string;

  // ---- Web Push (VAPID) ----------------------------------------------------
  @IsOptional()
  @IsBoolean()
  WEB_PUSH_ENABLED?: boolean;

  @IsOptional()
  @IsString()
  WEB_PUSH_VAPID_PUBLIC_KEY?: string;

  @IsOptional()
  @IsString()
  WEB_PUSH_VAPID_PRIVATE_KEY?: string;

  @IsOptional()
  @IsString()
  WEB_PUSH_SUBJECT?: string;

  /** Maks subscription web push per user (default 8). */
  @IsOptional()
  @Min(1)
  WEB_PUSH_MAX_SUBSCRIPTIONS: number = 8;

  /** Maks pengiriman web push GLOBAL per siklus poller (default 50; semua user/event). */
  @IsOptional()
  @Min(1)
  WEB_PUSH_CYCLE_BUDGET: number = 50;
}

export function validateEnv(config: Record<string, unknown>): EnvConfig {
  const normalized = { ...config };
  for (const key of BOOLEAN_ENV_KEYS) {
    if (key in normalized) normalized[key] = parseBooleanEnv(key, normalized[key]);
  }
  const validated = plainToInstance(EnvConfig, normalized, {
    enableImplicitConversion: true,
  });
  // NOTE: NestJS passes the entire process.env to validate(), so we must NOT
  // use forbidNonWhitelisted (it would reject unrelated OS env vars). whitelist
  // strips unknown keys so only our declared fields are kept.
  const errors = validateSync(validated, {
    whitelist: true,
  });
  if (errors.length > 0) {
    throw new Error(
      errors.map((e) => JSON.stringify(e.constraints)).join(', '),
    );
  }

  if (validated.REDIS_TLS_CA !== undefined) {
    validateRedisTlsCa(validated.REDIS_TLS_CA);
  }

  if (validated.NODE_ENV === Env.Production) {
    if (validated.SESSION_BACKEND !== 'redis') {
      throw new Error('SESSION_BACKEND must be redis in production');
    }
    if (isWeakJwtSecret(validated.JWT_SECRET)) {
      throw new Error('JWT_SECRET must not use a placeholder or weak value in production');
    }
  }

  if (
    validated.SESSION_KEEPALIVE_ENABLED &&
    validated.SESSION_ABSOLUTE_TTL_MS <= validated.SESSION_TTL_MS
  ) {
    // EnvConfig has no logger; console.warn is intentional and contains no secrets.
    console.warn(
      'SESSION_KEEPALIVE_ENABLED=true but SESSION_ABSOLUTE_TTL_MS <= SESSION_TTL_MS; sessions will still die at the 7-day cap',
    );
  }

  if (validated.NODE_ENV !== Env.Production) {
    const legacyAuthConfig: Array<[string, string | undefined]> = [
      ['MS_TENANT_ID', validated.MS_TENANT_ID],
      ['MS_CLIENT_ID', validated.MS_CLIENT_ID],
      ['MS_CLIENT_SECRET', validated.MS_CLIENT_SECRET],
      ['MS_REDIRECT_URI', validated.MS_REDIRECT_URI],
      ['CDP_URL', validated.CDP_URL],
      ['SSO_DASHBOARD_URL', validated.SSO_DASHBOARD_URL],
      ['SSO_LOGIN_URL', validated.SSO_LOGIN_URL],
      ['CHROME_PROFILE_DIR', validated.CHROME_PROFILE_DIR],
    ];
    const missingLegacyAuthConfig = legacyAuthConfig
      .filter(([, value]) => !value?.trim())
      .map(([name]) => name);
    if (missingLegacyAuthConfig.length > 0) {
      throw new Error(
        `Legacy auth configuration is required outside production: ${missingLegacyAuthConfig.join(', ')}`,
      );
    }
  }

  return validated;
}
