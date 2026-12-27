import { RedisNotificationStore } from './redis-notification.store';
import { MAX_WEB_SUBSCRIPTIONS } from './notification-store';

/** Fake ioredis minimal: subset perintah yang dipakai store. */
function fakeRedis() {
  const strings = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const expiries = new Map<string, number>();
  let now = 1_756_000_000_000;
  const expired = (key: string) => {
    const at = expiries.get(key);
    if (at !== undefined && now > at) {
      strings.delete(key);
      sets.delete(key);
      expiries.delete(key);
      return true;
    }
    return false;
  };
  return {
    advance: (ms: number) => {
      now += ms;
    },
    client: {
      async get(key: string) {
        expired(key);
        return strings.get(key) ?? null;
      },
      async set(key: string, value: string, ...rest: unknown[]) {
        expired(key);
        const mode = rest[0];
        if (mode === 'EX' || mode === 'PX') {
          const ttl = rest[1] as number;
          // SET key val EX t NX — hormati NX agar test lock eksklusif
          // mencerminkan semantik Redis sungguhan.
          if (rest[2] === 'NX' && strings.has(key)) return null;
          expiries.set(key, now + (mode === 'EX' ? ttl * 1000 : ttl));
          strings.set(key, value);
          return 'OK';
        }
        if (mode === 'NX') {
          if (strings.has(key)) return null;
          strings.set(key, value);
          if (rest[1] === 'EX') expiries.set(key, now + (rest[2] as number) * 1000);
          return 'OK';
        }
        strings.set(key, value);
        return 'OK';
      },
      async del(key: string) {
        strings.delete(key);
        sets.delete(key);
        return 1;
      },
      async sadd(key: string, member: string) {
        expired(key);
        const s = sets.get(key) ?? new Set<string>();
        const added = s.has(member) ? 0 : 1;
        s.add(member);
        sets.set(key, s);
        return added;
      },
      async srem(key: string, member: string) {
        expired(key);
        const s = sets.get(key);
        if (!s) return 0;
        const removed = s.has(member) ? 1 : 0;
        s.delete(member);
        if (s.size === 0) sets.delete(key);
        return removed;
      },
      async smembers(key: string) {
        expired(key);
        return [...(sets.get(key) ?? [])];
      },
      async eval(
        script: string,
        _numKeys: number,
        key: string,
        arg1: string,
        arg2?: string,
      ): Promise<string> {
        expired(key);
        if (script.includes('-- addDeviceToken')) {
          const list: string[] = strings.has(key) ? JSON.parse(strings.get(key)!) : [];
          if (list.includes(arg1)) return 'duplicate';
          if (list.length >= Number(arg2)) return 'cap-reached';
          list.push(arg1);
          strings.set(key, JSON.stringify(list));
          return 'added';
        }
        if (script.includes('-- removeDeviceToken')) {
          if (!strings.has(key)) return 'missing';
          const list: string[] = JSON.parse(strings.get(key)!);
          const rest = list.filter((token) => token !== arg1);
          if (rest.length === 0) {
            strings.delete(key);
            return 'empty';
          }
          strings.set(key, JSON.stringify(rest));
          return 'removed';
        }
        throw new Error('Redis EVAL must be stubbed by the test');
      },
    },
  };
}

