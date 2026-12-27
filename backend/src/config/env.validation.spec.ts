import 'reflect-metadata';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { validateEnv } from './env.validation';

// Test fixture only — never a real credential. The inline allow keeps gitleaks
// from flagging the literal (same convention as SESSION_ENC_KEY below).
const TEST_JWT_SECRET = '0123456789abcdef0123456789abcdef'; // gitleaks:allow

/** Existing dev-oriented tests stay on development; production has its own tests. */
function devValidate(config: Record<string, unknown>) {
  return validateEnv({ NODE_ENV: 'development', ...config });
}

describe('validateEnv', () => {
  it('returns validated config when all required vars present', () => {
    const cfg = devValidate({
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      MS_TENANT_ID: 'tenant',
      MS_CLIENT_ID: 'client',
      MS_CLIENT_SECRET: 'secret',
      MS_REDIRECT_URI: 'http://localhost:3000/callback',
      CDP_URL: 'http://127.0.0.1:9223',
      SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
      SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
      CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
      PORT: '3000',
    });
    expect(cfg.SSO_BASE_URL).toBe('https://sso.undip.ac.id');
    expect(cfg.PORT).toBe(3000);
  });

  it('applies defaults for optional fields', () => {
    const cfg = devValidate({
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      MS_TENANT_ID: 'tenant',
      MS_CLIENT_ID: 'client',
      MS_CLIENT_SECRET: 'secret',
      MS_REDIRECT_URI: 'http://localhost:3000/callback',
      CDP_URL: 'http://127.0.0.1:9223',
      SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
      SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
      CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
    });
    expect(cfg.NODE_ENV).toBe('development');
    expect(cfg.PAIRING_TTL_MS).toBe(600_000);
    expect(cfg.JWT_EXPIRES_IN).toBe('12h');
    expect(cfg.SSO_LOGIN_PATH).toBe('/sso/auth_v2');
  });

  it('defaults SSO_CAPTURE_TIMEOUT_MS to 180000 when absent', () => {
    const cfg = devValidate({
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      MS_TENANT_ID: 'tenant',
      MS_CLIENT_ID: 'client',
      MS_CLIENT_SECRET: 'secret',
      MS_REDIRECT_URI: 'http://localhost:3000/callback',
      CDP_URL: 'http://127.0.0.1:9223',
      SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
      SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
      CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
    });
    expect(cfg.SSO_CAPTURE_TIMEOUT_MS).toBe(180000);
  });

  it('throws when required env vars are missing', () => {
    expect(() =>
      devValidate({
        SSO_BASE_URL: 'https://sso.undip.ac.id',
      }),
    ).toThrow();
  });

  it('defaults SESSION_BACKEND to memory and SESSION_TTL_MS to 604800000', () => {
    const cfg = devValidate({
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      MS_TENANT_ID: 'tenant',
      MS_CLIENT_ID: 'client',
      MS_CLIENT_SECRET: 'secret',
      MS_REDIRECT_URI: 'http://localhost:3000/callback',
      CDP_URL: 'http://127.0.0.1:9223',
      SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
      SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
      CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
    });
    expect(cfg.SESSION_BACKEND).toBe('memory');
    expect(cfg.SESSION_TTL_MS).toBe(604800000);
  });

  it('accepts SESSION_BACKEND=redis with optional prod vars', () => {
    const cfg = devValidate({
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      MS_TENANT_ID: 'tenant',
      MS_CLIENT_ID: 'client',
      MS_CLIENT_SECRET: 'secret',
      MS_REDIRECT_URI: 'http://localhost:3000/callback',
      CDP_URL: 'http://127.0.0.1:9223',
      SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
      SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
      CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
      SESSION_BACKEND: 'redis',
      REDIS_URL: 'redis://127.0.0.1:6379',
      SESSION_ENC_KEY: 'iam-a-32-byte-secret-key-1234567890', // gitleaks:allow test fixture
      SESSION_TTL_MS: '86400000',
    });
    expect(cfg.SESSION_BACKEND).toBe('redis');
    expect(cfg.SESSION_TTL_MS).toBe(86400000);
  });

  it('rejects an invalid SESSION_BACKEND value', () => {
    expect(() =>
      devValidate({
        SSO_BASE_URL: 'https://sso.undip.ac.id',
        JWT_SECRET: TEST_JWT_SECRET,
        MS_TENANT_ID: 'tenant',
        MS_CLIENT_ID: 'client',
        MS_CLIENT_SECRET: 'secret',
        MS_REDIRECT_URI: 'http://localhost:3000/callback',
        CDP_URL: 'http://127.0.0.1:9223',
        SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
        SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
        CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
        SESSION_BACKEND: 'postgres',
      }),
    ).toThrow();
  });

  it('defaults SESSION_ABSOLUTE_TTL_MS to 7 days (604800000)', () => {
    const cfg = devValidate({
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      MS_TENANT_ID: 'tenant',
      MS_CLIENT_ID: 'client',
      MS_CLIENT_SECRET: 'secret',
      MS_REDIRECT_URI: 'http://localhost:3000/callback',
      CDP_URL: 'http://127.0.0.1:9223',
      SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
      SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
      CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
    });
    expect(cfg.SESSION_ABSOLUTE_TTL_MS).toBe(604800000);
  });

  it('accepts an explicit SESSION_ABSOLUTE_TTL_MS', () => {
    const cfg = devValidate({
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      MS_TENANT_ID: 'tenant',
      MS_CLIENT_ID: 'client',
      MS_CLIENT_SECRET: 'secret',
      MS_REDIRECT_URI: 'http://localhost:3000/callback',
      CDP_URL: 'http://127.0.0.1:9223',
      SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
      SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
      CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
      SESSION_ABSOLUTE_TTL_MS: '86400000',
    });
    expect(cfg.SESSION_ABSOLUTE_TTL_MS).toBe(86400000);
  });

  it('rejects SESSION_ABSOLUTE_TTL_MS below 1 minute', () => {
    expect(() =>
      devValidate({
        SSO_BASE_URL: 'https://sso.undip.ac.id',
        JWT_SECRET: TEST_JWT_SECRET,
        MS_TENANT_ID: 'tenant',
        MS_CLIENT_ID: 'client',
        MS_CLIENT_SECRET: 'secret',
        MS_REDIRECT_URI: 'http://localhost:3000/callback',
        CDP_URL: 'http://127.0.0.1:9223',
        SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
        SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
        CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
        SESSION_ABSOLUTE_TTL_MS: '1000',
      }),
    ).toThrow();
  });

  it('defaults TRUST_PROXY_HOPS to 0 when absent (fail-safe: no forwarded-header trust)', () => {
    const cfg = devValidate({
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      MS_TENANT_ID: 'tenant',
      MS_CLIENT_ID: 'client',
      MS_CLIENT_SECRET: 'secret',
      MS_REDIRECT_URI: 'http://localhost:3000/callback',
      CDP_URL: 'http://127.0.0.1:9223',
      SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
      SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
      CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
    });
    expect(cfg.TRUST_PROXY_HOPS).toBe(0);
  });

  it('accepts TRUST_PROXY_HOPS=1 (one trusted proxy) and TRUST_PROXY_HOPS=2 (two proxies)', () => {
    const cfg1 = devValidate({
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      MS_TENANT_ID: 'tenant',
      MS_CLIENT_ID: 'client',
      MS_CLIENT_SECRET: 'secret',
      MS_REDIRECT_URI: 'http://localhost:3000/callback',
      CDP_URL: 'http://127.0.0.1:9223',
      SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
      SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
      CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
      TRUST_PROXY_HOPS: '1',
    });
    expect(cfg1.TRUST_PROXY_HOPS).toBe(1);
    const cfg2 = devValidate({
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      MS_TENANT_ID: 'tenant',
      MS_CLIENT_ID: 'client',
      MS_CLIENT_SECRET: 'secret',
      MS_REDIRECT_URI: 'http://localhost:3000/callback',
      CDP_URL: 'http://127.0.0.1:9223',
      SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
      SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
      CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
      TRUST_PROXY_HOPS: '2',
    });
    expect(cfg2.TRUST_PROXY_HOPS).toBe(2);
  });

  it('rejects TRUST_PROXY_HOPS outside 0..2', () => {
    const base = {
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      MS_TENANT_ID: 'tenant',
      MS_CLIENT_ID: 'client',
      MS_CLIENT_SECRET: 'secret',
      MS_REDIRECT_URI: 'http://localhost:3000/callback',
      CDP_URL: 'http://127.0.0.1:9223',
      SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
      SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
      CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
    };
    expect(() => devValidate({ ...base, TRUST_PROXY_HOPS: '3' })).toThrow();
    expect(() => devValidate({ ...base, TRUST_PROXY_HOPS: '-1' })).toThrow();
    expect(() => devValidate({ ...base, TRUST_PROXY_HOPS: 'abc' })).toThrow();
  });

  it('rejects a non-integer TRUST_PROXY_HOPS (1.5 must not silently truncate/round)', () => {
    const base = {
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      MS_TENANT_ID: 'tenant',
      MS_CLIENT_ID: 'client',
      MS_CLIENT_SECRET: 'secret',
      MS_REDIRECT_URI: 'http://localhost:3000/callback',
      CDP_URL: 'http://127.0.0.1:9223',
      SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
      SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
      CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
    };
    // Without @IsInt, class-validator's implicit conversion accepts '1.5' and the
    // value 1.5 passes @Min(0)/@Max(2) — an operator typo would silently behave
    // as a fractional hop selector. It must be rejected (fail fast), and the
    // downstream mapper stays fail-closed for any non-integer that slips through.
    expect(() => devValidate({ ...base, TRUST_PROXY_HOPS: '1.5' })).toThrow();
  });
});

