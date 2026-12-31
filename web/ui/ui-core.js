/**
 * Shared pure UI helpers for the DMDWarrior AI page and WordPress widget (Phase 5).
 * No DOM access here so this module is safely testable in Node and reusable in browsers.
 */
export const SUPPORTED_LOCALES = ['en', 'tr', 'zh', 'hi', 'es', 'fr', 'de', 'pt', 'ru', 'ar'];
export const RTL_LOCALES = ['ar'];
export const LOCALE_ROUTES = {
  en: '/',
  tr: '/tr',
  zh: '/zh',
  hi: '/hi',
  es: '/es',
  fr: '/fr',
  de: '/de',
  pt: '/pt',
  ru: '/ru',
  ar: '/ar',
};
export const HREFLANG_BY_LOCALE = {
  en: 'en',
  tr: 'tr',
  zh: 'zh-Hans',
  hi: 'hi',
  es: 'es',
  fr: 'fr',
  de: 'de',
  pt: 'pt-BR',
  ru: 'ru',
  ar: 'ar',
};
export const HTML_LANG_BY_LOCALE = {
  en: 'en',
  tr: 'tr',
  zh: 'zh-Hans',
  hi: 'hi',
  es: 'es',
  fr: 'fr',
  de: 'de',
  pt: 'pt-BR',
  ru: 'ru',
  ar: 'ar',
};
export const LOCALE_NAMES = {
  en: 'English',
  tr: 'Türkçe',
  zh: '中文',
  hi: 'हिन्दी',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  pt: 'Português',
  ru: 'Русский',
  ar: 'العربية',
};
export const ALLOWED_RESULT_TYPES = ['article', 'clinical_trial', 'dictionary', 'tool'];
export const ALLOWED_SOURCE_FILTERS = ['all', ...ALLOWED_RESULT_TYPES];
export const EXCERPT_MAX_CODE_POINTS = 240;
export const MAX_QUERY_CODE_POINTS = 250;
export const RESULT_LIMIT = 5;

