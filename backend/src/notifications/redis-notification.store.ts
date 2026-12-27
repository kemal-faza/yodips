import type Redis from 'ioredis';
import {
  LOCK_TTL_S,
  MAX_DEVICE_TOKENS_PER_USER,
  MAX_WEB_SUBSCRIPTIONS,
  NotificationStore,
  RELOGIN_TTL_MS,
  SENT_TTL_MS,
  SentKind,
  SNAPSHOT_TTL_MS,
  SnapshotKey,
  WebSubscriptionRecord,
} from './notification-store';

const SUBS_KEY = 'notif:subs';
const SUBS_WEB_KEY = 'notif:subs:web';
const LOCK_KEY = 'notif:cycle-lock';
const seconds = (ms: number) => Math.floor(ms / 1000);

/** Status hasil addWebSubscription (mirror tipe di NotificationStore). */
export type AddWebSubscriptionResult = 'added' | 'duplicate' | 'cap-reached';

/** Atomic read-modify-write for device tokens (no concurrent list clobber). */
const ADD_DEVICE_TOKEN_LUA = `
-- addDeviceToken
local raw = redis.call('GET', KEYS[1])
local list = {}
if raw then list = cjson.decode(raw) end
local token = ARGV[1]
for i = 1, #list do
  if list[i] == token then return 'duplicate' end
end
if #list >= tonumber(ARGV[2]) then return 'cap-reached' end
list[#list + 1] = token
redis.call('SET', KEYS[1], cjson.encode(list))
return 'added'
`;

const REMOVE_DEVICE_TOKEN_LUA = `
-- removeDeviceToken
local raw = redis.call('GET', KEYS[1])
if not raw then return 'missing' end
local list = cjson.decode(raw)
local rest = {}
for i = 1, #list do
  if list[i] ~= ARGV[1] then rest[#rest + 1] = list[i] end
end
if #rest == 0 then
  redis.call('DEL', KEYS[1])
  return 'empty'
end
redis.call('SET', KEYS[1], cjson.encode(rest))
return 'removed'
`;

/**
 * Skrip Lua atomik: baca list -> cek duplikat endpoint -> cek cap -> append.
 * Satu round-trip server; TANPA lock key / TTL lock / spurious 409. Argumen:
 * KEYS[1] = `notif:web:<sub>`, ARGV[1] = JSON payload, ARGV[2] = cap (number).
 * Kembalian: 'added' | 'duplicate' | 'cap-reached' (string).
 */
const ADD_WEB_SUBSCRIPTION_LUA = `
local raw = redis.call('GET', KEYS[1])
local list = {}
if raw then list = cjson.decode(raw) end
local incoming = cjson.decode(ARGV[1])
for i = 1, #list do
  if list[i]['endpoint'] == incoming['endpoint'] then return 'duplicate' end
end
if #list >= tonumber(ARGV[2]) then return 'cap-reached' end
list[#list + 1] = incoming
redis.call('SET', KEYS[1], cjson.encode(list))
return 'added'
`;

export class RedisNotificationStore extends NotificationStore {
  constructor(
    private readonly client: Redis,
    private readonly now: () => number = Date.now,
  ) {
    super();
  }

  async addDeviceToken(sub: string, token: string): Promise<void> {
    const key = `notif:tokens:${sub}`;
    const status = (await this.client.eval(
      ADD_DEVICE_TOKEN_LUA,
      1,
      key,
      token,
      String(MAX_DEVICE_TOKENS_PER_USER),
    )) as string;
    if (status === 'added' || status === 'duplicate') {
      await this.client.sadd(SUBS_KEY, sub);
    }
  }

  async removeDeviceToken(sub: string, token: string): Promise<void> {
    const key = `notif:tokens:${sub}`;
    const status = (await this.client.eval(
      REMOVE_DEVICE_TOKEN_LUA,
      1,
      key,
      token,
    )) as string;
    if (status === 'empty' || status === 'missing') {
      await this.client.srem(SUBS_KEY, sub);
    }
  }

