import { describe, expect, it } from 'vitest';
import { safeKulonUrl } from './kulon-url';

describe('safeKulonUrl', () => {
  it('accepts https Kulon URLs and resolves single-slash relative paths', () => {
    expect(safeKulonUrl('https://kulon2.undip.ac.id/mod/assign/view.php?id=1')).toBe(
      'https://kulon2.undip.ac.id/mod/assign/view.php?id=1',
    );
    expect(safeKulonUrl('/pluginfile.php/1/x.pdf')).toBe(
      'https://kulon2.undip.ac.id/pluginfile.php/1/x.pdf',
    );
  });

  it.each([
    'javascript:alert(1)//pluginfile.php/x',
    'data:text/html,<script>alert(1)</script>',
    'http://kulon2.undip.ac.id/mod/x',
    'https://kulon2.undip.ac.id.evil.example/mod/x',
    'https://evil.example/pluginfile.php/x',
    'https://user:pass@kulon2.undip.ac.id/mod/x',
    '//evil.example/mod/x',
    '',
  ])('rejects unsafe URL %s', (url) => {
    expect(safeKulonUrl(url)).toBeNull();
  });
});