export const MAIN_SITE_ORIGIN = 'https://dmdwarrior.com';
export const MAIN_SITE_NAV_URLS = {
  en: {
    home: 'https://dmdwarrior.com/',
    aboutUs: 'https://dmdwarrior.com/about-us/',
    contact: 'https://dmdwarrior.com/contact/',
    clinicalTrials: 'https://dmdwarrior.com/clinical-trials/',
    dictionary: 'https://dmdwarrior.com/duchenne-dictionary/',
    exonTool: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/',
  },
  tr: {
    home: 'https://dmdwarrior.com/tr/',
    aboutUs: 'https://dmdwarrior.com/tr/about-us/',
    contact: 'https://dmdwarrior.com/tr/contact/',
    clinicalTrials: 'https://dmdwarrior.com/clinical-trials/tr',
    dictionary: 'https://dmdwarrior.com/duchenne-dictionary/tr',
    exonTool: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/tr',
  },
  zh: {
    home: 'https://dmdwarrior.com/zh/',
    aboutUs: 'https://dmdwarrior.com/zh/about-us/',
    contact: 'https://dmdwarrior.com/zh/contact/',
    clinicalTrials: 'https://dmdwarrior.com/clinical-trials/zh',
    dictionary: 'https://dmdwarrior.com/duchenne-dictionary/zh',
    exonTool: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/zh',
  },
  hi: {
    home: 'https://dmdwarrior.com/hi/',
    aboutUs: 'https://dmdwarrior.com/hi/about-us/',
    contact: 'https://dmdwarrior.com/hi/contact/',
    clinicalTrials: 'https://dmdwarrior.com/clinical-trials/hi',
    dictionary: 'https://dmdwarrior.com/duchenne-dictionary/hi',
    exonTool: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/hi',
  },
  es: {
    home: 'https://dmdwarrior.com/es/',
    aboutUs: 'https://dmdwarrior.com/es/about-us/',
    contact: 'https://dmdwarrior.com/es/contact/',
    clinicalTrials: 'https://dmdwarrior.com/clinical-trials/es',
    dictionary: 'https://dmdwarrior.com/duchenne-dictionary/es',
    exonTool: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/es',
  },
  fr: {
    home: 'https://dmdwarrior.com/fr/',
    aboutUs: 'https://dmdwarrior.com/fr/about-us/',
    contact: 'https://dmdwarrior.com/fr/contact/',
    clinicalTrials: 'https://dmdwarrior.com/clinical-trials/fr',
    dictionary: 'https://dmdwarrior.com/duchenne-dictionary/fr',
    exonTool: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/fr',
  },
  de: {
    home: 'https://dmdwarrior.com/de/',
    aboutUs: 'https://dmdwarrior.com/de/about-us/',
    contact: 'https://dmdwarrior.com/de/contact/',
    clinicalTrials: 'https://dmdwarrior.com/clinical-trials/de',
    dictionary: 'https://dmdwarrior.com/duchenne-dictionary/de',
    exonTool: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/de',
  },
  pt: {
    home: 'https://dmdwarrior.com/pt/',
    aboutUs: 'https://dmdwarrior.com/pt/about-us/',
    contact: 'https://dmdwarrior.com/pt/contact/',
    clinicalTrials: 'https://dmdwarrior.com/clinical-trials/pt',
    dictionary: 'https://dmdwarrior.com/duchenne-dictionary/pt',
    exonTool: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/pt',
  },
  ru: {
    home: 'https://dmdwarrior.com/ru/',
    aboutUs: 'https://dmdwarrior.com/ru/about-us/',
    contact: 'https://dmdwarrior.com/ru/contact/',
    clinicalTrials: 'https://dmdwarrior.com/clinical-trials/ru',
    dictionary: 'https://dmdwarrior.com/duchenne-dictionary/ru',
    exonTool: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/ru',
  },
  ar: {
    home: 'https://dmdwarrior.com/ar/',
    aboutUs: 'https://dmdwarrior.com/ar/about-us/',
    contact: 'https://dmdwarrior.com/ar/contact/',
    clinicalTrials: 'https://dmdwarrior.com/clinical-trials/ar',
    dictionary: 'https://dmdwarrior.com/duchenne-dictionary/ar',
    exonTool: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/ar',
  },
};
export const WHATSAPP_CHANNEL_URL = 'https://whatsapp.com/channel/0029VawlBUg5q08b6BIgRP0m';

export function localeRoute(locale) {
  return LOCALE_ROUTES[normalizeLocale(locale)] || '/';
}

export function mainSiteNavUrls(locale) {
  return MAIN_SITE_NAV_URLS[normalizeLocale(locale)] || MAIN_SITE_NAV_URLS.en;
}

export function mainSiteFooterUrls(locale) {
  const urls = mainSiteNavUrls(locale);
  return { home: urls.home, aboutUs: urls.aboutUs, contact: urls.contact };
}

export function languageLinkLabel(locale) {
  return normalizeLocale(locale).toUpperCase();
}

export function headerNavItems(locale, messages = {}) {
  const normalized = normalizeLocale(locale);
  const urls = mainSiteNavUrls(normalized);
  const labels = messages && typeof messages.nav === 'object' && messages.nav ? messages.nav : {};
  return [
    { key: 'home', label: labels.home || 'Home', href: localeRoute(normalized), external: false, icon: null },
    { key: 'clinicalTrials', label: labels.clinicalTrials || 'Clinical Trials', href: urls.clinicalTrials, external: true, icon: 'external' },
    { key: 'dictionary', label: labels.dictionary || 'Duchenne Dictionary', href: urls.dictionary, external: true, icon: 'external' },
    { key: 'exonTool', label: labels.exonTool || 'Exon Deletion Tool', href: urls.exonTool, external: true, icon: 'external' },
    { key: 'whatsapp', label: labels.whatsapp || 'WhatsApp Channel', href: WHATSAPP_CHANNEL_URL, external: true, icon: 'external-whatsapp' },
  ];
}

export function htmlLangForLocale(locale) {
  return HTML_LANG_BY_LOCALE[normalizeLocale(locale)] || 'en';
}