  async getDeviceTokens(sub: string): Promise<string[]> {
    const raw = await this.client.get(`notif:tokens:${sub}`);
    return raw ? JSON.parse(raw) : [];
  }

  async listSubsWithTokens(): Promise<string[]> {
    return this.client.smembers(SUBS_KEY);
  }

  async addWebSubscription(
    sub: string,
    s: WebSubscriptionRecord,
    cap: number = MAX_WEB_SUBSCRIPTIONS,
  ): Promise<AddWebSubscriptionResult> {
    const key = `notif:web:${sub}`;
    const status = (await this.client.eval(
      ADD_WEB_SUBSCRIPTION_LUA,
      1,
      key,
      JSON.stringify(s),
      String(cap),
    )) as AddWebSubscriptionResult;
    if (status === 'added') {
      await this.client.sadd(SUBS_WEB_KEY, sub);
    }
    return status;
  }

  async removeWebSubscription(sub: string, s: WebSubscriptionRecord): Promise<void> {
    const key = `notif:web:${sub}`;
    const raw = await this.client.get(key);
    if (!raw) return;
    const rest: WebSubscriptionRecord[] = JSON.parse(raw).filter(
      (e: WebSubscriptionRecord) => e.endpoint !== s.endpoint,
    );
    if (rest.length === 0) {
      await this.client.del(key);
      await this.client.srem(SUBS_WEB_KEY, sub);
    } else {
      await this.client.set(key, JSON.stringify(rest));
    }
  }

  async getWebSubscriptions(sub: string): Promise<WebSubscriptionRecord[]> {
    const raw = await this.client.get(`notif:web:${sub}`);
    return raw ? JSON.parse(raw) : [];
  }

  async listSubsWithWeb(): Promise<string[]> {
    return this.client.smembers(SUBS_WEB_KEY);
  }

  async getSnapshot<T>(sub: string, key: SnapshotKey): Promise<T | null> {
    const raw = await this.client.get(`notif:snap:${sub}:${key}`);
    return raw ? (JSON.parse(raw) as T) : null;
  }

  async setSnapshot<T>(sub: string, key: SnapshotKey, value: T): Promise<void> {
    await this.client.set(
      `notif:snap:${sub}:${key}`,
      JSON.stringify(value),
      'EX',
      seconds(SNAPSHOT_TTL_MS),
    );
  }

  async getSentKeys(sub: string, kind: SentKind): Promise<string[]> {
    const raw = await this.client.get(`notif:sent:${sub}:${kind}`);
    return raw ? JSON.parse(raw) : [];
  }

  async setSentKeys(sub: string, kind: SentKind, values: string[]): Promise<void> {
    await this.client.set(
      `notif:sent:${sub}:${kind}`,
      JSON.stringify(values),
      'EX',
      seconds(SENT_TTL_MS),
    );
  }

  async getReloginFlagged(sub: string): Promise<boolean> {
    return (await this.client.get(`notif:relogin:${sub}`)) === '1';
  }

  async setReloginFlagged(sub: string, flagged: boolean): Promise<void> {
    if (flagged) {
      await this.client.set(
        `notif:relogin:${sub}`,
        '1',
        'EX',
        seconds(RELOGIN_TTL_MS),
      );
    } else {
      await this.client.del(`notif:relogin:${sub}`);
    }
  }

  async tryLockCycle(): Promise<boolean> {
    // SET NX EX atomik; ioredis balas 'OK' saat berhasil, null saat gagal.
    const got = (await this.client.set(
      LOCK_KEY,
      String(this.now()),
      'EX',
      LOCK_TTL_S,
      'NX',
    )) as unknown;
    return got === 'OK';
  }

  async unlockCycle(): Promise<void> {
    await this.client.del(LOCK_KEY);
  }
}