describe('validateEnv - notification vars', () => {
  const base = {
    SSO_BASE_URL: 'https://sso.undip.ac.id',
    JWT_SECRET: TEST_JWT_SECRET,
    MS_TENANT_ID: 't',
    MS_CLIENT_ID: 'c',
    MS_CLIENT_SECRET: 's',
    MS_REDIRECT_URI: 'https://r',
    CDP_URL: 'http://127.0.0.1:9999',
    SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/',
    SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
    CHROME_PROFILE_DIR: '/tmp/chrome-sso-profile',
  };

  it('default: notifikasi off, tanpa kredensial', () => {
    const cfg = devValidate(base);
    expect(cfg.NOTIFICATIONS_ENABLED).toBeFalsy();
    expect(cfg.FIREBASE_SERVICE_ACCOUNT_JSON).toBeUndefined();
    expect(cfg.NOTIF_POLL_CRON).toBeUndefined();
  });

  it('menerima nilai eksplisit', () => {
    const cfg = devValidate({
      ...base,
      NOTIFICATIONS_ENABLED: 'true',
      NOTIF_POLL_CRON: '*/5 * * * *',
      FIREBASE_SERVICE_ACCOUNT_JSON: 'e30=',
    });
    expect(cfg.NOTIFICATIONS_ENABLED).toBe(true);
    expect(cfg.NOTIF_POLL_CRON).toBe('*/5 * * * *');
    expect(cfg.FIREBASE_SERVICE_ACCOUNT_JSON).toBe('e30=');
  });

  it('reads the literal string "false" as disabled', () => {
    const cfg = devValidate({ ...base, NOTIFICATIONS_ENABLED: 'false' });
    expect(cfg.NOTIFICATIONS_ENABLED).toBe(false);
  });

  it('web-push limits default to 8 and 50 when absent', () => {
    const cfg = devValidate(base);
    expect(cfg.WEB_PUSH_MAX_SUBSCRIPTIONS).toBe(8);
    expect(cfg.WEB_PUSH_CYCLE_BUDGET).toBe(50);
  });

  it('web-push limits accept explicit values and reject < 1', () => {
    const cfg = devValidate({ ...base, WEB_PUSH_MAX_SUBSCRIPTIONS: '3', WEB_PUSH_CYCLE_BUDGET: '10' });
    expect(cfg.WEB_PUSH_MAX_SUBSCRIPTIONS).toBe(3);
    expect(cfg.WEB_PUSH_CYCLE_BUDGET).toBe(10);
    expect(() => devValidate({ ...base, WEB_PUSH_MAX_SUBSCRIPTIONS: '0' })).toThrow();
    expect(() => devValidate({ ...base, WEB_PUSH_CYCLE_BUDGET: '0' })).toThrow();
  });
});

