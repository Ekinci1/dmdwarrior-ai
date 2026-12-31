#!/usr/bin/env node
/**
 * Phase 9 local end-to-end verification (no live network/load test).
 * Covers: localized H1 correction + preserved SEO metadata/routes, optional
 * sourceType API filtering + backward compatibility, excerpt sanitization,
 * localized filters/follow-up templates, deterministic follow-up suggestions,
 * and offline/zero-query-logging checks. Writes phase9-e2e-report.json.
 */
import http from 'node:http';
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildRuntime } from '../../src/server/runtime.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';
import { HREFLANG_BY_LOCALE, LOCALE_ROUTES, SITE_ORIGIN, canonicalUrl, escapeHtml, getLocaleMessages, renderSitemapXml, ROBOTS_TXT } from '../../src/server/seo.js';
import { buildFollowUpSuggestions } from '../../web/ui/conversation-core.js';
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
    DATA_DIR: path.join(ROOT, 'local-data'),
    MODEL_DIR: path.join(ROOT, 'model-cache'),
    MODEL_ENABLED: 'true',
    SEARCH_MODE: 'hybrid',
    RATE_LIMIT_MAX: '1000',
    INDEX_WATCH_ENABLED: 'false',
  },
  rootDir: ROOT,
});
const server = await new Promise((resolve) => {
  const s = http.createServer(runtime.app);
  s.listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
async function req(pathname, init = {}) {
  const t0 = performance.now();
  const res = await fetch(base + pathname, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { http: res.status, headers: res.headers, text, json, ms: Number((performance.now() - t0).toFixed(1)) };
}
async function search(body, extraHeaders = {}) {
  return req('/api/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body),
  });
}

try {
  // ---- Health / baseline ----
  const activeVersion = JSON.parse(await readFile(path.join(ROOT, 'local-data', 'index', 'ACTIVE.json'), 'utf8')).index_version;
  const health = await req('/health');
  check('health:ok-hybrid', health.http === 200 && health.json?.status === 'ok' && health.json?.modelReady === true && health.json?.mode === 'hybrid' && health.json?.documents === 9030, health.json);
  check('runtime:active-snapshot-version', health.json?.index_version === activeVersion, health.json?.index_version);

  // ---- H1 correction + preserved SEO ----
  const titles = new Set();
  const descriptions = new Set();
  for (const locale of SUPPORTED_LOCALES) {
    const route = LOCALE_ROUTES[locale];
    const messages = await getLocaleMessages(locale);
    const r = await req(route);
    const html = r.text;
    const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1]);
    const header = html.slice(html.indexOf('<header class="ddw-header">'), html.indexOf('</header>') + 9);
    const headerOrder = ['<a class="ddw-brand"', `<h1 class="ddw-header__title">${escapeHtml(messages.headerHeadline)}</h1>`, '<p class="ddw-header__description">', '<nav class="ddw-lang"', '<nav class="ddw-nav"'];
    let cursor = -1;
    let orderOk = true;
    for (const part of headerOrder) { const idx = header.indexOf(part); if (idx <= cursor) orderOk = false; cursor = idx; }
    const headerNav = headerNavItems(locale, messages);
    const navOk = headerNav.every((item) => html.includes(escapeHtml(item.label)) && html.includes(`href="${escapeHtml(item.href)}"`));
    const langInner = header.match(/<nav class="ddw-lang"[^>]*>([\s\S]*?)<\/nav>/)?.[1] || '';
    const langCodes = [...langInner.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((m) => m[1]);
    const hreflangs = [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)];
    const title = html.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
    const desc = html.match(/<meta name="description" content="([^"]*)">/)?.[1] || '';
    const ldRaw = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] || '';
    let ld = null; try { ld = JSON.parse(ldRaw); } catch { ld = null; }
    const ok = r.http === 200
      && h1s.length === 1
      && h1s[0] === escapeHtml(messages.headerHeadline)
      && escapeHtml(messages.productName) !== h1s[0]
      && header.includes(`aria-label="${escapeHtml(messages.productName)}"`)
      && orderOk
      && navOk
      && langCodes.join(',') === SUPPORTED_LOCALES.map((l) => languageLinkLabel(l)).join(',')
      && langInner.includes('aria-current="page"')
      && header.includes('class="ddw-theme-switch"')
      && title === escapeHtml(messages.seoTitle)
      && desc === escapeHtml(messages.seoDescription)
      && html.includes(`<link rel="canonical" href="${canonicalUrl(locale)}">`)
      && hreflangs.length === 11
      && hreflangs.every((m) => m[1] === 'x-default' ? m[2] === `${SITE_ORIGIN}/` : m[2] === canonicalUrl(SUPPORTED_LOCALES.find((l) => HREFLANG_BY_LOCALE[l] === m[1]) || 'en'))
      && ld?.['@graph']?.some((n) => n['@type'] === 'WebApplication' && n.url === canonicalUrl(locale))
      && r.headers.get('x-robots-tag') === 'index, follow'
      && !/noindex/i.test(html);
    check(`h1:${locale}:ssr-localized-single-and-seo-preserved`, ok, { h1: h1s[0], title, langCodes });
    titles.add(title);
    descriptions.add(desc);
  }
  check('h1:10-unique-titles-descriptions-unchanged', titles.size === 10 && descriptions.size === 10, { titles: titles.size, descriptions: descriptions.size });
  const sitemap = await req('/sitemap.xml');
  check('seo:sitemap-unchanged', sitemap.http === 200 && sitemap.text === renderSitemapXml(), { bytes: sitemap.text.length });
  const robots = await req('/robots.txt');
  check('seo:robots-unchanged', robots.http === 200 && robots.text === ROBOTS_TXT, { bytes: robots.text.length });
  for (const [from, to] of [['/en', '/'], ['/tr/', '/tr'], ['/?locale=tr', '/tr'], ['/jp', '/jp']]) {
    const r = await req(from, { redirect: 'manual' });
    const expected = to === '/jp' ? 404 : 301;
    check(`seo:route-${from}`, r.http === expected && (expected === 404 || r.headers.get('location') === to), { http: r.http, location: r.headers.get('location') });
  }

  // ---- API backward compatibility + optional sourceType filter ----
  const baseline = await search({ query: 'NCT04906460', locale: 'en', limit: 5 });
  check('api:backward-compatible-request', baseline.http === 200 && baseline.json?.status === 'ok' && baseline.json?.results?.length >= 1 && baseline.json.results[0].type === 'clinical_trial', { status: baseline.json?.status, first: baseline.json?.results?.[0]?.id });
  const filtered = await search({ query: 'NCT04906460', locale: 'en', limit: 5, sourceType: 'clinical_trial' });
  check('api:sourceType-clinical-trial', filtered.http === 200 && filtered.json?.status === 'ok' && filtered.json.results.length >= 1 && filtered.json.results.every((x) => x.type === 'clinical_trial'), { count: filtered.json?.results?.length });
  const wrongFilter = await search({ query: 'NCT04906460', locale: 'en', limit: 5, sourceType: 'dictionary' });
  check('api:sourceType-dictionary-no-false-trial', wrongFilter.http === 200 && wrongFilter.json?.status === 'no_results' && wrongFilter.json.results.length === 0, wrongFilter.json);
  const dictFilter = await search({ query: 'What is exon skipping in Duchenne muscular dystrophy?', locale: 'en', limit: 5, sourceType: 'dictionary' });
  check('api:sourceType-dictionary-definition', dictFilter.http === 200 && dictFilter.json?.status === 'ok' && dictFilter.json.results.length >= 1 && dictFilter.json.results.every((x) => x.type === 'dictionary'), { count: dictFilter.json?.results?.length });
  const articleFilter = await search({ query: 'Viltolarsen RACER53-X phase 3 results', locale: 'en', limit: 5, sourceType: 'article' });
  check('api:sourceType-article-news', articleFilter.http === 200 && articleFilter.json?.status === 'ok' && articleFilter.json.results.every((x) => x.type === 'article'), { count: articleFilter.json?.results?.length });
  const toolFilter = await search({ query: 'exon 44 deletion', locale: 'en', limit: 5, sourceType: 'tool' });
  check('api:sourceType-tool-exon', toolFilter.http === 200 && toolFilter.json?.status === 'ok' && toolFilter.json.results.length >= 1 && toolFilter.json.results.every((x) => x.type === 'tool'), { count: toolFilter.json?.results?.length });
  const invalidFilter = await search({ query: 'exon', locale: 'en', sourceType: 'news' });
  check('api:invalid-sourceType-400', invalidFilter.http === 400 && invalidFilter.json?.error === 'invalid_source_type', invalidFilter.json);
  const advice = await search({ query: 'Which medicine should I take?', locale: 'en' });
  check('api:medical-advice-notice-preserved', advice.http === 200 && advice.json?.notices?.includes('medical_advice'), advice.json?.notices);
  const empty = await search({ query: 'weather tomorrow', locale: 'en' });
  check('api:irrelevant-no-results-preserved', empty.http === 200 && empty.json?.status === 'no_results' && empty.json.results.length === 0, empty.json?.status);
  for (const r of [...baseline.json.results, ...filtered.json.results]) {
    check('api:no-internal-fields-or-unsafe-fields', !('score' in r) && !('vector' in r) && !('_debug' in r) && (r.excerpt === undefined || (typeof r.excerpt === 'string' && Array.from(r.excerpt).length <= 240)), r.id);
    check('api:result-url-allowlisted', typeof r.url === 'string' && r.url.startsWith('https://dmdwarrior.com/'), r.url);
  }
  const echoQuery = await search({ query: 'unique-probe-query-should-not-echo', locale: 'en' });
  check('privacy:query-not-echoed', !JSON.stringify(echoQuery.json || {}).includes('unique-probe-query-should-not-echo'), echoQuery.json?.status);
  const noStore = baseline.headers.get('cache-control');
  check('security:no-store-and-csp', noStore === 'no-store' && /default-src 'none'/.test(baseline.headers.get('content-security-policy') || ''), { cache: noStore });

  // ---- Localized filters + follow-up templates + deterministic suggestions ----
  for (const locale of SUPPORTED_LOCALES) {
    const messages = await getLocaleMessages(locale);
    const filterKeys = ['all', 'article', 'clinical_trial', 'dictionary', 'tool'];
    const followKeys = ['dailyCare', 'exonTherapies', 'exonTrials', 'exonVariant', 'trialRecruiting'];
    const ok = filterKeys.every((k) => typeof messages.filters?.[k] === 'string' && messages.filters[k].trim().length > 0)
      && typeof messages.filterLabel === 'string' && messages.filterLabel.trim().length > 0
      && typeof messages.followUpsLabel === 'string' && messages.followUpsLabel.trim().length > 0
      && followKeys.every((k) => typeof messages.followUpTemplates?.[k] === 'string' && messages.followUpTemplates[k].includes(k === 'exonVariant' ? '{exon}' : ''));
    check(`locales:${locale}:filters-and-followups`, ok);
    const suggestions = buildFollowUpSuggestions({
      results: [{ id: 'dictionary:en:exon-skipping', type: 'dictionary', locale, title: 'Exon skipping', description: 'Exon skipping.', url: 'https://dmdwarrior.com/duchenne-dictionary/exon-skipping', termName: 'Exon Skipping' }],
      locale, messages, query: 'What is exon skipping?',
    });
    check(`followups:${locale}:max3-localized`, suggestions.length >= 1 && suggestions.length <= 3 && suggestions.every((s) => s.trim().length > 0) && new Set(suggestions).size === suggestions.length, suggestions);
  }
  const personal = buildFollowUpSuggestions({
    results: [{ id: 'dictionary:en:exon-skipping', type: 'dictionary', locale: 'en', title: 'Exon skipping', description: 'Exon skipping.', url: 'https://dmdwarrior.com/duchenne-dictionary/exon-skipping', termName: 'Exon Skipping' }],
    locale: 'en', messages: await getLocaleMessages('en'), query: 'my son has exon 44 deletion',
  });
  check('followups:personal-query-excluded', personal.length === 0, personal);
  const report = {
    generatedAt: new Date().toISOString(),
    index_version: health.json?.index_version,
    summary: { checks: checks.length, passed: checks.length - failures.length, failed: failures.length, allPass: failures.length === 0 },
    checks,
    failures,
    performance: { requests: checks.length, note: 'local in-process verification, not a live/load test' },
  };
  await mkdir(ARTIFACTS, { recursive: true });
  await writeFile(path.join(ARTIFACTS, 'phase9-e2e-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ summary: report.summary, failed: failures }, null, 2));
  if (failures.length > 0) process.exitCode = 1;
} finally {
  await new Promise((resolve) => server.close(resolve));
  runtime.indexHolder.stopWatching();
}
