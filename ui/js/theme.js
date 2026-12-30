  // The theme is set before the page is drawn: Paper, Night, or whichever the system uses.

  const THEMES = { system: 'Auto', light: 'Light', dark: 'Dark' };
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  let theme = 'system';
  try { theme = localStorage.getItem('theme') || 'system'; } catch {}
  function applyTheme() {
    if (!THEMES[theme]) theme = 'system';
    document.documentElement.dataset.theme = theme === 'system' ? (systemDark.matches ? 'dark' : 'light') : theme;
    for (const b of document.querySelectorAll('[data-set-theme]')) b.setAttribute('aria-pressed', b.dataset.setTheme === theme);
  }
  applyTheme();
  systemDark.addEventListener('change', applyTheme);
