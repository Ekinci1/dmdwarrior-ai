import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, createMemoryRateLimiter } from '../../src/server/app.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';
import { headerNavItems, mainSiteFooterUrls } from '../../web/ui/ui-core.js';
import {
  HREFLANG_BY_LOCALE,
  LOCALE_ROUTES,
  ROBOTS_TXT,
  SITE_ORIGIN,
  canonicalUrl,
  escapeHtml,
  getLocaleMessages,
} from '../../src/server/seo.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function listen(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        base: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

const fakeEngine = {
  calls: [],
  async search(query, opts) {
    this.calls.push({ query, opts });
    return { status: 'ok', locale: opts.locale, mode: 'hybrid', results: [] };
  },
};

function makeApp() {
  return createApp({
    engine: fakeEngine,
    healthInfo: () => ({ ready: true, index_version: 'phase4-full-v1', documents: 9030, chunks: 40736, modelReady: true }),
    config: { mode: 'hybrid', publicDir: undefined },
    limiter: createMemoryRateLimiter({ max: 0 }),
  });
}

function extractJsonLd(html) {
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(match, 'JSON-LD block present');
  return { raw: match[1], data: JSON.parse(match[1]) };
}

test('GET / is an indexable SSR landing page with metadata, hreflang, JSON-LD and welcome content', async () => {
  const srv = await listen(makeApp());
  try {
    const res = await fetch(`${srv.base}/`);
    const html = await res.text();
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
    assert.equal(res.headers.get('x-robots-tag'), 'index, follow');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');

    const messages = await getLocaleMessages('en');
    assert.match(html, /<html lang="en" dir="ltr" data-locale="en" data-theme="system">/);
    assert.match(html, /<title>Duchenne Muscular Dystrophy AI Assistant \| DMDWarrior<\/title>/);
    assert.match(html, /<meta name="description" content="Free AI assistant for Duchenne/);
    assert.match(html, /<meta name="robots" content="index, follow, max-image-preview:large">/);
    assert.match(html, /<link rel="canonical" href="https:\/\/ai\.dmdwarrior\.com\/">/);
    assert.match(html, /<meta property="og:locale" content="en_US">/);
    assert.match(html, /<meta property="og:url" content="https:\/\/ai\.dmdwarrior\.com\/">/);
    assert.match(html, /<meta name="twitter:card" content="summary">/);
    assert.match(html, /<meta name="twitter:title"/);
    assert.match(html, /<meta name="twitter:description"/);
    assert.doesNotMatch(html, /noindex/);

    const alternates = [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)];
    assert.equal(alternates.length, 11);
    const hreflangMap = Object.fromEntries([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map((m) => [m[1], m[2]]));
    for (const locale of SUPPORTED_LOCALES) {
      assert.equal(hreflangMap[HREFLANG_BY_LOCALE[locale]], `${SITE_ORIGIN}${LOCALE_ROUTES[locale]}`, locale);
    }
    assert.equal(hreflangMap['x-default'], `${SITE_ORIGIN}/`);

    assert.equal((html.match(/<h1\b/g) || []).length, 1, 'single H1');
    assert.ok(html.includes(`<h1 class="ddw-header__title">${escapeHtml(messages.headerHeadline)}</h1>`));
    assert.ok(html.includes(`<h2 class="ddw-welcome__title" id="ddw-welcome-title">${escapeHtml(messages.welcomeTitle)}</h2>`));
    assert.ok(html.includes(escapeHtml(messages.welcomeDescription)));
    assert.ok(html.includes(escapeHtml(messages.composerPlaceholder)));
    assert.ok(html.includes(escapeHtml(messages.sourceStatement)));
    assert.ok(html.includes(escapeHtml(messages.medicalNotice)));
    assert.equal((html.match(/data-topic-key=/g) || []).length, 4, 'four SSR topic cards');
    for (const key of ['clinicalTrials', 'treatments', 'understand', 'dailyCare']) {
      assert.ok(html.includes(`data-topic-key="${key}"`), key);
      assert.ok(html.includes(escapeHtml(messages.topics[key].title)), key);
      assert.ok(html.includes(escapeHtml(messages.topics[key].description)), key);
    }
    const header = html.slice(html.indexOf('<header class="ddw-header">'), html.indexOf('</header>') + '</header>'.length);
    const headerOrder = [
      '<a class="ddw-brand"',
      '<h1 class="ddw-header__title">AI-Powered Duchenne Information Assistant</h1>',
      '<p class="ddw-header__description">',
      '<nav class="ddw-lang"',
      '<nav class="ddw-nav"',
    ];
    let headerCursor = -1;
    for (const part of headerOrder) {
      const index = header.indexOf(part);
      assert.ok(index > headerCursor, `header order: ${part}`);
      headerCursor = index;
    }
    assert.equal((html.match(/class="ddw-lang"/g) || []).length, 1);
    const languageInner = header.match(/<nav class="ddw-lang"[^>]*>([\s\S]*?)<\/nav>/)?.[1] || '';
    const languageLinks = [...languageInner.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => ({ href: m[1], text: m[2] }));
    assert.deepEqual(languageLinks.map((l) => l.text), ['EN', 'TR', 'ZH', 'HI', 'ES', 'FR', 'DE', 'PT', 'RU', 'AR']);
    assert.deepEqual(languageLinks.map((l) => l.href), Object.values(LOCALE_ROUTES));
    assert.match(languageInner, /href="\/"[^>]*aria-current="page">EN<\/a>/);
    const navInner = header.match(/<nav class="ddw-nav"[^>]*>([\s\S]*?)<\/nav>/)?.[1] || '';
    const navLinks = [...navInner.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)/g)].map((m) => ({ href: m[1], text: m[2] }));
    const expectedNav = headerNavItems('en', messages);
    assert.deepEqual(navLinks.map((l) => l.text), expectedNav.map((i) => i.label));
    assert.deepEqual(navLinks.map((l) => l.href), expectedNav.map((i) => i.href));
    assert.ok(navInner.includes('class="ddw-theme-switch"'));
    assert.ok(navInner.indexOf('WhatsApp Channel') < navInner.indexOf('class="ddw-theme-switch"'), 'theme switch is last in navigation');
    assert.match(html, /src="\/ui\/brand\/dmdwarrior-logo-light\.png"/);
    assert.match(html, /src="\/ui\/brand\/dmdwarrior-logo-dark\.png"/);
    assert.match(html, /href="\/ui\/brand\/favicon-32\.png"/);
    assert.match(html, /href="\/ui\/app\.css"/);
    assert.match(html, /src="\/ui\/page\.js"/);
    assert.doesNotMatch(html, /<style\b/i);
    assert.doesNotMatch(html, /\son\w+\s*=/i);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)(?![^>]*application\/ld\+json)[^>]*>/i, 'only external module + JSON-LD');

    const { raw, data } = extractJsonLd(html);
    assert.equal(data['@type'], undefined);
    assert.equal(data['@context'], 'https://schema.org');
    const graph = data['@graph'];
    assert.ok(Array.isArray(graph) && graph.length === 2);
    const webapp = graph.find((n) => n['@type'] === 'WebApplication');
    const org = graph.find((n) => n['@type'] === 'Organization');
    assert.equal(webapp.name, 'DMDWarrior AI');
    assert.equal(webapp.url, canonicalUrl('en'));
    assert.equal(webapp.inLanguage, 'en');
    assert.deepEqual(webapp.availableLanguage, SUPPORTED_LOCALES.map((l) => HREFLANG_BY_LOCALE[l]));
    assert.equal(webapp.isAccessibleForFree, true);
    assert.equal(org.name, 'DMDWarrior');
    assert.equal(org.url, 'https://dmdwarrior.com');
    assert.doesNotMatch(raw, /aggregateRating|review|offers|FAQPage/i, 'no fake ratings/reviews/offers/FAQ');

    const csp = res.headers.get('content-security-policy');
    const hash = createHash('sha256').update(raw, 'utf8').digest('base64');
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|\*/);
    assert.ok(csp.includes(`'sha256-${hash}'`), 'JSON-LD hash is allowed by strict CSP');
  } finally {
    await srv.close();
  }
});

