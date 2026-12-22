import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { fc } from '../../test/fast-check';
import { makeStatefulClient } from '../../test/stateful-redis';
import { SessionKeepAliveService } from '../keepalive/session-keepalive.service';
import { RedisSessionStore } from './redis-session.store';
import type { CapturedSession } from './session-contract';

/**
 * Random session lifecycles on two devices of one user. The calls of one round
 * overlap: the scheduler picks which Redis command runs next, so other calls
 * land between a store call's GET and its compare. Time passes between rounds.
 *
 * The model knows nothing about commands or their order. It keeps the live
 * session per device and asks which generations a call could have met during the
 * round (`null` = no session). That alone decides which answers are allowed.
 */
const NIM = '24060121130000';
const DEVICES = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
];
const TTL_S = 60;
const ABSOLUTE_S = 100;
/** A login is stored with one second less, so a stray slide of its TTL shows. */
const LOGIN_TTL_S = TTL_S - 1;

// Mostly one device, so that its calls overlap; the other must stay untouched.
const deviceIndex = fc.constantFrom(0, 0, 0, 1);
const operation = fc.oneof(
  fc.record({ op: fc.constant('keepalive' as const) }),
  fc.record({ op: fc.constant('login' as const), device: deviceIndex }),
  {
    weight: 4,
    arbitrary: fc.record({
      op: fc.constantFrom('logout' as const, 'read' as const, 'renew' as const),
      device: deviceIndex,
      // How many logins ago the token was issued; 0 is the newest.
      tokenAge: fc.constantFrom(0, 0, 0, 1),
    }),
  },
);
const lifecycle = fc.array(
  fc.record({
    // 50 + 50 lands exactly on the absolute limit, 60 on the sliding TTL.
    waitS: fc.constantFrom(0, 0, 0, 50, 50, 60),
    /** Devices without a session log in again before the calls start. */
    relogin: fc.constantFrom(true, true, false),
    // At most three calls: one call can then lose to a keep-alive cycle (three
    // writes) plus one renewal, which the store's five attempts must outlast.
    ops: fc.array(operation, { minLength: 2, maxLength: 3 }),
  }),
  { minLength: 1, maxLength: 8 },
);

type TokenOp = 'logout' | 'read' | 'renew';
interface Call {
  op: TokenOp;
  session: CapturedSession;
  answer: string;
}
interface Device {
  live: CapturedSession | null;
  ttlS: number;
  /** Every session of this device, oldest first. */
  logins: CapturedSession[];
}

const generationOf = (session: CapturedSession | null | undefined) =>
  session?.sessionGeneration ?? null;

/** Every answer the contract allows a token whose call could have met `met`. */
function allowedAnswers(
  op: TokenOp,
  own: string,
  met: Set<string | null>,
  otherWriters: boolean,
) {
  const live = met.has(own);
  const gone = met.has(null);
  const newer = [...met].some(
    (generation) => generation !== null && generation !== own,
  );
  const allowed: Record<string, boolean> = {
    logout: { cleared: live || gone, refused: newer },
    read: { session: live, none: gone || newer },
    renew: {
      updated: live,
      none: gone || newer,
      dead: gone,
      conflict: newer || otherWriters,
    },
  }[op];
  return Object.keys(allowed).filter((answer) => allowed[answer]);
}

