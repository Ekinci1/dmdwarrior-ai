/**
 * Phase 9 Google Analytics 4 client loader (standalone localized landing pages only).
 *
 * Final product-owner rules (31 December 2026):
 *  - only the exact production hostname and the 10 canonical landing routes,
 *    https, no port/query/hash, canonical link match; never imported by the
 *    WordPress embed/widget, preview, API, health, 404 or static assets;
 *  - asks the same-origin eligibility endpoint GET /api/analytics-consent;
 *    nothing from Google is requested until the visitor explicitly allows
 *    analytics;
 *  - the visitor's choice is remembered in localStorage key
 *    "ddw-analytics-consent" with values "granted" or "denied" (the only
 *    allowed localStorage keys remain "ddw-theme" and this key); the footer
 *    "Analytics settings" control lets the visitor change the choice later;
 *  - after consent, only the analytics storage/cookies needed for basic traffic
 *    measurement are allowed (host-only cookies via cookie_domain "none",
 *    SameSite=Lax;Secure); ad_storage, ad_user_data, ad_personalization,
 *    functionality_storage and personalization_storage stay denied, Google
 *    signals/remarketing/ad personalization are disabled;
 *  - one gtag.js script + one sanitized page_view per page load: canonical
 *    page_location, origin-only page_referrer, sanitized title, ui_language and
 *    content_group; no query/chat/result/health/genetic/exon/mutation data;
 *  - standalone composer has no <form>, query URLs never load GA and external
 *    links (including result cards) are kept out of gtag.js click listeners;
 *    Enhanced Measurement form interactions, site search and outbound clicks
 *    are therefore disabled in the AI app;
 *  - withdrawing consent sets window["ga-disable-G-..."], updates consent to
 *    denied and removes only the host-only _ga cookies created by this app.
 */

export const ANALYTICS_HOSTNAME = 'ai.dmdwarrior.com';
export const ANALYTICS_ORIGIN = 'https://ai.dmdwarrior.com';
export const ANALYTICS_CONSENT_ENDPOINT = '/api/analytics-consent';
export const ANALYTICS_EXCLUDE_COOKIE = 'dmd_exclude_ga';
export const ANALYTICS_CONSENT_STORAGE_KEY = 'ddw-analytics-consent';
export const ANALYTICS_CONSENT_GRANTED = 'granted';
export const ANALYTICS_CONSENT_DENIED = 'denied';
export const GA_GTAG_SCRIPT_PREFIX = 'https://www.googletagmanager.com/gtag/js?id=';
export const ANALYTICS_PATH_LOCALES = Object.freeze({
  '/': 'en',
  '/tr': 'tr',
  '/zh': 'zh',
  '/hi': 'hi',
  '/es': 'es',
  '/fr': 'fr',
  '/de': 'de',
  '/pt': 'pt',
  '/ru': 'ru',
  '/ar': 'ar',
});
export const ANALYTICS_LOCALES = Object.freeze(Object.values(ANALYTICS_PATH_LOCALES));
export const ANALYTICS_PAGE_VIEW_FIELDS = Object.freeze([
  'page_location',
  'page_referrer',
  'page_title',
  'ui_language',
  'content_group',
]);
const MEASUREMENT_ID_PATTERN = /^G-[A-Z0-9]{10}$/;
const MAX_REFERRER_LENGTH = 512;
const MAX_TITLE_LENGTH = 160;

const CONSENT_FALLBACK = Object.freeze({
  analyticsConsentTitle: 'Optional analytics',
  analyticsConsentDescription: 'Allow anonymous page-view analytics? Search queries, chats and health details are never sent.',
  analyticsConsentAllow: 'Allow analytics',
  analyticsConsentDecline: 'Decline',
  analyticsConsentClose: 'Close',
});

export function cleanAnalyticsMeasurementId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return MEASUREMENT_ID_PATTERN.test(id) ? id : null;
}

export function analyticsLocaleForPath(pathname) {
  return typeof pathname === 'string' && Object.prototype.hasOwnProperty.call(ANALYTICS_PATH_LOCALES, pathname)
    ? ANALYTICS_PATH_LOCALES[pathname]
    : null;
}

