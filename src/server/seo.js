/**
 * Phase 8 multilingual SEO + lightweight SSR landing pages.
 *
 * No frontend framework: every indexable locale landing page is rendered by
 * Express into complete HTML with canonical, reciprocal hreflang, Open Graph,
 * Twitter Card, JSON-LD and localized welcome content. The client module
 * (/ui/page.js) then hydrates the same markup into the interactive assistant.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_LOCALES } from '../search/text.js';

export const SITE_ORIGIN = 'https://ai.dmdwarrior.com';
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
export const ROUTE_LOCALES = Object.fromEntries(Object.entries(LOCALE_ROUTES).map(([locale, route]) => [route, locale]));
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
export const OG_LOCALE_FALLBACK = {
  en: 'en_US', tr: 'tr_TR', zh: 'zh_CN', hi: 'hi_IN', es: 'es_ES',
  fr: 'fr_FR', de: 'de_DE', pt: 'pt_BR', ru: 'ru_RU', ar: 'ar_AR',
};
export const ROBOTS_TXT = `User-agent: *
Allow: /
Sitemap: ${SITE_ORIGIN}/sitemap.xml
`;
export const LOCALIZED_ALIASES = {
  'en-us': 'en', 'en-gb': 'en', 'tr-tr': 'tr', 'zh-cn': 'zh', 'zh-hans': 'zh',
  'zh-sg': 'zh', 'hi-in': 'hi', 'es-es': 'es', 'es-mx': 'es', 'fr-fr': 'fr',
  'de-de': 'de', 'pt-br': 'pt', 'pt-pt': 'pt', 'ru-ru': 'ru', 'ar-sa': 'ar',
};
const LANGUAGE_NAMES_FALLBACK = {
  en: 'English', tr: 'Türkçe', zh: '中文', hi: 'हिन्दी', es: 'Español',
  fr: 'Français', de: 'Deutsch', pt: 'Português', ru: 'Русский', ar: 'العربية',
};
const TOPIC_ORDER = ['clinicalTrials', 'treatments', 'understand', 'dailyCare'];

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOCALES_DIR = path.join(ROOT, 'web', 'ui', 'locales');
const localeCache = new Map();

export function canonicalPath(locale) {
  return LOCALE_ROUTES[locale] ?? '/';
}

export function canonicalUrl(locale) {
  return `${SITE_ORIGIN}${canonicalPath(locale)}`;
}

export function localizedHreflangUrl(locale) {
  return `${SITE_ORIGIN}${LOCALE_ROUTES[locale]}`;
}

export function normalizeLegacyLocale(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim().toLowerCase().replace(/_/g, '-');
  if (!raw) return null;
  if (SUPPORTED_LOCALES.includes(raw)) return raw;
  return LOCALIZED_ALIASES[raw] ?? null;
}

export async function getLocaleMessages(locale) {
  if (!SUPPORTED_LOCALES.includes(locale)) throw new Error(`Unsupported locale: ${locale}`);
  if (!localeCache.has(locale)) {
    const raw = await readFile(path.join(LOCALES_DIR, `${locale}.json`), 'utf8');
    localeCache.set(locale, JSON.parse(raw));
  }
  return localeCache.get(locale);
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeJsonForHtml(value) {
  // Keep JSON-LD valid JSON while preventing a literal </script> breakout.
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export function buildJsonLd(locale, messages) {
  const url = canonicalUrl(locale);
  const languages = SUPPORTED_LOCALES.map((l) => HREFLANG_BY_LOCALE[l]);
  return escapeJsonForHtml({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebApplication',
        '@id': `${url}#webapp`,
        name: 'DMDWarrior AI',
        url,
        description: messages.seoDescription,
        inLanguage: messages.htmlLang || HREFLANG_BY_LOCALE[locale],
        availableLanguage: languages,
        isAccessibleForFree: true,
        publisher: { '@id': `${SITE_ORIGIN}/#organization` },
      },
      {
        '@type': 'Organization',
        '@id': `${SITE_ORIGIN}/#organization`,
        name: 'DMDWarrior',
        url: 'https://dmdwarrior.com',
        logo: `${SITE_ORIGIN}/ui/brand/favicon-512.png`,
      },
    ],
  });
}

export function cspWithScriptHash(scriptText) {
  const hash = createHash('sha256').update(scriptText, 'utf8').digest('base64');
  return `default-src 'none'; script-src 'self' 'sha256-${hash}'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
}

export function renderHreflangLinks() {
  const lines = [];
  for (const locale of SUPPORTED_LOCALES) {
    lines.push(`<link rel="alternate" hreflang="${HREFLANG_BY_LOCALE[locale]}" href="${localizedHreflangUrl(locale)}">`);
  }
  lines.push(`<link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}/">`);
  return lines.join('\n  ');
}

export function renderLanguageLinks(locale, messages, { className = 'ddw-lang' } = {}) {
  const names = { ...LANGUAGE_NAMES_FALLBACK, ...(messages.languageNames || {}) };
  const links = SUPPORTED_LOCALES.map((code) => {
    const active = code === locale;
    return `<a href="${LOCALE_ROUTES[code]}" hreflang="${HREFLANG_BY_LOCALE[code]}" lang="${HREFLANG_BY_LOCALE[code]}"${active ? ' aria-current="page"' : ''}>${escapeHtml(names[code] || code)}</a>`;
  }).join('');
  return `<nav class="${className}" aria-label="${escapeHtml(messages.languageSelectorLabel || 'Language')}">${links}</nav>`;
}

function topicIconSvg(key) {
  if (key === 'clinicalTrials') {
    return '<svg class="ddw-topic__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 3h6M10 3v5l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3"/></svg>';
  }
  if (key === 'treatments') {
    return '<svg class="ddw-topic__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M7 4v6M17 4v6M7 14h10M7 18h6"/></svg>';
  }
  if (key === 'understand') {
    return '<svg class="ddw-topic__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 5a3 3 0 0 1 3-1h5v16H7a3 3 0 0 0-3 1V5zm16 0a3 3 0 0 0-3-1h-5v16h5a3 3 0 0 1 3 1V5z"/></svg>';
  }
  return '<svg class="ddw-topic__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20.8 5.6a5 5 0 0 0-7.1 0L12 7.3l-1.7-1.7a5 5 0 0 0-7.1 7.1L12 21l8.8-8.3a5 5 0 0 0 0-7.1z"/></svg>';
}

function sendIconSvg() {
  return '<svg class="ddw-send__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
}

export function renderLandingHtml(locale, messages) {
  const pathUrl = canonicalUrl(locale);
  const lang = messages.htmlLang || HREFLANG_BY_LOCALE[locale];
  const dir = messages.dir === 'rtl' ? 'rtl' : 'ltr';
  const ldJson = buildJsonLd(locale, messages);
  const topics = messages.topics || {};
  const productName = messages.productName || 'DMDWarrior AI';
  const topicCards = TOPIC_ORDER.map((key, idx) => {
    const topic = topics[key] || {};
    return `<button type="button" class="ddw-topic ddw-topic--${key}" data-topic-key="${key}" data-topic-query="${escapeHtml(topic.query || '')}" data-topic-index="${idx}">
      ${topicIconSvg(key)}
      <span class="ddw-topic__text">
        <span class="ddw-topic__title">${escapeHtml(topic.title || '')}</span>
        <span class="ddw-topic__desc">${escapeHtml(topic.description || '')}</span>
      </span>
    </button>`;
  }).join('\n      ');

  return `<!doctype html>
<html lang="${escapeHtml(lang)}" dir="${dir}" data-locale="${locale}" data-theme="system">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="theme-color" content="#c10000">
  <title>${escapeHtml(messages.seoTitle)}</title>
  <meta name="description" content="${escapeHtml(messages.seoDescription)}">
  <meta name="robots" content="index, follow, max-image-preview:large">
  <link rel="canonical" href="${pathUrl}">
  ${renderHreflangLinks()}
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${escapeHtml(productName)}">
  <meta property="og:title" content="${escapeHtml(messages.seoTitle)}">
  <meta property="og:description" content="${escapeHtml(messages.seoDescription)}">
  <meta property="og:url" content="${pathUrl}">
  <meta property="og:locale" content="${escapeHtml(messages.ogLocale || OG_LOCALE_FALLBACK[locale])}">
  <meta property="og:image" content="${SITE_ORIGIN}/ui/brand/favicon-512.png">
  <meta property="og:image:alt" content="${escapeHtml(productName)}">
  <meta name="twitter:card" content="summary">
  <meta name="twitter:title" content="${escapeHtml(messages.seoTitle)}">
  <meta name="twitter:description" content="${escapeHtml(messages.seoDescription)}">
  <meta name="twitter:image" content="${SITE_ORIGIN}/ui/brand/favicon-512.png">
  <link rel="icon" type="image/png" sizes="32x32" href="/ui/brand/favicon-32.png">
  <link rel="icon" type="image/png" sizes="512x512" href="/ui/brand/favicon-512.png">
  <link rel="apple-touch-icon" href="/ui/brand/favicon-180.png">
  <link rel="stylesheet" href="/ui/app.css">
  <script type="module" src="/ui/page.js"></script>
  <script type="application/ld+json">${ldJson}</script>
</head>
<body class="ddw-standalone">
  <div id="ddw-app">
    <div class="ddw-root ddw-mode-page" lang="${escapeHtml(lang)}" dir="${dir}" data-theme="system" data-locale="${locale}">
      <a class="ddw-skip-link" href="#ddw-main">${escapeHtml(messages.skipToContent)}</a>
      <header class="ddw-header">
        <div class="ddw-brand">
          <span class="ddw-brand__logo" aria-hidden="true">
            <img class="ddw-logo ddw-logo--light" src="/ui/brand/dmdwarrior-logo-light.png" alt="" width="600" height="200">
            <img class="ddw-logo ddw-logo--dark" src="/ui/brand/dmdwarrior-logo-dark.png" alt="" width="600" height="200">
          </span>
          <span class="ddw-brand__name">${escapeHtml(productName)}</span>
        </div>
        <div class="ddw-header__actions">
          <div class="ddw-theme-control">
            <label class="ddw-sr-only" for="ddw-theme-select">${escapeHtml(messages.themeLabel)}</label>
            <select class="ddw-theme-select" id="ddw-theme-select" aria-label="${escapeHtml(messages.themeLabel)}" data-ddw-theme-select>
              <option value="light">${escapeHtml(messages.themeLight)}</option>
              <option value="dark">${escapeHtml(messages.themeDark)}</option>
              <option value="system" selected>${escapeHtml(messages.themeSystem)}</option>
            </select>
          </div>
          ${renderLanguageLinks(locale, messages)}
        </div>
      </header>
      <main class="ddw-main" id="ddw-main">
        <div class="ddw-notice ddw-notice--compact" role="note">
          <span class="ddw-notice__mark" aria-hidden="true">i</span>
          <p class="ddw-notice__text">${escapeHtml(messages.medicalNotice)}</p>
        </div>
        <noscript><p class="ddw-noscript">${escapeHtml(messages.noscriptNotice)}</p></noscript>
        <section class="ddw-welcome" aria-labelledby="ddw-welcome-title">
          <div class="ddw-welcome__hero">
            <img class="ddw-welcome__assistant" src="/ui/brand/assistant-64.png" alt="" width="64" height="64">
            <p class="ddw-welcome__product">${escapeHtml(productName)}</p>
            <h1 class="ddw-welcome__title" id="ddw-welcome-title">${escapeHtml(messages.welcomeTitle)}</h1>
            <p class="ddw-welcome__description">${escapeHtml(messages.welcomeDescription)}</p>
          </div>
          <form class="ddw-composer ddw-composer--welcome" role="search" novalidate>
            <label class="ddw-sr-only" for="ddw-welcome-input">${escapeHtml(messages.composerLabel)}</label>
            <div class="ddw-composer__box">
              <textarea class="ddw-composer__input" id="ddw-welcome-input" name="query" rows="2" maxlength="250" placeholder="${escapeHtml(messages.composerPlaceholder)}" aria-label="${escapeHtml(messages.composerLabel)}" aria-describedby="ddw-welcome-hint"></textarea>
              <button class="ddw-send" type="submit" aria-label="${escapeHtml(messages.sendLabel)}">${sendIconSvg()}</button>
            </div>
            <p class="ddw-composer__hint" id="ddw-welcome-hint">${escapeHtml(messages.queryHint)}</p>
            <p class="ddw-error" role="alert" hidden></p>
          </form>
          <p class="ddw-source-statement">${escapeHtml(messages.sourceStatement)}</p>
          <div class="ddw-topics" role="group" aria-label="${escapeHtml(messages.topicsLabel || messages.welcomeTitle)}">
            ${topicCards}
          </div>
        </section>
        <footer class="ddw-footer">
          <p class="ddw-footer__disclaimer">${escapeHtml(messages.footerDisclaimer)}</p>
          <p class="ddw-footer__note">${escapeHtml(messages.footerDataNote)}</p>
        </footer>
      </main>
    </div>
  </div>
</body>
</html>
`;
}

export function renderSitemapXml() {
  const alternates = SUPPORTED_LOCALES.map((locale) => (
    `    <xhtml:link rel="alternate" hreflang="${HREFLANG_BY_LOCALE[locale]}" href="${localizedHreflangUrl(locale)}"/>`
  )).join('\n');
  const urls = SUPPORTED_LOCALES.map((locale) => `  <url>
    <loc>${canonicalUrl(locale)}</loc>
${alternates}
    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}/"/>
  </url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls}
</urlset>
`;
}

export function renderNotFoundHtml() {
  return `<!doctype html>
<html lang="en" dir="ltr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <title>Page not found — DMDWarrior AI</title>
  <link rel="icon" type="image/png" sizes="32x32" href="/ui/brand/favicon-32.png">
  <link rel="stylesheet" href="/ui/app.css">
</head>
<body class="ddw-standalone">
  <main class="ddw-not-found">
    <img class="ddw-not-found__logo" src="/ui/brand/dmdwarrior-logo-light.png" alt="DMDWarrior AI" width="300" height="100">
    <h1>Page not found</h1>
    <p>The page you requested does not exist on DMDWarrior AI.</p>
    <p><a href="/">Go to DMDWarrior AI</a></p>
  </main>
</body>
</html>
`;
}