test('all 10 canonical locale URLs return unique indexable localized SSR pages', async () => {
  const srv = await listen(makeApp());
  try {
    const titles = new Set();
    const descriptions = new Set();
    for (const locale of SUPPORTED_LOCALES) {
      const route = LOCALE_ROUTES[locale];
      const messages = await getLocaleMessages(locale);
      const res = await fetch(`${srv.base}${route}`);
      const html = await res.text();
      assert.equal(res.status, 200, locale);
      assert.equal(res.headers.get('x-robots-tag'), 'index, follow', locale);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=300', locale);
      assert.match(res.headers.get('content-type'), /text\/html/, locale);
      assert.match(html, new RegExp(`<html lang="${messages.htmlLang}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"`), locale);
      assert.ok(html.includes(`<title>${escapeHtml(messages.seoTitle)}</title>`), `${locale} title`);
      assert.ok(html.includes(`<meta name="description" content="${escapeHtml(messages.seoDescription)}">`), `${locale} description`);
      assert.ok(html.includes(`<link rel="canonical" href="${canonicalUrl(locale)}">`), `${locale} canonical`);
      assert.ok(html.includes(`<meta property="og:url" content="${canonicalUrl(locale)}">`), `${locale} og:url`);
      assert.ok(html.includes(`<meta property="og:locale" content="${messages.ogLocale}">`), `${locale} og:locale`);
      assert.equal((html.match(/<h1\b/g) || []).length, 1, `${locale} single H1`);
      assert.ok(html.includes(`<h1 class="ddw-header__title">${escapeHtml(messages.headerHeadline)}</h1>`), `${locale} H1 text`);
      assert.ok(html.includes(`<h2 class="ddw-welcome__title" id="ddw-welcome-title">${escapeHtml(messages.welcomeTitle)}</h2>`), `${locale} welcome heading`);
      assert.ok(html.includes(escapeHtml(messages.welcomeDescription)), `${locale} description`);
      assert.ok(html.includes(escapeHtml(messages.sourceStatement)), `${locale} source statement`);
      assert.ok(html.includes(escapeHtml(messages.medicalNotice)), `${locale} medical notice`);
      assert.equal((html.match(/data-topic-key=/g) || []).length, 4, `${locale} topics`);
      assert.match(html, /<nav class="ddw-lang"/, `${locale} language nav`);
      assert.equal((html.match(/aria-current="page"/g) || []).length, 1, `${locale} active language`);
      const currentLink = html.match(/<a href="([^"]+)"[^>]*aria-current="page"/);
      assert.ok(currentLink && currentLink[1] === route, `${locale} active language link`);
      const navLinks = headerNavItems(locale, messages);
      for (const item of navLinks) {
        assert.ok(html.includes(escapeHtml(item.label)), `${locale} nav label ${item.key}`);
        assert.ok(html.includes(`href="${escapeHtml(item.href)}"`), `${locale} nav href ${item.key}`);
      }
      assert.ok(html.includes(`<nav class="ddw-nav" aria-label="${escapeHtml(messages.nav.ariaLabel)}"`), `${locale} nav aria label`);
      assert.doesNotMatch(html, /noindex/i, `${locale} should not be noindex`);
      const { data } = extractJsonLd(html);
      const webapp = data['@graph'].find((n) => n['@type'] === 'WebApplication');
      assert.equal(webapp.url, canonicalUrl(locale), `${locale} schema url`);
      assert.equal(webapp.description, messages.seoDescription, `${locale} schema desc`);
      titles.add(messages.seoTitle);
      descriptions.add(messages.seoDescription);
    }
    assert.equal(titles.size, 10, '10 unique SEO titles');
    assert.equal(descriptions.size, 10, '10 unique meta descriptions');
  } finally {
    await srv.close();
  }
});

