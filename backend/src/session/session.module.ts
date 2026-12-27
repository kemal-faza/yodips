import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SessionStore } from './session-store';
import { InMemorySessionStore } from './in-memory-session.store';
import { RedisSessionStore } from './redis-session.store';
import { buildRedisClient, redisTlsOptionsFromConfig } from '../common/build-redis-client';

const logger = new Logger('SessionStore');

/**
 * Build the session store from config. Fail-fast: Redis config problems and
 * connection failures throw at startup (never silently fall back to memory).
 * Redis TLS (rediss://) options are handled inside buildRedisClient.
 *
 * After construction, run the one-time pre-device key migration. A migration
 * failure must never block boot: the store still serves composite keys and the
 * next start retries. Log counts only — never IDs, cookies, or tokens.
 */
export async function createSessionStore(
  config: ConfigService,
): Promise<SessionStore> {
  const ttlMs = Number(config.get('SESSION_TTL_MS'));
  // Absolute lifetime defaults to the sliding TTL so the cap can never be
  // looser than the idle bound unless an operator explicitly raises it.
  const absoluteMs = Number(
    config.get('SESSION_ABSOLUTE_TTL_MS') ?? config.get('SESSION_TTL_MS'),
  );

  let store: SessionStore;
  if (config.get('SESSION_BACKEND') !== 'redis') {
    store = new InMemorySessionStore(ttlMs, absoluteMs);
  } else {
    const url = config.get<string>('REDIS_URL');
    const encKey = config.get<string>('SESSION_ENC_KEY');
    if (!url) throw new Error('SESSION_BACKEND=redis but REDIS_URL is not set');
    if (!encKey)
      throw new Error('SESSION_BACKEND=redis but SESSION_ENC_KEY is not set');
    const client = buildRedisClient(url, redisTlsOptionsFromConfig(config));
    await client.connect(); // resolves once the socket is ready; rejects if Redis is down
    await client.ping(); // eager connection check — fail-fast if Redis is down
    store = new RedisSessionStore(client, ttlMs, encKey, absoluteMs);
  }

  try {
    const { scanned, migrated } = await store.migrateLegacyKeys();
    logger.log(`pre-migration_records=${scanned} legacy_migrated=${migrated}`);
  } catch {
    // Fixed copy: an adapter error message can embed a Redis key (which
    // carries the sub), so never interpolate it into the log.
    logger.warn('legacy session migration failed (continuing)');
  }
  return store;
}

/**
 * DI RULE (2026-09-05, SESSION_DEAD production blocker): SessionStore is an
 * async factory (`createSessionStore` awaits Redis connect/ping) registered
 * on the @Global() SessionModule. Consumers get the store through mandatory
 * constructor injection and MUST import SessionModule so Nest keeps a real
 * dependency edge: module resolution then WAITS for the factory promise
 * before constructing any consumer, no matter how delayed Redis is. There is
 * deliberately NO process-global store registry anymore (it let consumers
 * capture `null` forever when they were constructed in a module context
 * whose DI metadata for SessionStore came out undefined — the exact
 * production outage this file used to paper over).
 */
@Global()
@Module({
  providers: [
    {
      provide: SessionStore,
      inject: [ConfigService],
      useFactory: createSessionStore,
    },
  ],
  exports: [SessionStore],
})
export class SessionModule {}