export function hreflangForLocale(locale) {
  return HREFLANG_BY_LOCALE[normalizeLocale(locale)] || 'en';
}

export function normalizeLocale(value, fallback = 'en') {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return fallback;
  const base = raw.split(/[-_]/)[0];
  if (SUPPORTED_LOCALES.includes(raw)) return raw;
  if (SUPPORTED_LOCALES.includes(base)) return base;
  return fallback;
}

export function detectBrowserLocale(navigatorLike = null) {
  const nav = navigatorLike ?? (typeof navigator !== 'undefined' ? navigator : null);
  if (!nav) return 'en';
  const candidates = [];
  if (Array.isArray(nav.languages)) candidates.push(...nav.languages);
  if (nav.language) candidates.push(nav.language);
  for (const candidate of candidates) {
    const raw = String(candidate ?? '').trim().toLowerCase();
    if (!raw) continue;
    const base = raw.split(/[-_]/)[0];
    if (SUPPORTED_LOCALES.includes(raw)) return raw;
    if (SUPPORTED_LOCALES.includes(base)) return base;
  }
  return 'en';
}

export function localeDirection(locale) {
  return RTL_LOCALES.includes(normalizeLocale(locale)) ? 'rtl' : 'ltr';
}

export function validateQuery(raw) {
  if (typeof raw !== 'string') return { ok: false, error: 'empty' };
  const query = raw.trim();
  if (!query) return { ok: false, error: 'empty' };
  if ([...query].length > MAX_QUERY_CODE_POINTS) return { ok: false, error: 'too_long' };
  return { ok: true, query };
}

export function interpolate(template, vars = {}) {
  if (typeof template !== 'string') return '';
  return template.replace(/\{(\w+)\}/g, (match, key) => (
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match
  ));
}

export function message(messages, key, vars = {}) {
  const value = messages && typeof messages === 'object' ? messages[key] : undefined;
  if (typeof value !== 'string') return '';
  return interpolate(value, vars);
}

export function typeLabel(messages, type) {
  const labels = messages && typeof messages === 'object' ? messages.typeLabels : undefined;
  const value = labels && typeof labels === 'object' ? labels[type] : undefined;
  return typeof value === 'string' && value ? value : String(type ?? '');
}

export function trialStatusLabel(messages, status) {
  const labels = messages && typeof messages === 'object' ? messages.statusLabels : undefined;
  const value = labels && typeof labels === 'object' ? labels[status] : undefined;
  return typeof value === 'string' && value ? value : String(status ?? '');
}

export function isSafeResultUrl(url) {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.hostname !== 'dmdwarrior.com') return false;
    if (parsed.username || parsed.password || parsed.port) return false;
    return true;
  } catch {
    return false;
  }
}

export function formatDate(value, locale = 'en') {
  if (typeof value !== 'string' || !value) return '';
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return trimmed;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return trimmed.slice(0, 10);
  try {
    return new Intl.DateTimeFormat(normalizeLocale(locale), {
      year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
    }).format(date);
  } catch {
    return `${match[1]}-${match[2]}-${match[3]}`;
  }
}