test('SSR footer matches the standardized reference structure with localized links in all 10 locales', async () => {
  const srv = await listen(makeApp());
  try {
    for (const locale of SUPPORTED_LOCALES) {
      const messages = await getLocaleMessages(locale);
      const urls = mainSiteFooterUrls(locale);
      const html = await (await fetch(`${srv.base}${LOCALE_ROUTES[locale]}`)).text();
      const mainClose = html.indexOf('</main>');
      const footerStart = html.indexOf('<footer class="ddw-footer">');
      assert.ok(mainClose > 0 && footerStart > mainClose, `${locale} footer is outside main`);
      const footerEnd = html.indexOf('</footer>', footerStart);
      assert.ok(footerEnd > footerStart, `${locale} footer closes`);
      const footer = html.slice(footerStart, footerEnd + '</footer>'.length);

      const order = ['ddw-footer__disclaimer', 'ddw-footer__links', 'ddw-footer__copyright', 'ddw-footer__initiative'];
      let cursor = -1;
      for (const cls of order) {
        const index = footer.indexOf(cls);
        assert.ok(index > cursor, `${locale} footer order: ${cls}`);
        cursor = index;
      }
      assert.ok(footer.includes('<div class="ddw-footer__card">'), `${locale} footer card`);
      assert.ok(footer.includes(`<p class="ddw-footer__disclaimer">${escapeHtml(messages.footerDisclaimer)}</p>`), `${locale} footer disclaimer`);

      const nav = footer.match(/<nav class="ddw-footer__links" aria-label="([^"]+)">([\s\S]*?)<\/nav>/);
      assert.ok(nav, `${locale} footer links nav`);
      assert.equal(nav[1], escapeHtml(messages.footerLinksLabel), `${locale} footer links aria label`);
      const about = `<a href="${escapeHtml(urls.aboutUs)}" class="ddw-footer__link">${escapeHtml(messages.footerAbout)}</a>`;
      const dot = '<span class="ddw-footer__dot" aria-hidden="true">·</span>';
      const contact = `<a href="${escapeHtml(urls.contact)}" class="ddw-footer__link">${escapeHtml(messages.footerContact)}</a>`;
      assert.equal(nav[2], `${about}${dot}${contact}`, `${locale} about and contact links share one row with the separator`);

      assert.ok(footer.includes(`<p class="ddw-footer__copyright">${escapeHtml(messages.footerCopyright)}</p>`), `${locale} footer copyright`);
      const initiative = `<p class="ddw-footer__initiative"><span>${escapeHtml(messages.footerInitiativeBefore)}</span><a href="${escapeHtml(urls.home)}" class="ddw-footer__link">${escapeHtml(messages.footerSiteName)}</a><span>${escapeHtml(messages.footerInitiativeAfter)}</span></p>`;
      assert.ok(footer.includes(initiative), `${locale} bold initiative line with localized homepage link`);
      assert.equal((footer.match(/<a /g) || []).length, 3, `${locale} footer has exactly three links`);
      assert.ok(html.includes('<div class="ddw-notice ddw-notice--compact" role="note">'), `${locale} medical notice container`);
    }
  } finally {
    await srv.close();
  }
});