describe('validateEnv - session keep-alive', () => {
  const base = {
    SSO_BASE_URL: 'https://sso.undip.ac.id',
    JWT_SECRET: TEST_JWT_SECRET,
    MS_TENANT_ID: 'tenant',
    MS_CLIENT_ID: 'client',
    MS_CLIENT_SECRET: 'secret',
    MS_REDIRECT_URI: 'http://localhost:3000/callback',
    CDP_URL: 'http://127.0.0.1:9223',
    SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
    SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
    CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
  };

  it('accepts the 30-day keep-alive cap and keep-alive settings', () => {
    const cfg = devValidate({
      ...base,
      SESSION_KEEPALIVE_ENABLED: 'true',
      SESSION_ABSOLUTE_TTL_MS: '2592000000',
      SESSION_KEEPALIVE_CONCURRENCY: '4',
    });
    expect(cfg.SESSION_KEEPALIVE_ENABLED).toBe(true);
    expect(cfg.SESSION_ABSOLUTE_TTL_MS).toBe(2592000000);
  });

  it('rejects keep-alive concurrency outside 1..10', () => {
    expect(() =>
      devValidate({
        ...base,
        SESSION_KEEPALIVE_CONCURRENCY: '11',
      }),
    ).toThrow();
  });

  it('defaults the keep-alive flag to false', () => {
    const cfg = devValidate(base);
    expect(cfg.SESSION_KEEPALIVE_ENABLED).toBe(false);
  });

  it('keeps the literal string "false" disabled instead of truthy', () => {
    const cfg = devValidate({ ...base, SESSION_KEEPALIVE_ENABLED: 'false' });
    expect(cfg.SESSION_KEEPALIVE_ENABLED).toBe(false);
  });

  it('still rejects a flag that is neither true/false nor 1/0', () => {
    expect(() =>
      devValidate({ ...base, SESSION_KEEPALIVE_ENABLED: 'yes' }),
    ).toThrow();
  });

  it('defaults NODE_ENV to production (fail-closed) and requires redis + strong JWT secret', () => {
    const base = {
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      SESSION_BACKEND: 'redis',
      REDIS_URL: 'rediss://u:p@host:6379',
      SESSION_ENC_KEY: 'k'.repeat(32),
    };
    expect(validateEnv(base).NODE_ENV).toBe('production');
    expect(() => validateEnv({ ...base, SESSION_BACKEND: 'memory' })).toThrow(/redis/i);
    expect(() =>
      validateEnv({
        ...base,
        JWT_SECRET: 'change-me-in-production-32chars-min',
      }),
    ).toThrow(/JWT_SECRET/);
    expect(() =>
      validateEnv({ ...base, JWT_SECRET: 'a'.repeat(32) }),
    ).toThrow(/JWT_SECRET/);
    expect(validateEnv(base).SESSION_BACKEND).toBe('redis');
  });

  it('validates REDIS_TLS_CA (PEM atau path file) and parses REDIS_TLS_VERIFY', () => {
    const base = {
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      SESSION_BACKEND: 'redis',
      REDIS_URL: 'rediss://u:p@host:6379',
      SESSION_ENC_KEY: 'k'.repeat(32),
      NODE_ENV: 'production',
    };
    const pem = '-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----\n';
    expect(validateEnv({ ...base, REDIS_TLS_CA: pem }).REDIS_TLS_CA).toBe(pem);
    const dir = mkdtempSync(join(tmpdir(), 'yodips-ca-'));
    try {
      const caFile = join(dir, 'ca.pem');
      writeFileSync(caFile, pem);
      expect(validateEnv({ ...base, REDIS_TLS_CA: caFile }).REDIS_TLS_CA).toBe(caFile);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(validateEnv({ ...base, REDIS_TLS_VERIFY: 'true' }).REDIS_TLS_VERIFY).toBe(true);
    expect(validateEnv({ ...base, REDIS_TLS_VERIFY: 'false' }).REDIS_TLS_VERIFY).toBe(false);
    expect(() => validateEnv({ ...base, REDIS_TLS_VERIFY: 'yes' })).toThrow();
    expect(() => validateEnv({ ...base, REDIS_TLS_CA: 'not-a-cert' })).toThrow(/REDIS_TLS_CA/);
    expect(() =>
      validateEnv({ ...base, REDIS_TLS_CA: '-----BEGIN CERTIFICATE-----\ntruncated' }),
    ).toThrow(/REDIS_TLS_CA/);
  });

  it('parses SESSION_LEGACY_CLIENT_ENABLED=false as false', () => {
    const cfg = devValidate({
      SSO_BASE_URL: 'https://sso.undip.ac.id',
      JWT_SECRET: TEST_JWT_SECRET,
      MS_TENANT_ID: 'tenant',
      MS_CLIENT_ID: 'client',
      MS_CLIENT_SECRET: 'secret',
      MS_REDIRECT_URI: 'http://localhost:3000/callback',
      CDP_URL: 'http://127.0.0.1:9223',
      SSO_DASHBOARD_URL: 'https://sso.undip.ac.id/pages/dashboard',
      SSO_LOGIN_URL: 'https://sso.undip.ac.id/auth/user/login',
      CHROME_PROFILE_DIR: '/tmp/sso-chrome-profile',
      SESSION_LEGACY_CLIENT_ENABLED: 'false',
      SESSION_MAX_PER_USER: '10',
    });
    expect(cfg.SESSION_LEGACY_CLIENT_ENABLED).toBe(false);
    expect(cfg.SESSION_MAX_PER_USER).toBe(10);
  });
});
