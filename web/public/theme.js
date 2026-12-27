// FOUC guard: apply the saved/system theme BEFORE the bundle paints.
// External file so the root CSP can drop script-src 'unsafe-inline'.
;(function () {
  try {
    var t = localStorage.getItem('sso_theme');
    var dark = t
      ? t === 'dark'
      : !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (dark) document.documentElement.classList.add('dark');
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  } catch (e) {
    // localStorage blocked — browser default theme applies.
  }
})();