export function mapResults(rawResults, locale, messages) {
  if (!Array.isArray(rawResults)) return [];
  const localeCode = normalizeLocale(locale);
  const out = [];
  for (const raw of rawResults) {
    if (!raw || typeof raw !== 'object') continue;
    if (typeof raw.title !== 'string' || !raw.title.trim()) continue;
    if (!isSafeResultUrl(raw.url)) continue;
    const type = ALLOWED_RESULT_TYPES.includes(raw.type) ? raw.type : 'article';
    const model = {
      id: typeof raw.id === 'string' ? raw.id : raw.url,
      type,
      typeLabel: typeLabel(messages, type),
      title: raw.title.trim(),
      description: typeof raw.description === 'string' ? raw.description.trim() : '',
      excerpt: typeof raw.excerpt === 'string'
        ? Array.from(raw.excerpt.trim()).slice(0, EXCERPT_MAX_CODE_POINTS).join('')
        : '',
      url: raw.url,
      locale: typeof raw.locale === 'string' ? raw.locale : localeCode,
      isLanguageFallback: raw.isLanguageFallback === true,
      updatedAt: raw.updatedAt ? formatDate(raw.updatedAt, localeCode) : '',
      nctIds: Array.isArray(raw.nctIds) ? raw.nctIds.filter((id) => typeof id === 'string' && /^NCT\d{8}$/.test(id)) : [],
      trial: null,
      termName: typeof raw.termName === 'string' && raw.termName.trim() ? raw.termName.trim() : '',
      relatedLinks: [],
    };
    if (raw.trial && typeof raw.trial === 'object') {
      const trial = {};
      for (const key of ['studyTitle', 'sponsor', 'status']) {
        if (typeof raw.trial[key] === 'string' && raw.trial[key].trim()) trial[key] = raw.trial[key].trim();
      }
      if (trial.status) trial.statusLabel = trialStatusLabel(messages, trial.status);
      if (Object.keys(trial).length > 0) model.trial = trial;
    }
    if (Array.isArray(raw.relatedLinks)) {
      const seen = new Set();
      for (const link of raw.relatedLinks) {
        if (!link || typeof link !== 'object') continue;
        if (typeof link.title !== 'string' || !link.title.trim()) continue;
        if (!isSafeResultUrl(link.url) || seen.has(link.url)) continue;
        const linkType = ALLOWED_RESULT_TYPES.includes(link.type) ? link.type : 'article';
        model.relatedLinks.push({ title: link.title.trim(), url: link.url, type: linkType });
        seen.add(link.url);
        if (model.relatedLinks.length >= 3) break;
      }
    }
    out.push(model);
    if (out.length >= RESULT_LIMIT) break;
  }
  return out;
}

export const PREPARING_MAX_RETRIES = 2;
export const PREPARING_RETRY_FALLBACK_MS = 1000;
export const PREPARING_RETRY_MAX_MS = 5000;

export function parseRetryAfterMs(value, { fallbackMs = 1000, maxMs = 5000 } = {}) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return fallbackMs;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, Math.min(maxMs, Math.round(seconds * 1000)));
  const at = Date.parse(raw);
  if (Number.isFinite(at)) return Math.max(0, Math.min(maxMs, at - Date.now()));
  return fallbackMs;
}

export function classifyHttpError(httpStatus, errorCode = null) {
  if (errorCode === 'empty_query' || errorCode === 'invalid_query' || errorCode === 'invalid_body' || errorCode === 'invalid_json' || errorCode === 'invalid_content_type' || errorCode === 'invalid_source_type') return 'invalid_query';
  if (errorCode === 'too_long' || errorCode === 'query_too_long') return 'too_long';
  if (httpStatus === 503 && errorCode === 'service_initializing') return 'initializing';
  if (httpStatus === 429) return 'rate_limited';
  if (httpStatus === 400) return 'invalid_query';
  return 'server';
}

/**
 * Bounded auto-retry policy for the transient "search engine is initializing"
 * response. Returns the delay to wait (ms) or null when the next outcome must
 * be treated as a visible, final error (prevents an endless loading state).
 */
export function preparingRetryDelayMs({
  httpStatus = 503,
  errorCode = null,
  retryAfter = null,
  attemptIndex = 0,
  maxRetries = PREPARING_MAX_RETRIES,
  fallbackMs = PREPARING_RETRY_FALLBACK_MS,
  maxMs = PREPARING_RETRY_MAX_MS,
} = {}) {
  if (classifyHttpError(httpStatus, errorCode) !== 'initializing') return null;
  if (!Number.isInteger(attemptIndex) || attemptIndex >= maxRetries) return null;
  return parseRetryAfterMs(retryAfter, { fallbackMs, maxMs });
}

export function errorMessageKey(kind) {
  switch (kind) {
    case 'network': return 'errorNetwork';
    case 'rate_limited': return 'errorRateLimited';
    case 'invalid_query': return 'errorInvalidQuery';
    case 'too_long': return 'errorTooLong';
    case 'starting': return 'errorStarting';
    default: return 'errorServer';
  }
}
