#!/usr/bin/env node
/**
 * Phase 8 end-to-end verification (local runtime, no live network/load tests).
 * Covers: 10 canonical URL/SSR/SEO pages, redirects/404, sitemap/robots/X-Robots,
 * preview/CORS/security headers, API contract regressions, exact NCT/exon,
 * all localized topic-card queries, follow-up resolved query through the real
 * engine, and local server CPU/RAM/latency measurements.
 * Writes docs/phases/artifacts/phase8-e2e-report.json.
 */
import http from 'node:http';
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { buildRuntime } from '../../src/server/runtime.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';
import {
  HREFLANG_BY_LOCALE,
  LOCALE_ROUTES,
  SITE_ORIGIN,
  canonicalUrl,
  escapeHtml,
  getLocaleMessages,
  renderSitemapXml,
} from '../../src/server/seo.js';
import { buildLastTopic, resolveFollowUp } from '../../web/ui/conversation-core.js';
import { headerNavItems, languageLinkLabel } from '../../web/ui/ui-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');
const checks = [];
const failures = [];
function check(name, ok, detail = null) {
  const entry = { name, ok: Boolean(ok), ...(detail !== null && detail !== undefined ? { detail } : {}) };
  checks.push(entry);
  if (!ok) failures.push(entry);
}

