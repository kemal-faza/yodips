import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('SPA root security headers', () => {
  it('keeps script-src free of unsafe-inline and uses an external theme bootstrap', () => {
    const indexHtml = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');
    const vercel = JSON.parse(
      readFileSync(resolve(__dirname, '../../vercel.json'), 'utf8'),
    ) as { headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }> };
    const root = vercel.headers.find((h) => h.source === '/(.*)');
    const csp = root?.headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
    const scriptSrc = csp.match(/script-src[^;]*/)?.[0] ?? '';
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).toContain("'self'");
    expect(indexHtml).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/i);
    expect(indexHtml).toContain('src="/theme.js"');
  });
});
