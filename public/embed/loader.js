/*!
 * DMDWarrior AI — lightweight WordPress embed loader (Phase 5).
 * Loads the full widget assets only when the visitor activates the widget
 * (or when it becomes visible for data-lazy="visible").
 */
(function () {
  if (window.__ddwLoaderInitialized) return;
  window.__ddwLoaderInitialized = true;

  var LOCALE_LABELS = {
    en: 'Search DMDWarrior with AI',
    tr: 'DMDWarrior AI ile ara',
    zh: '使用 AI 搜索 DMDWarrior',
    hi: 'AI से DMDWarrior खोजें',
    es: 'Buscar en DMDWarrior con IA',
    fr: 'Rechercher sur DMDWarrior avec l’IA',
    de: 'DMDWarrior mit KI durchsuchen',
    pt: 'Pesquisar no DMDWarrior com IA',
    ru: 'Искать на DMDWarrior с помощью ИИ',
    ar: 'ابحث في DMDWarrior بالذكاء الاصطناعي'
  };
  var SUPPORTED = Object.keys(LOCALE_LABELS);
  var RTL = { ar: true };

  function pickLocale(raw) {
    var value = String(raw == null ? '' : raw).trim().toLowerCase();
    if (!value || value === 'auto') return '';
    var base = value.split(/[-_]/)[0];
    if (SUPPORTED.indexOf(value) !== -1) return value;
    if (SUPPORTED.indexOf(base) !== -1) return base;
    return '';
  }

  function resolveLocale(el) {
    var attr = pickLocale(el.getAttribute('data-locale'));
    if (attr) return attr;
    var docLang = pickLocale(document.documentElement && document.documentElement.lang);
    if (docLang) return docLang;
    var nav = (typeof navigator !== 'undefined' && navigator) || {};
    if (Array.isArray(nav.languages)) {
      for (var i = 0; i < nav.languages.length; i++) {
        var fromList = pickLocale(nav.languages[i]);
        if (fromList) return fromList;
      }
    }
    return pickLocale(nav.language) || 'en';
  }

  function resolveBaseUrl() {
    var script = document.currentScript;
    if (!script) {
      var scripts = document.querySelectorAll('script[src*="/embed/loader.js"]');
      if (scripts.length > 0) script = scripts[scripts.length - 1];
    }
    if (script && script.src) {
      try {
        return new URL('../', script.src).href.replace(/\/+$/, '');
      } catch (err) {
        // ignore malformed script url
      }
    }
    return '';
  }

  function injectLauncherCss() {
    if (document.querySelector('style[data-ddw-launcher-css="1"]')) return;
    var style = document.createElement('style');
    style.setAttribute('data-ddw-launcher-css', '1');
    style.textContent = [
      '.ddw-launcher{--ddw-l-bg:#ffffff;--ddw-l-text:#17212b;--ddw-l-muted:#4b5866;--ddw-l-border:#d4dce5;--ddw-l-primary:#a30000;--ddw-l-focus:#0b63ce;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans","Noto Sans Arabic",sans-serif;line-height:1.4}',
      '.ddw-launcher *{box-sizing:border-box}',
      '.ddw-launcher__btn{display:flex;align-items:center;gap:12px;width:100%;min-height:52px;padding:12px 16px;border:1px solid var(--ddw-l-border);border-radius:14px;background:var(--ddw-l-bg);color:var(--ddw-l-text);font:inherit;text-align:start;cursor:pointer;box-shadow:0 4px 14px rgba(16,24,40,.07)}',
      '.ddw-launcher__btn:hover{border-color:var(--ddw-l-primary)}',
      '.ddw-launcher__btn:focus-visible{outline:3px solid var(--ddw-l-focus);outline-offset:2px}',
      '.ddw-launcher__mark{display:inline-flex;align-items:center;justify-content:center;flex:0 0 38px;width:38px;height:38px;border-radius:10px;background:var(--ddw-l-primary);color:#ffffff;font-weight:800;font-size:1.05rem}',
      '.ddw-launcher__text{display:flex;flex-direction:column;min-width:0}',
      '.ddw-launcher__brand{font-size:.78rem;font-weight:700;color:var(--ddw-l-muted)}',
      '.ddw-launcher__label{font-size:.95rem;font-weight:700;overflow-wrap:anywhere}',
      '.ddw-launcher__icon{margin-inline-start:auto;color:var(--ddw-l-muted);font-size:1.1rem}',
      '@media (prefers-color-scheme:dark){.ddw-launcher:not([data-theme="light"]){--ddw-l-bg:#151d26;--ddw-l-text:#f3f5f7;--ddw-l-muted:#b6c2cf;--ddw-l-border:#334150;--ddw-l-primary:#c91212;--ddw-l-focus:#7cc4ff}}',
      '.ddw-launcher[data-theme="dark"]{--ddw-l-bg:#151d26;--ddw-l-text:#f3f5f7;--ddw-l-muted:#b6c2cf;--ddw-l-border:#334150;--ddw-l-primary:#c91212;--ddw-l-focus:#7cc4ff}',
      '@media (prefers-reduced-motion:reduce){.ddw-launcher__btn{transition:none}}'
    ].join('');
    (document.head || document.documentElement).appendChild(style);
  }

  var assetsInjected = false;
  var baseUrl = resolveBaseUrl();

  function ensureAssets() {
    if (assetsInjected) return;
    assetsInjected = true;
    var head = document.head || document.documentElement;
    if (!document.querySelector('link[data-ddw-css="1"]')) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = baseUrl + '/ui/app.css';
      link.setAttribute('data-ddw-css', '1');
      head.appendChild(link);
    }
    if (!document.querySelector('script[data-ddw-js="1"]')) {
      var script = document.createElement('script');
      script.type = 'module';
      script.src = baseUrl + '/embed/widget.js';
      script.setAttribute('data-ddw-js', '1');
      head.appendChild(script);
    }
  }

  function activate(container, config) {
    if (container.getAttribute('data-ddw-state') === 'ready' || container.getAttribute('data-ddw-state') === 'loading') return;
    container.setAttribute('data-ddw-state', 'loading');
    var payload = {
      el: container,
      config: {
        locale: config.locale,
        baseUrl: baseUrl,
        apiBase: baseUrl,
        theme: config.theme,
        autoFocus: true
      }
    };
    if (typeof window.__ddwMount === 'function') {
      Promise.resolve(window.__ddwMount(payload.el, payload.config))
        .then(function () { container.setAttribute('data-ddw-state', 'ready'); })
        .catch(function () { container.setAttribute('data-ddw-state', 'error'); });
      return;
    }
    if (!Array.isArray(window.__ddwQueue)) window.__ddwQueue = [];
    window.__ddwQueue.push(payload);
    ensureAssets();
  }

  function mountPlaceholder(container) {
    if (container.getAttribute('data-ddw-initialized') === '1') return;
    container.setAttribute('data-ddw-initialized', '1');
    container.setAttribute('data-ddw-state', 'lazy');
    var locale = resolveLocale(container);
    var themeAttr = container.getAttribute('data-theme');
    var theme = themeAttr === 'light' || themeAttr === 'dark' ? themeAttr : 'auto';
    var lazy = container.getAttribute('data-lazy') === 'visible' ? 'visible' : 'interaction';
    var customLabel = container.getAttribute('data-label');
    var label = customLabel && customLabel.trim() ? customLabel.trim() : (LOCALE_LABELS[locale] || LOCALE_LABELS.en);
    var config = { locale: locale, theme: theme, lazy: lazy };

    injectLauncherCss();
    var launcher = document.createElement('div');
    launcher.className = 'ddw-launcher';
    launcher.setAttribute('lang', locale);
    launcher.setAttribute('dir', RTL[locale] ? 'rtl' : 'ltr');
    if (theme !== 'auto') launcher.setAttribute('data-theme', theme);
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'ddw-launcher__btn';
    button.setAttribute('aria-label', label);
    var mark = document.createElement('span');
    mark.className = 'ddw-launcher__mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = 'D';
    var text = document.createElement('span');
    text.className = 'ddw-launcher__text';
    var brand = document.createElement('span');
    brand.className = 'ddw-launcher__brand';
    brand.textContent = 'DMDWarrior AI';
    var labelEl = document.createElement('span');
    labelEl.className = 'ddw-launcher__label';
    labelEl.textContent = label;
    text.appendChild(brand);
    text.appendChild(labelEl);
    var icon = document.createElement('span');
    icon.className = 'ddw-launcher__icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '⌕';
    button.appendChild(mark);
    button.appendChild(text);
    button.appendChild(icon);
    button.addEventListener('click', function () { activate(container, config); });
    launcher.appendChild(button);
    container.replaceChildren(launcher);
    container.__ddwRetry = function () { activate(container, config); };

    if (lazy === 'visible' && typeof IntersectionObserver === 'function') {
      var observer = new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
          if (entries[i].isIntersecting) {
            observer.disconnect();
            activate(container, config);
            break;
          }
        }
      }, { rootMargin: '200px 0px' });
      observer.observe(launcher);
    }
  }

  function init() {
    var nodes = document.querySelectorAll('[data-dmdwarrior-ai]');
    for (var i = 0; i < nodes.length; i++) mountPlaceholder(nodes[i]);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