describe('RedisNotificationStore', () => {
  it('paritas perilaku dengan kontrak NotificationStore', async () => {
    const f = fakeRedis();
    const s = new RedisNotificationStore(f.client as any, () => f.now);

    await s.addDeviceToken('u1', 'a');
    await s.addDeviceToken('u1', 'a'); // idempotent
    await s.addDeviceToken('u1', 'b');
    expect(await s.getDeviceTokens('u1')).toEqual(['a', 'b']);
    expect(await s.listSubsWithTokens()).toEqual(['u1']);

    await s.removeDeviceToken('u1', 'a');
    expect(await s.getDeviceTokens('u1')).toEqual(['b']);
    await s.removeDeviceToken('u1', 'b');
    expect(await s.listSubsWithTokens()).toEqual([]); // indeks terprune

    await s.setSnapshot('u1', 'jadwal', [{ x: 1 }]);
    expect(await s.getSnapshot('u1', 'jadwal')).toEqual([{ x: 1 }]);
    expect(await s.getSnapshot('u1', 'assignments')).toBeNull();

    await s.setSentKeys('u1', 'deadline', ['k1']);
    expect(await s.getSentKeys('u1', 'deadline')).toEqual(['k1']);

    await s.setReloginFlagged('u1', true);
    expect(await s.getReloginFlagged('u1')).toBe(true);
    await s.setReloginFlagged('u1', false);
    expect(await s.getReloginFlagged('u1')).toBe(false);

    expect(await s.tryLockCycle()).toBe(true);
    expect(await s.tryLockCycle()).toBe(false);
    await s.unlockCycle();
    expect(await s.tryLockCycle()).toBe(true);
  });

  it('caps device tokens per user and keeps duplicate add idempotent', async () => {
    const f = fakeRedis();
    const s = new RedisNotificationStore(f.client as any, () => f.now);
    for (let i = 0; i < 25; i++) await s.addDeviceToken('u1', `tok-${i}`);
    const tokens = await s.getDeviceTokens('u1');
    expect(tokens).toHaveLength(20);
    expect(tokens[0]).toBe('tok-0');
    expect(tokens).not.toContain('tok-24');
    await s.addDeviceToken('u1', 'tok-0');
    expect(await s.getDeviceTokens('u1')).toHaveLength(20);
  });

  it('flag re-login kedaluwarsa setelah 3 hari', async () => {
    const f = fakeRedis();
    const s = new RedisNotificationStore(f.client as any);
    await s.setReloginFlagged('u1', true);
    f.advance(3 * 24 * 3600 * 1000);
    expect(await s.getReloginFlagged('u1')).toBe(true);
    f.advance(1);
    expect(await s.getReloginFlagged('u1')).toBe(false);
  });

  it('snapshot kedaluwarsa setelah 14 hari', async () => {
    const f = fakeRedis();
    const s = new RedisNotificationStore(f.client as any, () => f.now);
    await s.setSnapshot('u1', 'assignments', [{ id: 1 }]);
    f.advance(14 * 24 * 3600 * 1000 + 1000);
    expect(await s.getSnapshot('u1', 'assignments')).toBeNull();
  });

  it('lock kedaluwarsa otomatis (900 s)', async () => {
    const f = fakeRedis();
    const s = new RedisNotificationStore(f.client as any, () => f.now);
    expect(await s.tryLockCycle()).toBe(true);
    f.advance(901_000);
    expect(await s.tryLockCycle()).toBe(true);
  });

  it('indexes the user only when the Lua status is added', async () => {
    const f = fakeRedis();
    const s = new RedisNotificationStore(f.client as any, () => f.now);
    jest
      .spyOn(f.client, 'eval')
      .mockResolvedValueOnce('added')
      .mockResolvedValueOnce('duplicate')
      .mockResolvedValueOnce('cap-reached');

    const sub = { endpoint: 'https://pusher/1', p256dh: 'p', auth: 'a' };
    await expect(s.addWebSubscription('u1', sub)).resolves.toBe('added');
    await expect(s.addWebSubscription('u2', sub)).resolves.toBe('duplicate');
    await expect(
      s.addWebSubscription('u3', { ...sub, endpoint: 'https://pusher/2' }),
    ).resolves.toBe('cap-reached');
    // Only the 'added' status indexes the user.
    expect(await s.listSubsWithWeb()).toEqual(['u1']);
  });

  it('Lua guard: duplicate detection and the cap live inside one atomic EVAL', async () => {
    const f = fakeRedis();
    const s = new RedisNotificationStore(f.client as any, () => f.now);
    const evalSpy = jest.spyOn(f.client, 'eval').mockResolvedValue('added');

    await s.addWebSubscription('u1', {
      endpoint: 'https://pusher/1',
      p256dh: 'p',
      auth: 'a',
    });

    const [script, numKeys, key, payloadJson, capStr] = evalSpy.mock.calls[0];
    expect(numKeys).toBe(1);
    expect(key).toBe('notif:web:u1');
    expect(JSON.parse(payloadJson)).toEqual({
      endpoint: 'https://pusher/1',
      p256dh: 'p',
      auth: 'a',
    });
    expect(capStr).toBe(String(MAX_WEB_SUBSCRIPTIONS));

    const lua = String(script);
    expect(lua).toContain('for i = 1, #list do');
    expect(lua).toContain(
      "if list[i]['endpoint'] == incoming['endpoint'] then return 'duplicate' end",
    );
    expect(lua).toContain(
      "if #list >= tonumber(ARGV[2]) then return 'cap-reached' end",
    );
    expect(lua).toContain('list[#list + 1] = incoming');
    expect(lua).toContain("redis.call('SET', KEYS[1], cjson.encode(list))");
    expect(lua).toContain("return 'added'");
    // Duplicate check must run before the cap check (an endpoint already at the
    // cap boundary reports duplicate, not cap-reached).
    expect(lua.indexOf("return 'duplicate'")).toBeLessThan(
      lua.indexOf("return 'cap-reached'"),
    );
  });

  it('addWebSubscription issues a single atomic EVAL (no lock key, no get/set RMW)', async () => {
    const f = fakeRedis();
    const s = new RedisNotificationStore(f.client as any, () => f.now);
    const evalSpy = jest.spyOn(f.client, 'eval').mockResolvedValue('added');
    await s.addWebSubscription('u1', {
      endpoint: 'https://pusher/1',
      p256dh: 'p',
      auth: 'a',
    });
    expect(evalSpy).toHaveBeenCalledTimes(1);
    const [script, numKeys, key] = evalSpy.mock.calls[0];
    expect(numKeys).toBe(1);
    expect(key).toBe('notif:web:u1');
    expect(String(script)).toContain('redis.call');
    // no lock key anywhere
    expect(evalSpy.mock.calls[0].slice(1)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/lock/)])
    );
  });
});
