/* eslint-disable @typescript-eslint/require-await -- the client is async like ioredis */
/**
 * Minimal in-test Redis that ACTUALLY stores raw envelopes and evaluates
 * the compare-and-delete/replace Lua by string comparison — no mocked desired
 * return. Deferred hooks let the test interleave a B-replacement between
 * the store's GET and its EVAL, proving the Lua loses and B survives.
 */
export function makeStatefulClient() {
  const kv = new Map<string, string>();
  const expiries = new Map<string, number>();
  const expireCalls: Array<{ key: string; secs: number }> = [];
  let onGet: ((key: string, value: string | null) => void) | null = null;
  let onEval:
    ((key: string, expected: string, current: string | null) => void) | null =
    null;
  return {
    kv,
    expiries,
    expireCalls,
    set onGetHook(fn: typeof onGet) {
      onGet = fn;
    },
    set onEvalHook(fn: typeof onEval) {
      onEval = fn;
    },
    async set(key: string, value: string, ...args: unknown[]) {
      kv.set(key, value);
      const exAt = args.indexOf('EX');
      expiries.set(key, exAt >= 0 ? Number(args[exAt + 1]) : 0);
      return 'OK';
    },
    async get(key: string) {
      const v = kv.get(key) ?? null;
      // Defer the replacement until AFTER the value was read but BEFORE
      // the caller issues its EVAL: run the hook on next microtask so the
      // interleaving is deterministic without timers.
      if (onGet) {
        const hook = onGet;
        onGet = null;
        await Promise.resolve();
        hook(key, v);
      }
      return v;
    },
    async scan() {
      return ['0', [...kv.keys()]] as [string, string[]];
    },
    async mget(keys: string[]) {
      return keys.map((key) => kv.get(key) ?? null);
    },
    async expire(key: string, secs: number) {
      expireCalls.push({ key, secs });
      return 1;
    },
    async del(key: string) {
      expiries.delete(key);
      return kv.delete(key) ? 1 : 0;
    },
    async eval(
      script: string,
      _n: number,
      key: string,
      expected: string,
      ...rest: unknown[]
    ) {
      const current = kv.get(key) ?? null;
      if (onEval) {
        const hook = onEval;
        onEval = null;
        hook(key, expected, current);
      }
      // REALLY evaluate the comparison like Redis would — no stubbed
      // outcome: conditional EXPIRE, DEL, and SET scripts compare against
      // the live value.
      if (script.includes('redis.call("SET"')) {
        if (current === expected) {
          kv.set(key, String(rest[0]));
          expiries.set(key, Number(rest[1]));
          return 1;
        }
        return 0;
      }
      if (script.includes('EXPIRE')) {
        if (current === expected) {
          expiries.set(key, Number(rest[0]));
          return 1;
        }
        return 0;
      }
      if (current === expected) {
        kv.delete(key);
        expiries.delete(key);
        return 1;
      }
      return 0;
    },
    async quit() {
      return 'OK';
    },
  };
}
