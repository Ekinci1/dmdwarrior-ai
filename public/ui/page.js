import { detectBrowserLocale, normalizeLocale } from './ui-core.js';
import { mountSearchWidget } from './ui-app.js';

async function init() {
  const container = document.getElementById('ddw-app');
  if (!container) return;
  document.body.classList.add('ddw-standalone');
  const params = new URLSearchParams(window.location.search);
  const queryLocale = params.get('locale');
  const documentLocale = document.documentElement.lang;
  const locale = queryLocale
    ? normalizeLocale(queryLocale)
    : (documentLocale && documentLocale !== 'en' ? normalizeLocale(documentLocale) : detectBrowserLocale(navigator));
  try {
    await mountSearchWidget(container, {
      mode: 'page',
      locale,
      showLanguageSelect: true,
      baseUrl: '',
      apiBase: '',
      theme: 'auto',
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