export function isAnalyticsPath(pathname, search = '', hash = '') {
  if (search || hash) return false;
  return analyticsLocaleForPath(pathname) !== null;
}

export function isAnalyticsHost(hostname) {
  return hostname === ANALYTICS_HOSTNAME;
}

/**
 * Validate the SSR canonical URL and return the only page_location value that
 * may ever be sent: https://ai.dmdwarrior.com + one of the 10 canonical paths.
 */
export function safeAnalyticsPageLocation(href, locale) {
  if (typeof href !== 'string' || !ANALYTICS_LOCALES.includes(locale)) return '';
  let url;
  try {
    url = new URL(href);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' || url.hostname !== ANALYTICS_HOSTNAME || url.port) return '';
  if (url.username || url.password || url.search || url.hash) return '';
  const expectedPath = Object.keys(ANALYTICS_PATH_LOCALES).find((p) => ANALYTICS_PATH_LOCALES[p] === locale);
  if (!expectedPath || url.pathname !== expectedPath) return '';
  return `${ANALYTICS_ORIGIN}${expectedPath}`;
}

/**
 * Reduce a referrer to its scheme + host + "/" only. Paths, query strings,
 * fragments and credentials are dropped so article slugs or parameters can
 * never leak through the referrer field.
 */
export function sanitizeAnalyticsReferrer(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  let url;
  try {
    url = new URL(raw);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
  if (url.username || url.password) return '';
  return `${url.origin}/`.slice(0, MAX_REFERRER_LENGTH);
}

export function sanitizeAnalyticsTitle(raw, fallback = 'DMDWarrior AI') {
  const cleaned = String(raw ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TITLE_LENGTH);
  return cleaned || fallback;
}

export function buildAnalyticsPageView({ locale, pageLocation, pageTitle, referrer }) {
  if (!ANALYTICS_LOCALES.includes(locale)) return null;
  const location = safeAnalyticsPageLocation(pageLocation, locale);
  if (!location) return null;
  const params = {
    page_location: location,
    page_referrer: sanitizeAnalyticsReferrer(referrer),
    page_title: sanitizeAnalyticsTitle(pageTitle),
    ui_language: locale,
    content_group: locale,
  };
  // Whitelist guard: only the five static/sanitized fields above can leave.
  return Object.fromEntries(ANALYTICS_PAGE_VIEW_FIELDS.map((key) => [key, params[key]]));
}

export function hasAnalyticsExclusionCookie(cookie) {
  if (typeof cookie !== 'string' || !cookie) return false;
  return cookie
    .split(';')
    .some((part) => part.trim() === `${ANALYTICS_EXCLUDE_COOKIE}=1`);
}

export function consumeAnalyticsConsentResponse(body) {
  if (!body || body.load !== true) return null;
  return cleanAnalyticsMeasurementId(body.measurementId);
}

export function consentBannerText(messages, key) {
  const value = messages && typeof messages[key] === 'string' ? messages[key].trim() : '';
  return value || CONSENT_FALLBACK[key] || '';
}

function resolveStorage(win) {
  try {
    if (win && win.localStorage) return win.localStorage;
  } catch {
    // Access to localStorage can throw in privacy modes.
  }
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // Unavailable.
  }
  return null;
}

export function readStoredAnalyticsConsent(storage = null) {
  try {
    const target = storage || resolveStorage(typeof window !== 'undefined' ? window : null);
    const value = target?.getItem?.(ANALYTICS_CONSENT_STORAGE_KEY);
    return value === ANALYTICS_CONSENT_GRANTED || value === ANALYTICS_CONSENT_DENIED ? value : null;
  } catch {
    return null;
  }
}

export function storeAnalyticsConsent(value, storage = null) {
  if (value !== ANALYTICS_CONSENT_GRANTED && value !== ANALYTICS_CONSENT_DENIED) return false;
  try {
    const target = storage || resolveStorage(typeof window !== 'undefined' ? window : null);
    if (!target || typeof target.setItem !== 'function') return false;
    target.setItem(ANALYTICS_CONSENT_STORAGE_KEY, value);
    return true;
  } catch {
    return false;
  }
}

function setAnalyticsStatus(doc, status) {
  try {
    if (doc?.documentElement?.dataset) doc.documentElement.dataset.ddwAnalytics = status;
    else if (doc?.documentElement?.setAttribute) doc.documentElement.setAttribute('data-ddw-analytics', status);
  } catch {
    // Non-critical diagnostic attribute only.
  }
}

function findInjectedGtagScript(doc) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return null;
  const nodes = [...doc.querySelectorAll('script[data-ddw-ga4="1"], script[src]')];
  return nodes.find((node) => {
    if (!node) return false;
    if (node.getAttribute?.('data-ddw-ga4') === '1') return true;
    const src = node.getAttribute?.('src') || node.src || '';
    return typeof src === 'string' && src.startsWith(GA_GTAG_SCRIPT_PREFIX);
  }) || null;
}