test('locale redirects are 301 to canonical URLs; invalid language paths are real 404 HTML', async () => {
  const srv = await listen(makeApp());
  try {
    const redirectCases = [
      ['/en', '/'],
      ['/en/', '/'],
      ['/tr/', '/tr'],
      ['/zh/', '/zh'],
      ['/pt/', '/pt'],
      ['/ar/', '/ar'],
      ['/?locale=tr', '/tr'],
      ['/?locale=zh-CN', '/zh'],
      ['/?locale=zh_Hans', '/zh'],
      ['/?locale=pt-BR', '/pt'],
      ['/?locale=pt_BR', '/pt'],
      ['/?locale=xx', '/'],
      ['/tr?locale=zh', '/tr'],
      ['/en?locale=tr', '/'],
    ];
    for (const [from, to] of redirectCases) {
      const res = await fetch(`${srv.base}${from}`, { redirect: 'manual' });
      assert.equal(res.status, 301, from);
      assert.equal(res.headers.get('location'), to, from);
    }
    const followed = await fetch(`${srv.base}/en`);
    assert.equal(followed.status, 200);
    assert.match(followed.headers.get('content-type'), /text\/html/);

    for (const invalid of ['/jp', '/zh-cn', '/pt-br', '/foo', '/tr/extra', '/en/extra']) {
      const res = await fetch(`${srv.base}${invalid}`);
      const html = await res.text();
      assert.equal(res.status, 404, invalid);
      assert.match(res.headers.get('content-type'), /text\/html/, invalid);
      assert.match(res.headers.get('x-robots-tag'), /noindex/, invalid);
      assert.equal(res.headers.get('cache-control'), 'no-store', invalid);
      assert.match(html, /<meta name="robots" content="noindex, nofollow, noarchive">/, invalid);
      assert.match(html, /<h1>Page not found<\/h1>/, invalid);
      assert.equal(res.headers.get('location'), null, invalid);
    }

    const preview = await fetch(`${srv.base}/preview/wordpress?locale=tr`, { redirect: 'manual' });
    assert.equal(preview.status, 200, 'WordPress preview query locale is untouched');
    assert.match(preview.headers.get('x-robots-tag'), /noindex/);

    const acceptLangRoot = await fetch(`${srv.base}/`, { headers: { 'Accept-Language': 'tr-TR,tr;q=0.9' } });
    assert.equal(acceptLangRoot.status, 200);
    assert.match(await acceptLangRoot.text(), /<html lang="en" dir="ltr" data-locale="en"/, 'no browser-language redirect; / stays English');
    const acceptLangTr = await fetch(`${srv.base}/tr`, { headers: { 'Accept-Language': 'en-US,en;q=0.9' } });
    assert.equal(acceptLangTr.status, 200);
    assert.match(await acceptLangTr.text(), /<html lang="tr" dir="ltr" data-locale="tr"/, 'URL path language overrides browser language');

    const apiMissing = await fetch(`${srv.base}/api/not-a-route`);
    assert.equal(apiMissing.status, 404);
    assert.match(apiMissing.headers.get('content-type'), /application\/json/);
    assert.equal((await apiMissing.json()).error, 'not_found');
  } finally {
    await srv.close();
  }
});

