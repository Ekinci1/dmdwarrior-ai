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
export const MAX_QUERY_CODE_POINTS = 250;
export const RESULT_LIMIT = 5;

export function localeRoute(locale) {
  return LOCALE_ROUTES[normalizeLocale(locale)] || '/';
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

export function classifyHttpError(httpStatus, errorCode = null) {
  if (errorCode === 'empty_query' || errorCode === 'invalid_query' || errorCode === 'invalid_body' || errorCode === 'invalid_json' || errorCode === 'invalid_content_type') return 'invalid_query';
  if (errorCode === 'too_long' || errorCode === 'query_too_long') return 'too_long';
  if (httpStatus === 429) return 'rate_limited';
  if (httpStatus === 400) return 'invalid_query';
  return 'server';
}

export function errorMessageKey(kind) {
  switch (kind) {
    case 'network': return 'errorNetwork';
    case 'rate_limited': return 'errorRateLimited';
    case 'invalid_query': return 'errorInvalidQuery';
    case 'too_long': return 'errorTooLong';
    default: return 'errorServer';
  }
}