function ensureGtagQueue(win) {
  if (!Array.isArray(win.dataLayer)) win.dataLayer = [];
  if (typeof win.gtag !== 'function') {
    win.gtag = function gtag() {
      win.dataLayer.push(arguments);
    };
  }
  return win.gtag;
}

function currentPageMatches(win, doc, locale) {
  const loc = win?.location;
  if (!loc || loc.protocol !== 'https:' || loc.port) return '';
  if (!isAnalyticsHost(loc.hostname) || !isAnalyticsPath(loc.pathname, loc.search, loc.hash)) return '';
  const canonicalLink = typeof doc?.querySelector === 'function' ? doc.querySelector('link[rel="canonical"]') : null;
  return safeAnalyticsPageLocation(canonicalLink?.href, locale);
}

/**
 * Keep gtag.js automatic outbound-click detection away from links on the page
 * (search result URLs, navigation, footer). The listener is registered in the
 * window capture phase BEFORE gtag.js loads; stopImmediatePropagation prevents
 * GA's later document/window listeners from seeing the click while leaving the
 * browser's default link navigation untouched. Same-origin links are not
 * intercepted.
 */
export function suppressAnalyticsLinkClicks(win, _doc = null) {
  if (!win || typeof win.addEventListener !== 'function') return () => {};
  const handler = (event) => {
    const target = event?.target;
    const link = typeof target?.closest === 'function' ? target.closest('a[href]') : null;
    if (!link) return;
    const href = link.getAttribute?.('href') || link.href || '';
    if (!href || href.startsWith('#')) return;
    try {
      const url = new URL(href, win.location?.href || `${ANALYTICS_ORIGIN}/`);
      if (url.origin !== (win.location?.origin || ANALYTICS_ORIGIN)) {
        if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
        else if (typeof event.stopPropagation === 'function') event.stopPropagation();
      }
    } catch {
      if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
    }
  };
  win.addEventListener('click', handler, true);
  win.addEventListener('auxclick', handler, true);
  return () => {
    try { win.removeEventListener?.('click', handler, true); } catch { /* noop */ }
    try { win.removeEventListener?.('auxclick', handler, true); } catch { /* noop */ }
  };
}

/**
 * Expire only the host-only _ga / _ga_* cookies created by this app. Never
 * touches a .dmdwarrior.com domain cookie that belongs to the other tools.
 */