test('sitemap.xml contains exactly the 10 canonical landing URLs with consistent hreflang and no forbidden URLs', async () => {
  const srv = await listen(makeApp());
  try {
    const res = await fetch(`${srv.base}/sitemap.xml`);
    const xml = await res.text();
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /application\/xml/);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=3600');
    assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    const blocks = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
    assert.equal(blocks.length, 10);
    const locs = blocks.map((block) => block.match(/<loc>([^<]+)<\/loc>/)?.[1]);
    assert.deepEqual(new Set(locs), new Set(SUPPORTED_LOCALES.map((locale) => canonicalUrl(locale))));
    assert.doesNotMatch(xml, /<lastmod>/i, 'no invented lastmod date');
    for (const forbidden of ['/api', '/preview', '/health', '/zh-cn', '/pt-br']) {
      assert.equal(xml.includes(forbidden), false, `sitemap excludes ${forbidden}`);
    }
    assert.equal(locs.some((loc) => loc.includes('?')), false, 'canonical locs have no query string');
    assert.equal(locs.every((loc) => loc.startsWith('https://ai.dmdwarrior.com/')), true, 'sitemap locs are absolute HTTPS');
    for (const block of blocks) {
      const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1];
      const alternates = Object.fromEntries([...block.matchAll(/<xhtml:link rel="alternate" hreflang="([^"]+)" href="([^"]+)"\/>/g)].map((m) => [m[1], m[2]]));
      for (const locale of SUPPORTED_LOCALES) {
        assert.equal(alternates[HREFLANG_BY_LOCALE[locale]], canonicalUrl(locale), `${loc} ${locale}`);
      }
      assert.equal(alternates['x-default'], `${SITE_ORIGIN}/`);
      assert.equal(Object.keys(alternates).length, 11);
      const pageRes = await fetch(`${srv.base}${new URL(loc).pathname}`);
      assert.equal(pageRes.status, 200, `${loc} returns 200`);
      await pageRes.text();
    }
  } finally {
    await srv.close();
  }
});