describe('session lifecycle with random overlapping calls', () => {
  const redis = makeStatefulClient();
  const atOnce = () => Promise.resolve();
  /** Resolves when a command may reach Redis. */
  let turn: (command: string) => Promise<void> = atOnce;
  let nowMs = 0;
  let serial = 0;
  let store: RedisSessionStore;

  beforeAll(() => {
    Logger.overrideLogger(false);
    jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
    const client = {
      set: (key: string, value: string) =>
        turn('SET').then(() => redis.set(key, value, 'EX', LOGIN_TTL_S)),
      get: (key: string) => turn('GET').then(() => redis.get(key)),
      eval: (...args: Parameters<typeof redis.eval>) =>
        turn('EVAL').then(() => redis.eval(...args)),
      scan: () => turn('SCAN').then(() => redis.scan()),
      mget: (keys: string[]) => turn('MGET').then(() => redis.mget(keys)),
    };
    // One store for all runs: its constructor derives the key with scrypt.
    store = new RedisSessionStore(
      client as unknown as Redis,
      TTL_S * 1000,
      'test-enc-key',
      ABSOLUTE_S * 1000,
    );
  });

  afterAll(() => jest.restoreAllMocks());

  const newCookie = (name: string) => `${name}=${++serial}`;
  const newSession = (device: number): CapturedSession => ({
    identity: NIM,
    clientId: DEVICES[device],
    ssoCookie: newCookie('ci_session_sso'),
    microsoftCookie: '',
    kulonCookie: newCookie('MoodleSession'),
    siapCookie: newCookie('sia_app_session'),
    capturedAt: nowMs,
    sessionGeneration: (++serial).toString(16).padStart(32, '0'),
  });

  /** A keep-alive whose probes rotate every cookie. */
  const newKeepAlive = () => {
    const rotates = (name: string) => () =>
      Promise.resolve({
        valid: true,
        setCookies: [newCookie(name)],
      });
    return new SessionKeepAliveService(
      store,
      { probe: rotates('ci_session_sso') } as never,
      { probeForKeepAlive: rotates('MoodleSession') } as never,
      { probeForKeepAlive: rotates('sia_app_session') } as never,
      {
        get: (name: string) =>
          name === 'SESSION_KEEPALIVE_JITTER_MS' ? 0 : undefined,
      } as never,
      {} as never,
    );
  };

  /** What a client holding the token of `session` gets back. */
  async function ask(
    op: TokenOp,
    { clientId, sessionGeneration }: CapturedSession,
  ) {
    const ref = { sub: NIM, clientId, sessionGeneration };
    if (op === 'logout')
      return (await store.clearIfGeneration(ref)) ? 'cleared' : 'refused';
    const found = await store.getIfGeneration(ref);
    if (!found) return 'none';
    expect(found).toMatchObject({ identity: NIM, clientId, sessionGeneration });
    if (op === 'read') return 'session';
    return store.replaceIfUnchanged(ref, found, {
      ...found,
      kulonCookie: newCookie('MoodleSession'),
    });
  }

  function wait(seconds: number, devices: Device[]) {
    nowMs += seconds * 1000;
    for (const [key, left] of redis.expiries) {
      redis.expiries.set(key, left - seconds);
      if (left <= seconds) void redis.del(key);
    }
    for (const device of devices) {
      device.ttlS -= seconds;
      const ageMs = nowMs - (device.live?.capturedAt ?? nowMs);
      if (device.ttlS <= 0 || ageMs >= ABSOLUTE_S * 1000) device.live = null;
    }
  }

  /** Compare one device with the model after a round, then move the model on. */
  function settle(
    device: Device,
    calls: Call[],
    newLogins: CapturedSession[],
    keptAlive: boolean,
    left?: CapturedSession,
  ) {
    const onLive = calls.filter(
      (call) => device.live && call.session === device.live,
    );
    const loggedOut = onLive.some((call) => call.op === 'logout');
    const met = new Set([device.live, ...newLogins].map(generationOf));
    if (loggedOut) met.add(null);

    for (const call of calls) {
      const otherWriters =
        keptAlive ||
        calls.some((other) => other !== call && other.op === 'renew');
      const allowed = allowedAnswers(
        call.op,
        call.session.sessionGeneration,
        met,
        otherWriters,
      );
      if (!allowed.includes(call.answer)) {
        throw new Error(
          `${call.op} answered "${call.answer}", allowed: ${allowed.join(', ')}`,
        );
      }
    }

    // A new login always stays. Without one, a logout leaves nothing.
    const mayStay =
      newLogins.length > 0 ? newLogins : [loggedOut ? null : device.live];
    expect(mayStay.map(generationOf)).toContain(generationOf(left));
    const stayed =
      mayStay.find((session) => generationOf(session) === generationOf(left)) ??
      null;
    expect(left?.capturedAt).toBe(stayed?.capturedAt);

    const ttlS = stayed
      ? redis.expiries.get(`sso:session:${NIM}:${stayed.clientId}`)!
      : 0;
    if (stayed && newLogins.length === 0) {
      expect(ttlS).toBe(keptAlive || onLive.length > 0 ? TTL_S : device.ttlS);
    } else if (stayed && !keptAlive) {
      // Calls with an older token neither change nor slide the new login.
      expect(left).toEqual(stayed);
      expect(ttlS).toBe(LOGIN_TTL_S);
    }

    device.logins.push(...newLogins.filter((session) => session !== stayed));
    if (stayed && newLogins.length > 0) device.logins.push(stayed);
    device.live = stayed;
    device.ttlS = ttlS;
  }

  it('keeps logout final, new logins untouched, valid requests served and the absolute limit fixed', async () => {
    await fc.assert(
      fc.asyncProperty(lifecycle, fc.scheduler(), async (rounds, scheduler) => {
        redis.kv.clear();
        redis.expiries.clear();
        turn = atOnce;
        nowMs = Date.UTC(2026, 11, 31);
        const keepAlive = newKeepAlive();
        const devices = DEVICES.map((_, index): Device => {
          return {
            live: null,
            ttlS: 0,
            logins: [newSession(index), newSession(index)],
          };
        });

        for (const { waitS, relogin, ops } of rounds) {
          wait(waitS, devices);
          for (const [index, device] of devices.entries()) {
            if (device.live || !relogin) continue;
            device.live = newSession(index);
            device.ttlS = LOGIN_TTL_S;
            device.logins.push(device.live);
            await store.set(device.live);
          }
          const calls = DEVICES.map((): Call[] => []);
          const newLogins = DEVICES.map((): CapturedSession[] => []);

          turn = (command) => scheduler.schedule(Promise.resolve(), command);
          const running = ops.map(async (o) => {
            if (o.op === 'keepalive') return keepAlive.runCycle();
            if (o.op === 'login') {
              const session = newSession(o.device);
              newLogins[o.device].push(session);
              return store.set(session);
            }
            const call: Call = {
              op: o.op,
              session: devices[o.device].logins.at(-1 - o.tokenAge)!,
              answer: '',
            };
            calls[o.device].push(call);
            call.answer = await ask(o.op, call.session);
          });
          await scheduler.waitFor(Promise.all(running));

          turn = atOnce;
          const left = await store.listBySub(NIM);
          const keptAlive = ops.some((o) => o.op === 'keepalive');
          devices.forEach((device, index) =>
            settle(
              device,
              calls[index],
              newLogins[index],
              keptAlive,
              left.find((s) => s.clientId === DEVICES[index]),
            ),
          );
        }
      }),
    );
  });
});
