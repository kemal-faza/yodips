const KULON_HOST = 'kulon2.undip.ac.id';
const KULON_BASE = `https://${KULON_HOST}`;

/**
 * Content URLs come from Kulon HTML/JSON controlled by course authors. Only
 * https on the Kulon host (or a single-slash relative path on Kulon) may be
 * rendered as href/opened in a new tab.
 */
export function safeKulonUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || /[\x00-\x20\x7f]/.test(value)) return null;
  if (value.startsWith('/') && !value.startsWith('//')) {
    return `${KULON_BASE}${value}`;
  }
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.hostname.toLowerCase() !== KULON_HOST ||
      url.username ||
      url.password
    ) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

