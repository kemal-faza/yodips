import 'reflect-metadata';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Redis from 'ioredis';
import {
  isTlsUrl,
  buildRedisClient,
  redisTlsOptionsFromConfig,
} from './build-redis-client';

jest.mock('ioredis');

let nextInstance = 0;
(Redis as unknown as jest.Mock).mockImplementation(
  (url: string, opts: object) => {
    nextInstance += 1;
    return { mockUrl: url, capturedOptions: opts, _mockUid: nextInstance };
  },
);

const TEST_CA = '-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----\n';
const TEST_CA_NORMALIZED = TEST_CA.trim();

describe('isTlsUrl', () => {
  it('true untuk skema rediss://', () => {
    expect(isTlsUrl('rediss://user:pass@host:6379')).toBe(true);
  });

  it('false untuk redis:// (tanpa TLS)', () => {
    expect(isTlsUrl('redis://127.0.0.1:6379')).toBe(false);
    expect(isTlsUrl('')).toBe(false);
  });

  it('case-insensitive', () => {
    expect(isTlsUrl('REDISS://host:6379')).toBe(true);
  });
});

describe('buildRedisClient', () => {
  it('default rediss:// memakai rejectUnauthorized=false agar kompatibel dengan Heroku Redis self-signed', () => {
    const client = buildRedisClient('rediss://u:p@host:6379') as unknown as {
      capturedOptions: Record<string, unknown>;
    };
    expect(client.capturedOptions.tls).toEqual({ rejectUnauthorized: false });
  });

  it('opt-in strict TLS lewat verify=true memakai rejectUnauthorized=true', () => {
    const client = buildRedisClient('rediss://u:p@host:6379', { verify: true }) as unknown as {
      capturedOptions: Record<string, unknown>;
    };
    expect(client.capturedOptions.tls).toEqual({ rejectUnauthorized: true });
  });

  it('CA inline mengaktifkan verifikasi dengan ca tersebut', () => {
    const client = buildRedisClient('rediss://u:p@host:6379', { ca: TEST_CA }) as unknown as {
      capturedOptions: Record<string, unknown>;
    };
    expect(client.capturedOptions.tls).toEqual({ rejectUnauthorized: true, ca: TEST_CA_NORMALIZED });
  });

  it('CA dari path file dibaca sebagai PEM', () => {
    const dir = mkdtempSync(join(tmpdir(), 'redis-ca-'));
    try {
      const file = join(dir, 'ca.pem');
      writeFileSync(file, TEST_CA);
      const client = buildRedisClient('rediss://u:p@host:6379', { ca: file }) as unknown as {
        capturedOptions: Record<string, unknown>;
      };
      expect(client.capturedOptions.tls).toEqual({
        rejectUnauthorized: true,
        ca: TEST_CA_NORMALIZED,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('TIDAK menambah opsi tls untuk redis:// (tanpa TLS)', () => {
    const client = buildRedisClient('redis://127.0.0.1:6379', { verify: true, ca: TEST_CA }) as unknown as {
      capturedOptions: Record<string, unknown>;
    };
    expect(client.capturedOptions.tls).toBeUndefined();
  });

  it('mempertahankan opsi fail-fast default (lazyConnect, maxRetries, offlineQueue mati)', () => {
    const client = buildRedisClient('rediss://u@h') as unknown as {
      capturedOptions: Record<string, unknown>;
    };
    expect(client.capturedOptions).toMatchObject({
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      lazyConnect: true,
    });
  });

  it('membaca REDIS_TLS_CA dan REDIS_TLS_VERIFY dari config', () => {
    expect(redisTlsOptionsFromConfig({ get: () => undefined })).toEqual({
      ca: undefined,
      verify: false,
    });
    expect(
      redisTlsOptionsFromConfig({
        get: (key: string) =>
          key === 'REDIS_TLS_CA' ? ` ${TEST_CA} ` : key === 'REDIS_TLS_VERIFY' ? 'true' : undefined,
      }),
    ).toEqual({ ca: TEST_CA_NORMALIZED, verify: true });
  });
});
