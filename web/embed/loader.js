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

  var assetsInjected = false;
  var baseUrl = resolveBaseUrl();

  function injectLauncherCss() {
    if (document.querySelector('link[data-ddw-launcher-css="1"]')) return;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = baseUrl + '/embed/launcher.css';
    link.setAttribute('data-ddw-launcher-css', '1');
    (document.head || document.documentElement).appendChild(link);
  }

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
    var markImg = document.createElement('img');
    markImg.src = baseUrl + '/ui/brand/favicon-32.png';
    markImg.alt = '';
    markImg.width = 36;
    markImg.height = 36;
    mark.appendChild(markImg);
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
