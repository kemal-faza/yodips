import { readFileSync } from 'fs';
import Redis from 'ioredis';

export interface RedisTlsOptions {
  /** PEM certificate text or a path to a PEM file. Enables CA verification. */
  ca?: string;
  /** Opt-in strict TLS using system CAs (not needed when `ca` is provided). */
  verify?: boolean;
}

/**
 * Deteksi URL Redis ber-TLS. Heroku Redis meng-attach `rediss://` dan memakai
 * sertifikat self-signed → ioredis menolak default. Deteksi di sini biar
 * opsi TLS dipasang hanya saat perlu (koneksi lokal `redis://` tak ikut).
 */
export function isTlsUrl(url: string): boolean {
  return /^rediss:\/\//i.test(url);
}

/** Extract TLS options from validated config (config keys may be undefined). */
export function redisTlsOptionsFromConfig(config: {
  get(key: string): unknown;
}): RedisTlsOptions {
  const ca = config.get('REDIS_TLS_CA');
  const verify = config.get('REDIS_TLS_VERIFY');
  return {
    ca: typeof ca === 'string' && ca.trim() ? ca.trim() : undefined,
    verify: verify === true || verify === 'true',
  };
}

function loadRedisTlsCa(value?: string): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (trimmed.includes('-----BEGIN CERTIFICATE-----')) return trimmed;
  return readFileSync(trimmed, 'utf8').trim();
}

/**
 * Bangun client ioredis dengan konfig fail-fast yang konsisten (dipakai session
 * store & data cache).
 *
 * `rediss://` default tetap `rejectUnauthorized: false` agar kompatibel dengan
 * Heroku Key-Value Store yang memakai sertifikat self-signed (mengubah default
 * ke strict saat boot akan mematikan produksi). Verifikasi sertifikat diaktifkan
 * secara eksplisit lewat `REDIS_TLS_CA` (PEM atau path file CA internal) atau
 * `REDIS_TLS_VERIFY=true` (strict dengan system CA / `NODE_EXTRA_CA_CERTS`).
 */
export function buildRedisClient(
  url: string,
  tlsOptions: RedisTlsOptions = {},
): Redis {
  const options: Record<string, unknown> = {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    lazyConnect: true,
  };
  if (isTlsUrl(url)) {
    const ca = loadRedisTlsCa(tlsOptions.ca);
    if (ca) {
      options.tls = { rejectUnauthorized: true, ca };
    } else if (tlsOptions.verify) {
      options.tls = { rejectUnauthorized: true };
    } else {
      // Backward-compatible default for Heroku Redis self-signed certs.
      options.tls = { rejectUnauthorized: false };
    }
  }
  return new Redis(url, options);
}