test('robots.txt allows crawling so Google can read noindex headers on public non-landing URLs', async () => {
  const srv = await listen(makeApp());
  try {
    const robots = await fetch(`${srv.base}/robots.txt`);
    assert.equal(robots.status, 200);
    assert.match(robots.headers.get('content-type'), /text\/plain/);
    assert.match(robots.headers.get('x-robots-tag'), /noindex/);
    const text = await robots.text();
    assert.equal(text, ROBOTS_TXT);
    assert.match(text, /^User-agent: \*$/m);
    assert.match(text, /^Allow: \/$/m);
    assert.match(text, /^Sitemap: https:\/\/ai\.dmdwarrior\.com\/sitemap\.xml$/m);
    assert.doesNotMatch(text, /^Disallow:/m, 'no public noindex URL is blocked from crawling');

    // Google Search Central: do not block a noindex URL in robots.txt, otherwise
    // the crawler cannot see the noindex header. Verify crawler-visible headers
    // on the public non-landing routes (with a Googlebot user agent).
    const noindexRoutes = [
      ['/preview/wordpress', 200],
      ['/health', 200],
      ['/api/search', 405],
      ['/ui/app.css', 200],
      ['/embed/loader.js', 200],
      ['/robots.txt', 200],
      ['/sitemap.xml', 200],
      ['/jp', 404],
    ];
    for (const [route, expected] of noindexRoutes) {
      const res = await fetch(`${srv.base}${route}`, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' } });
      assert.equal(res.status, expected, route);
      assert.match(res.headers.get('x-robots-tag') || '', /noindex/, `${route} X-Robots-Tag visible to crawler`);
      await res.arrayBuffer();
    }
  } finally {
    await srv.close();
  }
});

test('non-landing routes remain noindex; preview keeps canonical/hreflang tags; static assets and locales are served', async () => {
  const srv = await listen(makeApp());
  try {
    const preview = await fetch(`${srv.base}/preview/wordpress`);
    assert.equal(preview.status, 200);
    assert.equal(preview.headers.get('cache-control'), 'no-store');
    assert.match(preview.headers.get('x-robots-tag'), /noindex/);
    const previewHtml = await preview.text();
    assert.match(previewHtml, /<meta name="robots" content="noindex, nofollow, noarchive">/);
    assert.match(previewHtml, /data-preview-tag="canonical"/);
    assert.match(previewHtml, /data-preview-tag="hreflang"/);
    assert.match(previewHtml, /data-dmdwarrior-ai/);
    assert.match(previewHtml, /src="\/embed\/loader\.js"/);
    assert.match(previewHtml, /Staging preview/);

    for (const locale of SUPPORTED_LOCALES) {
      const res = await fetch(`${srv.base}/ui/locales/${locale}.json`);
      assert.equal(res.status, 200, locale);
      assert.match(res.headers.get('content-type'), /application\/json/);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=600');
      assert.match(res.headers.get('x-robots-tag'), /noindex/);
      const data = await res.json();
      assert.equal(typeof data.productName, 'string');
      assert.equal(data.productName.trim().length > 0, true);
      assert.ok(data.topics && Object.keys(data.topics).length === 4);
      if (locale === 'ar') assert.equal(data.dir, 'rtl');
    }
    const assets = [
      ['/ui/app.css', /text\/css/],
      ['/ui/ui-core.js', /javascript/],
      ['/ui/conversation-core.js', /javascript/],
      ['/ui/avatar-core.js', /javascript/],
      ['/ui/ui-app.js', /javascript/],
      ['/ui/page.js', /javascript/],
      ['/ui/brand/favicon-32.png', /image\/png/],
      ['/ui/brand/assistant-64.png', /image\/png/],
      ['/ui/brand/mini-warrior-ai-512.png', /image\/png/],
      ['/ui/brand/mini-warrior-ai-eyes-sprite.png', /image\/png/],
      ['/ui/brand/mini-warrior-ai-eyebrows-sprite.png', /image\/png/],
      ['/ui/brand/mini-warrior-ai-mouth-sprite.png', /image\/png/],
      ['/ui/brand/dmdwarrior-logo-light.png', /image\/png/],
      ['/ui/brand/dmdwarrior-logo-dark.png', /image\/png/],
      ['/embed/loader.js', /javascript/],
      ['/embed/widget.js', /javascript/],
    ];
    for (const [asset, type] of assets) {
      const res = await fetch(`${srv.base}${asset}`);
      assert.equal(res.status, 200, asset);
      assert.match(res.headers.get('content-type'), type, asset);
      assert.match(res.headers.get('x-robots-tag'), /noindex/, asset);
      if (asset.endsWith('.css') || asset.endsWith('.js')) {
        assert.equal(res.headers.get('cache-control'), 'public, max-age=3600', asset);
      }
      await res.arrayBuffer();
    }
    const css = await readFile(path.join(ROOT, 'web', 'ui', 'app.css'), 'utf8');
    assert.match(css, /#c10000/i);
    assert.doesNotMatch(css, /fonts\.googleapis|cdn\./i);
  } finally {
    await srv.close();
  }
});

test('static route misses stay JSON 404 without leaking repository files', async () => {
  const srv = await listen(makeApp());
  try {
    for (const url of ['/ui/missing.js', '/embed/missing.js', '/ui/..%2f..%2fpackage.json', '/embed/..%2f..%2fpackage.json']) {
      const res = await fetch(`${srv.base}${url}`);
      assert.equal(res.status, 404, url);
      const text = await res.text();
      assert.doesNotMatch(text, /dmdwarrior-ai@|"dependencies"/, url);
      assert.equal(JSON.parse(text).error, 'not_found', url);
    }
  } finally {
    await srv.close();
  }
});

test('existing API and health routes keep working with the SSR UI enabled', async () => {
  const srv = await listen(makeApp());
  try {
    const health = await fetch(`${srv.base}/health`);
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.status, 'ok');
    assert.equal(healthBody.index_version, 'phase4-full-v1');
    assert.match(health.headers.get('x-robots-tag'), /noindex/);

    const search = await fetch(`${srv.base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'exon 44', locale: 'en', limit: 3 }),
    });
    assert.equal(search.status, 200);
    assert.equal(search.headers.get('cache-control'), 'no-store');
    assert.match(search.headers.get('x-robots-tag'), /noindex/);
    assert.equal(fakeEngine.calls.at(-1).query, 'exon 44');
    await search.text();
  } finally {
    await srv.close();
  }
});