export function removeAnalyticsCookies(doc) {
  if (!doc || typeof doc.cookie !== 'string' || !doc.cookie) return [];
  const names = doc.cookie
    .split(';')
    .map((part) => part.split('=')[0].trim())
    .filter((name) => /^(_ga|_ga_[A-Za-z0-9]+|_gid)$/.test(name));
  const unique = [...new Set(names)];
  for (const name of unique) {
    try {
      doc.cookie = `${name}=; Max-Age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
    } catch {
      // Cookie deletion is best-effort only.
    }
  }
  return unique;
}

function revokeAnalytics({ win, doc, measurementId }) {
  try {
    if (win && measurementId) win[`ga-disable-${measurementId}`] = true;
  } catch {
    // Non-critical.
  }
  try {
    if (win && typeof win.gtag === 'function') {
      win.gtag('consent', 'update', {
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied',
        analytics_storage: 'denied',
        functionality_storage: 'denied',
        personalization_storage: 'denied',
        security_storage: 'granted',
      });
    }
  } catch {
    // Non-critical.
  }
  removeAnalyticsCookies(doc);
}

/**
 * Render the localized, accessible standalone-only consent notice using DOM
 * APIs only (no inline HTML, no form element). Returns the banner element.
 */
export function renderAnalyticsConsentBanner({
  doc,
  root,
  messages,
  onAllow,
  onDecline,
  onClose = null,
  showClose = false,
}) {
  if (!doc || typeof doc.createElement !== 'function') return null;
  const container = root || doc.body || doc.documentElement;
  if (!container || typeof container.appendChild !== 'function') return null;
  const make = (tag, className, text = null) => {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    if (text !== null) el.textContent = text;
    return el;
  };
  const titleText = consentBannerText(messages, 'analyticsConsentTitle');
  const banner = make('section', 'ddw-consent');
  banner.setAttribute('role', 'region');
  banner.setAttribute('aria-label', titleText);
  const title = make('p', 'ddw-consent__title', titleText);
  const description = make('p', 'ddw-consent__description', consentBannerText(messages, 'analyticsConsentDescription'));
  const actions = make('div', 'ddw-consent__actions');
  const decline = make('button', 'ddw-consent__button ddw-consent__button--decline', consentBannerText(messages, 'analyticsConsentDecline'));
  decline.type = 'button';
  const allow = make('button', 'ddw-consent__button ddw-consent__button--allow', consentBannerText(messages, 'analyticsConsentAllow'));
  allow.type = 'button';
  decline.addEventListener('click', () => { if (typeof onDecline === 'function') onDecline(); });
  allow.addEventListener('click', () => { if (typeof onAllow === 'function') onAllow(); });
  actions.append(decline, allow);
  if (showClose && typeof onClose === 'function') {
    const close = make('button', 'ddw-consent__button ddw-consent__button--close', consentBannerText(messages, 'analyticsConsentClose'));
    close.type = 'button';
    close.addEventListener('click', () => onClose());
    actions.append(close);
  }
  banner.append(title, description, actions);
  container.appendChild(banner);
  return banner;
}

function removeElement(el) {
  try {
    if (!el) return;
    if (typeof el.remove === 'function') el.remove();
    else if (el.parentNode && typeof el.parentNode.removeChild === 'function') el.parentNode.removeChild(el);
  } catch {
    // Non-critical cleanup.
  }
}

/**
 * Consent-gated analytics controller. No gtag.js script is created and no GA
 * request is attempted before consent (explicit Allow or stored "granted").
 */
export function createAnalyticsController({
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null,
  fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
  endpoint = ANALYTICS_CONSENT_ENDPOINT,
  locale = null,
  messages = null,
  root = null,
  storage = null,
} = {}) {
  let status = 'idle';
  let startPromise = null;
  let loadPromise = null;
  let banner = null;
  let pending = null;
  let lastResult = null;
  let clickSuppression = null;
  let dispatched = false;
  let pageViewSent = false;
  let currentConsent = null;
  let settingsButtonBound = false;
  let settingsButton = null;

  const consentStorage = storage || resolveStorage(win);

  function setStatus(next, result = null) {
    status = next;
    setAnalyticsStatus(doc, next);
    if (result) lastResult = result;
    return result;
  }

  function removeBanner() {
    removeElement(banner);
    banner = null;
  }

  function setSettingsButtonVisible(visible) {
    if (!settingsButton) {
      try {
        settingsButton = typeof root?.querySelector === 'function'
          ? root.querySelector('.ddw-analytics-settings')
          : null;
      } catch {
        settingsButton = null;
      }
      if (!settingsButton && typeof doc?.querySelector === 'function') {
        try { settingsButton = doc.querySelector('.ddw-analytics-settings'); } catch { settingsButton = null; }
      }
    }
    if (settingsButton) {
      try {
        settingsButton.hidden = !visible;
        if (visible) settingsButton.removeAttribute?.('hidden');
        else settingsButton.setAttribute?.('hidden', '');
      } catch {
        // Non-critical UI control only.
      }
    }
  }

  function bindSettingsButton() {
    if (settingsButtonBound || !settingsButton) return;
    settingsButtonBound = true;
    try {
      settingsButton.addEventListener('click', () => { openPreferences(); });
    } catch {
      // Non-critical.
    }
  }

  function showConsentBanner({ withClose }) {
    removeBanner();
    if (!root || typeof root.appendChild !== 'function') return;
    banner = renderAnalyticsConsentBanner({
      doc,
      root,
      messages,
      onAllow: () => { void allow(); },
      onDecline: () => { void decline(); },
      onClose: withClose ? () => { closePreferences(); } : null,
      showClose: withClose,
    });
  }

  async function start() {
    if (startPromise) return startPromise;
    startPromise = (async () => {
      const loc = win?.location;
      if (!win || !doc || !loc || typeof fetchImpl !== 'function') {
        return setStatus('skipped', { status: 'skipped' });
      }
      if (loc.protocol !== 'https:' || loc.port) {
        return setStatus('skipped', { status: 'skipped' });
      }
      if (!isAnalyticsHost(loc.hostname) || !isAnalyticsPath(loc.pathname, loc.search, loc.hash)) {
        return setStatus('skipped', { status: 'skipped' });
      }
      const resolvedLocale = locale || analyticsLocaleForPath(loc.pathname);
      if (!currentPageMatches(win, doc, resolvedLocale)) {
        return setStatus('skipped', { status: 'skipped' });
      }
      if (win.navigator?.globalPrivacyControl === true) {
        return setStatus('privacy-signal', { status: 'privacy-signal' });
      }
      if (hasAnalyticsExclusionCookie(doc.cookie)) {
        return setStatus('excluded', { status: 'excluded' });
      }

      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          redirect: 'error',
          referrerPolicy: 'no-referrer',
        });
      } catch {
        return setStatus('consent-unavailable', { status: 'consent-unavailable' });
      }
      if (!response || response.ok !== true) {
        return setStatus('consent-unavailable', { status: 'consent-unavailable' });
      }
      let body;
      try {
        body = await response.json();
      } catch {
        return setStatus('consent-invalid', { status: 'consent-invalid' });
      }
      const measurementId = consumeAnalyticsConsentResponse(body);
      if (!measurementId) {
        return setStatus('disabled', { status: 'disabled' });
      }
      // Re-check after the async eligibility request (fail closed on change).
      const pageLocation = currentPageMatches(win, doc, resolvedLocale);
      if (!pageLocation) {
        return setStatus('skipped', { status: 'skipped' });
      }
      const pageView = buildAnalyticsPageView({
        locale: resolvedLocale,
        pageLocation,
        pageTitle: doc.title,
        referrer: doc.referrer,
      });
      if (!pageView) {
        return setStatus('skipped', { status: 'skipped' });
      }
      pending = { measurementId, pageView, locale: resolvedLocale };
      setSettingsButtonVisible(true);
      bindSettingsButton();

      const stored = readStoredAnalyticsConsent(consentStorage);
      currentConsent = stored;
      if (stored === ANALYTICS_CONSENT_DENIED) {
        return setStatus('declined', { status: 'declined', stored: true });
      }
      if (stored === ANALYTICS_CONSENT_GRANTED) {
        return loadAnalytics();
      }
      showConsentBanner({ withClose: false });
      return setStatus('consent-pending', { status: 'consent-pending', measurementId });
    })();
    return startPromise;
  }

  async function loadAnalytics() {
    if (!pending) return lastResult || { status };
    const { measurementId, pageView, locale: resolvedLocale } = pending;
    const stillValid = currentPageMatches(win, doc, resolvedLocale);
    if (!stillValid) {
      return setStatus('skipped', { status: 'skipped' });
    }
    if (dispatched) {
      // Preference changed back to granted on the same page: re-enable GA
      // without sending a duplicate page_view.
      try { delete win[`ga-disable-${measurementId}`]; } catch { /* noop */ }
      try {
        if (typeof win.gtag === 'function') {
          win.gtag('consent', 'update', {
            ad_storage: 'denied',
            ad_user_data: 'denied',
            ad_personalization: 'denied',
            analytics_storage: 'granted',
            functionality_storage: 'denied',
            personalization_storage: 'denied',
            security_storage: 'granted',
          });
        }
      } catch { /* noop */ }
      return setStatus('loaded', { status: 'loaded', measurementId, pageView, resumed: true });
    }
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      if (!clickSuppression) clickSuppression = suppressAnalyticsLinkClicks(win, doc);
      const gtag = ensureGtagQueue(win);
      gtag('consent', 'default', {
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied',
        analytics_storage: 'granted',
        functionality_storage: 'denied',
        personalization_storage: 'denied',
        security_storage: 'granted',
      });
      gtag('js', new Date());
      gtag('config', measurementId, {
        send_page_view: false,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        cookie_domain: 'none',
        cookie_flags: 'SameSite=Lax;Secure',
        page_location: pageView.page_location,
        page_referrer: pageView.page_referrer,
        page_title: pageView.page_title,
      });
      // Single sanitized manual page_view; no SPA, chat, query or result events.
      if (!pageViewSent) {
        gtag('event', 'page_view', pageView);
        pageViewSent = true;
      }
      if (!findInjectedGtagScript(doc)) {
        const script = doc.createElement('script');
        script.async = true;
        script.src = `${GA_GTAG_SCRIPT_PREFIX}${encodeURIComponent(measurementId)}`;
        script.setAttribute('data-ddw-ga4', '1');
        (doc.head || doc.documentElement).appendChild(script);
      }
      dispatched = true;
      return setStatus('loaded', { status: 'loaded', measurementId, pageView });
    })();
    return loadPromise;
  }

  async function allow() {
    await start();
    if (status === 'loaded') {
      removeBanner();
      return lastResult || { status: 'loaded' };
    }
    if (!pending) return lastResult || { status };
    const stillValid = currentPageMatches(win, doc, pending.locale);
    if (!stillValid) {
      removeBanner();
      return setStatus('skipped', { status: 'skipped' });
    }
    storeAnalyticsConsent(ANALYTICS_CONSENT_GRANTED, consentStorage);
    currentConsent = ANALYTICS_CONSENT_GRANTED;
    removeBanner();
    return loadAnalytics();
  }

  async function decline() {
    await start();
    if (!pending) return lastResult || { status };
    storeAnalyticsConsent(ANALYTICS_CONSENT_DENIED, consentStorage);
    currentConsent = ANALYTICS_CONSENT_DENIED;
    removeBanner();
    const wasDispatched = dispatched;
    if (wasDispatched) revokeAnalytics({ win, doc, measurementId: pending.measurementId });
    return setStatus('declined', { status: 'declined', ...(wasDispatched ? { revoked: true } : {}) });
  }

  function openPreferences() {
    if (!pending) return false;
    showConsentBanner({ withClose: true });
    return true;
  }

  function closePreferences() {
    removeBanner();
  }

  return {
    start,
    allow,
    decline,
    openPreferences,
    closePreferences,
    getStatus: () => status,
    getConsent: () => currentConsent,
    getResult: () => loadPromise || startPromise || Promise.resolve(lastResult),
    getBanner: () => banner,
  };
}

let pageAnalyticsController = null;

/** Idempotent standalone page entry called by page.js after hydration. */
export function initPageAnalytics(options = {}) {
  if (!pageAnalyticsController) {
    pageAnalyticsController = createAnalyticsController(options);
  }
  return pageAnalyticsController.start();
}

/** Access the page-level controller (diagnostics/tests only). */
export function getPageAnalyticsController() {
  return pageAnalyticsController;
}

/** Test helper: clear the module singleton between isolated cases. */
export function resetPageAnalyticsForTests() {
  pageAnalyticsController = null;
}