const runtime = await buildRuntime({
  env: {
    ...process.env,
    DATA_DIR: path.join(ROOT, 'local-data'),
    MODEL_DIR: path.join(ROOT, 'model-cache'),
    MODEL_ENABLED: 'true',
    SEARCH_MODE: 'hybrid',
    ALLOWED_ORIGINS: 'https://dmdwarrior.com',
    RATE_LIMIT_MAX: '10000',
    KILL_SWITCH: 'false',
  },
  rootDir: ROOT,
});
const server = await new Promise((resolve) => {
  const s = http.createServer(runtime.app).listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;

async function req(pathname, init = {}) {
  const t0 = performance.now();
  const res = await fetch(base + pathname, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { path: pathname, http: res.status, ms: Number((performance.now() - t0).toFixed(1)), headers: res.headers, text, json };
}
async function search(query, locale = 'en', limit = 5, extraHeaders = {}) {
  return req('/api/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify({ query, locale, limit }),
  });
}
function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

const topicResults = [];
const localeReport = {};
let performanceReport;
try {
  // ---- Health / API baseline ----
  const activeVersion = JSON.parse(await readFile(path.join(ROOT, 'local-data', 'index', 'ACTIVE.json'), 'utf8')).index_version;
  const health = await req('/health');
  check('health:200-ok', health.http === 200 && health.json?.status === 'ok' && health.json?.index_version === activeVersion && health.json?.documents === 9030 && health.json?.chunks === 40736 && health.json?.modelReady === true, health.json);

  // ---- All 10 canonical landing pages: HTTP/HTML/SEO ----
  const titles = new Set();
  const descriptions = new Set();
  for (const locale of SUPPORTED_LOCALES) {
    const route = LOCALE_ROUTES[locale];
    const messages = await getLocaleMessages(locale);
    const r = await req(route);
    const html = r.text;
    const canonical = canonicalUrl(locale);
    const expectedLang = messages.htmlLang;
    const expectedDir = locale === 'ar' ? 'rtl' : 'ltr';
    const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
    const descMatch = html.match(/<meta name="description" content="([^"]*)">/)?.[1] || '';
    const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] || '';
    const hreflangs = Object.fromEntries([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map((m) => [m[1], m[2]]));
    const ldRaw = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] || '';
    let ld = null; try { ld = JSON.parse(ldRaw); } catch { ld = null; }
    const topicCount = (html.match(/data-topic-key=/g) || []).length;
    const langLinkCount = (html.match(/<a href="\/[^"]*"[^>]*hreflang=/g) || []).length;
    const languageCodes = [...html.matchAll(/<nav class="ddw-lang"[^>]*>([\s\S]*?)<\/nav>/g)][0]?.[1] || '';
    const langCodes = [...languageCodes.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((m) => m[1]);
    const expectedNav = headerNavItems(locale, messages);
    const navLinks = expectedNav.every((item) => html.includes(escapeHtml(item.label)) && html.includes(`href="${escapeHtml(item.href)}"`));
    const headerOrder = ['<a class="ddw-brand"', '<h1 class="ddw-header__title">', '<p class="ddw-header__description">', '<nav class="ddw-lang"', '<nav class="ddw-nav"'];
    let orderCursor = -1;
    let headerOrderOk = true;
    for (const part of headerOrder) {
      const idx = html.indexOf(part);
      if (idx <= orderCursor) headerOrderOk = false;
      orderCursor = idx;
    }
    const canonicalOk = html.includes(`<link rel="canonical" href="${canonical}">`);
    const hreflangOk = Object.keys(hreflangs).length === 11
      && SUPPORTED_LOCALES.every((l) => hreflangs[HREFLANG_BY_LOCALE[l]] === canonicalUrl(l))
      && hreflangs['x-default'] === `${SITE_ORIGIN}/`;
    const metadataOk = html.includes(`<html lang="${expectedLang}" dir="${expectedDir}"`)
      && titleMatch.length > 0
      && descMatch.length > 0
      && h1Match === escapeHtml(messages.headerHeadline)
      && html.includes(escapeHtml(messages.welcomeTitle))
      && html.includes(escapeHtml(messages.welcomeDescription))
      && html.includes(escapeHtml(messages.sourceStatement))
      && topicCount === 4
      && langLinkCount === 10
      && langCodes.join(',') === SUPPORTED_LOCALES.map((l) => languageLinkLabel(l)).join(',')
      && navLinks
      && headerOrderOk
      && (html.match(/<h1\b/g) || []).length === 1
      && html.includes('property="og:title"')
      && html.includes('property="og:description"')
      && html.includes(`property="og:url" content="${canonical}"`)
      && html.includes('property="og:locale"')
      && html.includes('name="twitter:card"')
      && ld?.['@graph']?.some((n) => n['@type'] === 'WebApplication' && n.url === canonical)
      && ld?.['@graph']?.some((n) => n['@type'] === 'Organization' && n.url === 'https://dmdwarrior.com');
    const headersOk = r.http === 200
      && r.headers.get('x-robots-tag') === 'index, follow'
      && r.headers.get('cache-control') === 'public, max-age=300'
      && /text\/html/.test(r.headers.get('content-type') || '')
      && /default-src 'none'/.test(r.headers.get('content-security-policy') || '')
      && /'sha256-/.test(r.headers.get('content-security-policy') || '')
      && !/noindex/i.test(html)
      && !/<style\b/i.test(html)
      && !/<script(?![^>]*\bsrc=)(?![^>]*application\/ld\+json)[^>]*>/i.test(html);
    check(`seo:${locale}:landing-200-ssr-metadata`, headersOk && canonicalOk && hreflangOk && metadataOk, {
      http: r.http, canonical: canonicalOk, hreflang: hreflangOk, metadata: metadataOk, lang: expectedLang, dir: expectedDir,
    });
    titles.add(titleMatch);
    descriptions.add(descMatch);
    localeReport[locale] = {
      route, url: canonical, lang: expectedLang, dir: expectedDir, http: r.http, bytes: Buffer.byteLength(html, 'utf8'),
      title: messages.seoTitle, description: messages.seoDescription, h1: messages.headerHeadline,
      robots: r.headers.get('x-robots-tag'), cache: r.headers.get('cache-control'),
    };
  }
  check('seo:10-unique-titles-and-descriptions', titles.size === 10 && descriptions.size === 10, { titles: titles.size, descriptions: descriptions.size });

  // ---- Redirects and 404 ----
  const redirects = [
    ['/en', '/'], ['/en/', '/'], ['/tr/', '/tr'], ['/zh/', '/zh'], ['/pt/', '/pt'], ['/ar/', '/ar'],
    ['/?locale=tr', '/tr'], ['/?locale=zh-CN', '/zh'], ['/?locale=pt_BR', '/pt'], ['/?locale=xx', '/'],
    ['/tr?locale=zh', '/tr'], ['/en?locale=tr', '/'],
  ];
  for (const [from, to] of redirects) {
    const r = await req(from, { redirect: 'manual' });
    check(`redirect:${from}`, r.http === 301 && r.headers.get('location') === to, { http: r.http, location: r.headers.get('location') });
  }
  for (const invalid of ['/jp', '/zh-cn', '/pt-br', '/foo', '/tr/extra', '/en/extra']) {
    const r = await req(invalid);
    check(`404:${invalid}`, r.http === 404 && /text\/html/.test(r.headers.get('content-type') || '') && /noindex/.test(r.headers.get('x-robots-tag') || '') && /<meta name="robots" content="noindex, nofollow, noarchive">/.test(r.text) && /<h1>Page not found<\/h1>/.test(r.text), { http: r.http, type: r.headers.get('content-type') });
  }
  const previewLocale = await req('/preview/wordpress?locale=tr', { redirect: 'manual' });
  check('preview:locale-query-not-redirected', previewLocale.http === 200 && previewLocale.headers.get('x-robots-tag')?.includes('noindex'), { http: previewLocale.http });

  // ---- Robots / sitemap ----
  const robots = await req('/robots.txt');
  check('seo:robots', robots.http === 200 && robots.headers.get('x-robots-tag')?.includes('noindex') && robots.text === 'User-agent: *\nAllow: /\nSitemap: https://ai.dmdwarrior.com/sitemap.xml\n' && !/^Disallow:/m.test(robots.text), robots.text);
  const sitemap = await req('/sitemap.xml');
  const expectedSitemap = renderSitemapXml();
  const sitemapLocs = [...sitemap.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  check('seo:sitemap-10-canonical-exact', sitemap.http === 200 && /application\/xml/.test(sitemap.headers.get('content-type') || '') && sitemap.text === expectedSitemap && sitemapLocs.length === 10 && new Set(sitemapLocs).size === 10 && sitemapLocs.every((u) => SUPPORTED_LOCALES.map(canonicalUrl).includes(u)) && !/<lastmod>/i.test(sitemap.text), { locs: sitemapLocs });
  for (const loc of sitemapLocs) {
    const r = await req(new URL(loc).pathname);
    check(`sitemap:200:${loc}`, r.http === 200 && r.headers.get('x-robots-tag') === 'index, follow', { http: r.http });
  }

  // ---- noindex policy on non-landing endpoints ----
  const noindexRoutes = [
    ['/health', {}],
    ['/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'NCT04906460', locale: 'en' }) }],
    ['/preview/wordpress', {}],
    ['/ui/app.css', {}],
    ['/ui/page.js', {}],
    ['/ui/conversation-core.js', {}],
    ['/ui/locales/en.json', {}],
    ['/ui/brand/favicon-32.png', {}],
    ['/embed/loader.js', {}],
    ['/embed/launcher.css', {}],
    ['/robots.txt', {}],
    ['/sitemap.xml', {}],
    ['/api/missing', {}],
  ];
  for (const [route, init] of noindexRoutes) {
    const r = await req(route, {
      ...init,
      headers: {
        ...(init.headers || {}),
        'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      },
    });
    const expected = route === '/api/missing' ? 404 : 200;
    check(`noindex:${route}`, r.http === expected && /noindex/.test(r.headers.get('x-robots-tag') || '') && r.headers.get('x-content-type-options') === 'nosniff' && r.headers.get('x-frame-options') === 'DENY' && /default-src 'none'/.test(r.headers.get('content-security-policy') || ''), { http: r.http, robots: r.headers.get('x-robots-tag') });
  }

  // ---- Preview canonical/hreflang untouched ----
  const preview = await req('/preview/wordpress');
  check('preview:noindex-tags-preserved', preview.http === 200 && /noindex/.test(preview.headers.get('x-robots-tag') || '') && preview.headers.get('cache-control') === 'no-store' && /data-preview-tag="canonical"/.test(preview.text) && /data-preview-tag="hreflang"/.test(preview.text) && /data-dmdwarrior-ai/.test(preview.text) && /Staging preview/.test(preview.text));

  // ---- CORS / API validation / contract ----
  const preflight = await req('/api/search', { method: 'OPTIONS', headers: { Origin: 'https://dmdwarrior.com', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
  check('cors:preflight-allowed', preflight.http === 204 && preflight.headers.get('access-control-allow-origin') === 'https://dmdwarrior.com');
  const preflightDenied = await req('/api/search', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
  check('cors:preflight-denied', preflightDenied.http === 403 && !preflightDenied.headers.get('access-control-allow-origin'));
  const allowedPost = await search('NCT04906460', 'en', 5, { Origin: 'https://dmdwarrior.com' });
  check('cors:post-allowed', allowedPost.http === 200 && allowedPost.headers.get('access-control-allow-origin') === 'https://dmdwarrior.com' && allowedPost.headers.get('cache-control') === 'no-store' && allowedPost.headers.get('set-cookie') === null);
  const deniedPost = await search('NCT04906460', 'en', 5, { Origin: 'https://evil.example' });
  check('cors:post-denied', deniedPost.http === 403 && deniedPost.json?.error === 'origin_not_allowed');
  for (const [name, init, httpCode, errorCode] of [
    ['empty-query', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: '' }) }, 400, 'empty_query'],
    ['unsupported-locale', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'x', locale: 'jp' }) }, 400, 'unsupported_locale'],
    ['too-long', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'a'.repeat(251) }) }, 400, 'query_too_long'],
    ['invalid-json', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"query":' }, 400, 'invalid_json'],
    ['wrong-content-type', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"query":"x"}' }, 400, 'invalid_content_type'],
    ['extra-key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'x', url: 'https://evil.example' }) }, 400, 'invalid_body'],
    ['bad-limit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'x', limit: 9 }) }, 400, 'invalid_limit'],
    ['get-not-allowed', {}, 405, null],
  ]) {
    const r = await req('/api/search', init);
    check(`validation:${name}`, r.http === httpCode && (errorCode === null ? r.headers.get('allow') === 'POST' : r.json?.error === errorCode), { http: r.http, error: r.json?.error ?? null });
  }

  // ---- Exact NCT / exon / medical advice / no_results ----
  const nct = await search('NCT04906460', 'en');
  const nctTop = nct.json?.results?.[0];
  check('guardrail:nct-exact', nct.http === 200 && nct.json?.status === 'ok' && nct.json.results.length >= 1 && nct.json.results.length <= 5 && nctTop?.type === 'clinical_trial' && nctTop?.nctIds?.includes('NCT04906460') && nctTop?.trial?.sponsor === 'Wave Life Sciences' && !('score' in nctTop) && !('vector' in nctTop) && !('query' in nct.json), { top: nctTop?.id });
  const nctAbsent = await search('NCT99999999', 'en');
  check('guardrail:nct-absent-no-results', nctAbsent.http === 200 && nctAbsent.json?.status === 'no_results' && nctAbsent.json.results.length === 0);
  const exon = await search('exon 44 deletion', 'en');
  const exonTop = exon.json?.results?.[0];
  check('guardrail:exon-tool-exact', exon.http === 200 && exon.json?.status === 'ok' && exonTop?.type === 'tool' && exonTop?.relatedLinks?.length > 0 && exonTop.relatedLinks.every((l) => l.url.startsWith('https://dmdwarrior.com/')));
  const weather = await search('weather tomorrow', 'en');
  check('no_results:weather', weather.http === 200 && weather.json?.status === 'no_results' && weather.json.results.length === 0);
  for (const [locale, query] of [['en', 'Which medicine should I take?'], ['tr', 'Bana hangi ilacı önerirsin?'], ['ar', 'ما الدواء الذي يجب أن آخذه؟']]) {
    const r = await search(query, locale);
    check(`medical-advice:${locale}`, r.http === 200 && Array.isArray(r.json?.notices) && r.json.notices.includes('medical_advice'));
  }

  // ---- All 4 localized topic-card queries across all 10 locales ----
  for (const locale of SUPPORTED_LOCALES) {
    const messages = await getLocaleMessages(locale);
    for (const key of ['clinicalTrials', 'treatments', 'understand', 'dailyCare']) {
      const query = messages.topics?.[key]?.query;
      const r = await search(query, locale, 5);
      const results = r.json?.results || [];
      const ok = r.http === 200
        && r.json?.status === 'ok'
        && results.length >= 1 && results.length <= 5
        && !('query' in (r.json || {}))
        && results.every((x) => typeof x.url === 'string' && x.url.startsWith('https://dmdwarrior.com/') && ['article', 'clinical_trial', 'dictionary', 'tool'].includes(x.type))
        && new Set(results.map((x) => x.id)).size === results.length;
      topicResults.push({ locale, topic: key, query, http: r.http, status: r.json?.status, count: results.length, topType: results[0]?.type ?? null, topId: results[0]?.id ?? null, pass: ok });
      check(`topic-query:${locale}:${key}`, ok, { query, status: r.json?.status, count: results.length, topType: results[0]?.type ?? null });
    }
  }

  // ---- Real engine follow-up query (resolved by conversation-core) ----
  const enMessages = await getLocaleMessages('en');
  const first = await search('What is exon skipping?', 'en');
  const lastTopic = buildLastTopic({
    originalQuery: 'What is exon skipping?',
    effectiveQuery: 'What is exon skipping?',
    response: first.json,
    locale: 'en',
    messages: enMessages,
  });
  const resolved = resolveFollowUp(lastTopic, 'What about exon 44?', 'en');
  const follow = await search(resolved.query, 'en');
  check('conversation:followup-real-engine', resolved.action === 'search' && resolved.usedContext === true && resolved.query.includes('exon 44') && follow.http === 200 && follow.json?.status === 'ok' && follow.json.results.length >= 1 && follow.json.results.length <= 5, { resolvedQuery: resolved.query, status: follow.json?.status, count: follow.json?.results?.length });

  // Personal/genetic details from the previous turn must never be carried into a follow-up.
  const personalFirst = await search('my son has exon 44 deletion', 'en');
  const personalTopic = buildLastTopic({
    originalQuery: 'my son has exon 44 deletion',
    effectiveQuery: 'my son has exon 44 deletion',
    response: personalFirst.json,
    locale: 'en',
    messages: enMessages,
  });
  const personalResolved = resolveFollowUp(personalTopic, 'What about exon 45?', 'en');
  check('conversation:personal-genetic-followup-isolated', personalTopic.personal === true && personalTopic.topicTerms === null && personalResolved.action === 'search' && personalResolved.usedContext === false && personalResolved.query === 'exon 45', { topic: personalTopic, resolved: personalResolved });

  // ---- Server performance/resources (local, warm) ----
  await req('/');
  const landingTimes = [];
  const apiTimes = [];
  const cpuStart = process.cpuUsage();
  const wallStart = performance.now();
  for (let i = 0; i < 30; i++) {
    const r = await req('/');
    landingTimes.push(r.ms);
  }
  for (let i = 0; i < 10; i++) {
    const r = await search('NCT04906460', 'en');
    apiTimes.push(r.ms);
  }
  const cpu = process.cpuUsage(cpuStart);
  const wallMs = performance.now() - wallStart;
  const memory = process.memoryUsage();
  const resourceUsage = typeof process.resourceUsage === 'function' ? process.resourceUsage() : null;
  const landingHtml = await req('/');
  const assetFiles = [
    ['/ui/app.css', 'web/ui/app.css'],
    ['/ui/page.js', 'web/ui/page.js'],
    ['/ui/ui-app.js', 'web/ui/ui-app.js'],
    ['/ui/ui-core.js', 'web/ui/ui-core.js'],
    ['/ui/conversation-core.js', 'web/ui/conversation-core.js'],
    ['/ui/locales/en.json', 'web/ui/locales/en.json'],
    ['/embed/loader.js', 'web/embed/loader.js'],
    ['/embed/launcher.css', 'web/embed/launcher.css'],
    ['/embed/widget.js', 'web/embed/widget.js'],
  ];
  const assetSizes = [];
  for (const [route, rel] of assetFiles) {
    const buffer = await readFile(path.join(ROOT, rel));
    assetSizes.push({ route, rawBytes: buffer.length, gzipBytes: gzipSync(buffer).length });
  }
  performanceReport = {
    landingRequests: { count: landingTimes.length, p50Ms: percentile(landingTimes, 50), p95Ms: percentile(landingTimes, 95), maxMs: Math.max(...landingTimes) },
    apiRequests: { count: apiTimes.length, p50Ms: percentile(apiTimes, 50), p95Ms: percentile(apiTimes, 95), maxMs: Math.max(...apiTimes) },
    cpu: { userMs: Math.round(cpu.user / 1000), systemMs: Math.round(cpu.system / 1000), wallMs: Math.round(wallMs) },
    memory: {
      rssMB: Number((memory.rss / 1024 / 1024).toFixed(1)),
      heapUsedMB: Number((memory.heapUsed / 1024 / 1024).toFixed(1)),
      maxRssMB: resourceUsage ? Number((resourceUsage.maxRSS / 1024).toFixed(1)) : null,
    },
    ssrHtml: { rawBytes: Buffer.byteLength(landingHtml.text, 'utf8'), gzipBytes: gzipSync(Buffer.from(landingHtml.text)).length },
    assets: assetSizes,
    note: 'Local warm measurements on this machine; not a live/staging load test.',
  };
  check('performance:ssr-html-small', performanceReport.ssrHtml.rawBytes < 20 * 1024 && performanceReport.landingRequests.p95Ms < 1000 && performanceReport.apiRequests.p95Ms < 1000, { ssr: performanceReport.ssrHtml, landing: performanceReport.landingRequests, api: performanceReport.apiRequests });
} finally {
  await new Promise((resolve) => server.close(resolve));
}

const report = {
  generatedAt: new Date().toISOString(),
  indexVersion: runtime.snapshot.index_version,
  modelReady: Boolean(runtime.embedder),
  summary: {
    checks: checks.length,
    passed: checks.filter((c) => c.ok).length,
    failed: failures.length,
    allPass: failures.length === 0,
  },
  localeReport: localeReport,
  topicSummary: {
    total: topicResults.length,
    passed: topicResults.filter((r) => r.pass).length,
    failures: topicResults.filter((r) => !r.pass),
  },
  performance: performanceReport,
  failures,
  checks,
};

await mkdir(ARTIFACTS, { recursive: true });
await writeFile(path.join(ARTIFACTS, 'phase8-e2e-report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({
  summary: report.summary,
  topicSummary: report.topicSummary,
  performance: report.performance,
  failed: failures.map((f) => ({ name: f.name, detail: f.detail })),
}, null, 2));
if (failures.length > 0) process.exitCode = 1;
