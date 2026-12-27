// Default untuk install baru (CWS): HARUS prod. Dev menimpa lewat popup
// (chrome.storage.sync) — default localhost membuat pengguna nyata gagal
// fetch tanpa penjelasan (insiden 2026-08-26).
export const DEFAULT_SERVER_URL = 'https://backend.crunchy.my.id';

/** Backend URLs allowed to receive session cookies/JWT: prod or local dev only. */
export function isAllowedBackendUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      return false;
    }
    return (
      url.origin === DEFAULT_SERVER_URL ||
      url.origin === 'http://localhost:3000' ||
      url.origin === 'http://127.0.0.1:3000'
    );
  } catch {
    return false;
  }
}

/** App origins allowed to drive the extension's external actions. */
export function isAllowedAppOrigin(raw: string): boolean {
  try {
    const app = new URL(raw);
    return (
      app.origin === 'https://sso.crunchy.my.id' ||
      app.origin === 'http://localhost:5173' ||
      app.origin === 'http://127.0.0.1:5173'
    );
  } catch {
    return false;
  }
}
export const SSO_LOGIN_URL = 'https://sso.undip.ac.id/auth/user/login';
const KULON_OIDC_URL = 'https://kulon2.undip.ac.id/auth/oidc/';
const SIAP_SSO_URL = 'https://siap.undip.ac.id/sso/login';

/**
 * base64 of the current unix second — the canonical SSO ticket algorithm
 * declared in `contract/backend-contract.json` (`ssoTicket.algorithm`:
 * "base64(decimal unix seconds)"). Mirrors backend SSOTicketService and
 * mobile `generateSsoTicket`. Uses `btoa` (not
 * Buffer) because MV3 service workers run in the browser. The optional clock
 * lets a test pin a fixed instant instead of the wall clock.
 */
export function generateTicket(nowSeconds: number = Math.floor(Date.now() / 1000)): string {
  return btoa(String(nowSeconds));
}

export function buildKulonTicketUrl(): string {
  return `${KULON_OIDC_URL}?t=${generateTicket()}`;
}

export function buildSiapTicketUrl(): string {
  return `${SIAP_SSO_URL}?t=${generateTicket()}`;
}