// Light / dark theme. Choice is per device: 'system' (follow the phone), 'light' or 'dark'.
// Loaded as a plain script in <head> so the right colours show before the app draws (no flash).
(function () {
  const KEY = 'budget.theme';
  const media = window.matchMedia('(prefers-color-scheme: dark)');

  function apply() {
    const pref = localStorage.getItem(KEY) || 'system';
    const dark = pref === 'dark' || (pref === 'system' && media.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? '#0b0f14' : '#f4f6f8';
  }

  window.budgetTheme = {
    get: () => localStorage.getItem(KEY) || 'system',
    set(pref) { localStorage.setItem(KEY, pref); apply(); },
    isDark: () => document.documentElement.dataset.theme === 'dark',
    toggle() { this.set(this.isDark() ? 'light' : 'dark'); },
  };

  media.addEventListener?.('change', apply);
  apply();
})();
