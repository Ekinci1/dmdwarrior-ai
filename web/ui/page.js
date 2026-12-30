import { normalizeLocale } from './ui-core.js';
import { mountSearchWidget, normalizeTheme, readStoredTheme } from './ui-app.js';

async function init() {
  const container = document.getElementById('ddw-app');
  if (!container) return;
  document.body.classList.add('ddw-standalone');

  // URL path language is authoritative; no browser-language redirect or
  // ?locale= client-side switching. Legacy ?locale= is redirected by Express.
  const docLocale = document.documentElement.dataset.locale || document.documentElement.lang || 'en';
  const locale = normalizeLocale(docLocale);
  const theme = normalizeTheme(readStoredTheme());
  const ssrRoot = container.querySelector('.ddw-root');
  if (ssrRoot) ssrRoot.setAttribute('data-theme', theme);

  try {
    await mountSearchWidget(container, {
      mode: 'page',
      locale,
      showLanguageSelect: true,
      baseUrl: '',
      apiBase: '',
      theme,
      persistTheme: true,
      autoFocus: false,
    });
  } catch (err) {
    console.error('[ui] failed to initialize', err?.name || 'Error');
    const fallback = document.createElement('p');
    fallback.className = 'ddw-init-error';
    fallback.textContent = 'DMDWarrior AI';
    container.replaceChildren(fallback);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
