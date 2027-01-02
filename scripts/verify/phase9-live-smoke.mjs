#!/usr/bin/env node
/**
 * Phase 9 live smoke (read-only, low volume — NOT a load test).
 * Run ONLY after an explicitly approved Phase 9 deployment. Verifies localized
 * H1/SEO preservation, robots/sitemap, security headers, Phase 9 API sourceType
 * filtering/validation and excerpt/fallback behavior against https://ai.dmdwarrior.com.
 * Writes docs/phases/artifacts/phase9-live-smoke.json.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';
import { HREFLANG_BY_LOCALE, LOCALE_ROUTES, canonicalUrl, escapeHtml, getLocaleMessages } from '../../src/server/seo.js';
import { headerNavItems, languageLinkLabel } from '../../web/ui/ui-core.js';
import { loadActiveSnapshotExpectations } from './active-snapshot-expectations.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = process.env.AI_BASE_URL || 'https://ai.dmdwarrior.com';
const OUT = path.join(ROOT, 'docs', 'phases', 'artifacts', 'phase9-live-smoke.json');
const checks = [];
const failures = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function check(name, ok, detail = null) {
  const entry = { name, ok: Boolean(ok), ...(detail ? { detail } : {}) };
  checks.push(entry);
  if (!ok) failures.push(entry);
}
async function req(pathname, init = {}) {
  const t0 = performance.now();
  const res = await fetch(BASE + pathname, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { http: res.status, headers: res.headers, text, json, ms: Number((performance.now() - t0).toFixed(1)) };
}
async function search(body, headers = {}) {
  const init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'DMDWarriorAI-phase9-live-smoke/1.0 (+https://ai.dmdwarrior.com)', ...headers },
    body: JSON.stringify(body),
  };
  await sleep(1100);
  let res = await req('/api/search', init);
  if (res.http === 429) {
    const waitSec = Math.min(65, Math.max(1, Number(res.headers.get('retry-after') || 60)));
    await sleep(waitSec * 1000);
    res = await req('/api/search', init);
  }
  return res;
}

const expectedSnapshot = await loadActiveSnapshotExpectations({ rootDir: ROOT });
const health = await req('/health', { headers: { 'User-Agent': 'DMDWarriorAI-phase9-live-smoke/1.0 (+https://ai.dmdwarrior.com)' } });
check('health:ok',
  health.http === 200
  && health.json?.status === 'ok'
  && health.json?.index_version === expectedSnapshot.index_version
  && health.json?.documents === expectedSnapshot.documents
  && health.json?.chunks === expectedSnapshot.chunks
  && health.json?.mode === 'hybrid'
  && health.json?.modelReady === true,
  { health: health.json, expected: { index_version: expectedSnapshot.index_version, documents: expectedSnapshot.documents, chunks: expectedSnapshot.chunks } });

const titles = new Set();
const descriptions = new Set();
for (const locale of SUPPORTED_LOCALES) {
  const messages = await getLocaleMessages(locale);
  const route = LOCALE_ROUTES[locale];
  const r = await req(route, { headers: { 'User-Agent': 'DMDWarriorAI-phase9-live-smoke/1.0 (+https://ai.dmdwarrior.com)' } });
  const html = r.text;
  const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1]);
  const header = html.slice(html.indexOf('<header class="ddw-header">'), html.indexOf('</header>') + 9);
  const order = ['<a class="ddw-brand"', `<h1 class="ddw-header__title">${escapeHtml(messages.headerHeadline)}</h1>`, '<p class="ddw-header__description">', '<nav class="ddw-lang"', '<nav class="ddw-nav"'];
  let cursor = -1;
  let orderOk = true;
  for (const part of order) { const idx = header.indexOf(part); if (idx <= cursor) orderOk = false; cursor = idx; }
  const nav = headerNavItems(locale, messages);
  const navOk = nav.every((item) => html.includes(escapeHtml(item.label)) && html.includes(`href="${escapeHtml(item.href)}"`));
  const langInner = header.match(/<nav class="ddw-lang"[^>]*>([\s\S]*?)<\/nav>/)?.[1] || '';
  const langCodes = [...langInner.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((m) => m[1]);
  const hreflangs = [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)];
  const title = html.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
  const desc = html.match(/<meta name="description" content="([^"]*)">/)?.[1] || '';
  const ldRaw = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] || '';
  let ld;
  try { ld = JSON.parse(ldRaw); } catch { ld = null; }
  const expectedLang = messages.htmlLang;
  const expectedDir = locale === 'ar' ? 'rtl' : 'ltr';
  const ok = r.http === 200
    && r.headers.get('x-robots-tag') === 'index, follow'
    && r.headers.get('cache-control') === 'public, max-age=300'
    && /default-src 'none'/.test(r.headers.get('content-security-policy') || '')
    && /'sha256-/.test(r.headers.get('content-security-policy') || '')
    && html.includes(`<html lang="${expectedLang}" dir="${expectedDir}"`)
    && h1s.length === 1 && h1s[0] === escapeHtml(messages.headerHeadline)
    && escapeHtml(messages.productName) !== h1s[0]
    && header.includes(`aria-label="${escapeHtml(messages.productName)}"`)
    && orderOk && navOk
    && langCodes.join(',') === SUPPORTED_LOCALES.map((l) => languageLinkLabel(l)).join(',')
    && langInner.includes('aria-current="page"')
    && header.includes('class="ddw-theme-switch"')
    && title === escapeHtml(messages.seoTitle)
    && desc === escapeHtml(messages.seoDescription)
    && html.includes(`<link rel="canonical" href="${canonicalUrl(locale)}">`)
    && hreflangs.length === 11
    && hreflangs.every((m) => m[1] === 'x-default' ? m[2] === 'https://ai.dmdwarrior.com/' : m[2] === canonicalUrl(SUPPORTED_LOCALES.find((l) => HREFLANG_BY_LOCALE[l] === m[1]) || 'en'))
    && ld?.['@graph']?.some((n) => n['@type'] === 'WebApplication' && n.url === canonicalUrl(locale))
    && !/noindex/i.test(html);
  check(`landing:${locale}:h1-order-seo`, ok, { http: r.http, h1: h1s[0], title, langCodes, robots: r.headers.get('x-robots-tag') });
  titles.add(title);
  descriptions.add(desc);
}
check('landing:10-unique-titles-descriptions', titles.size === 10 && descriptions.size === 10, { titles: titles.size, descriptions: descriptions.size });

const landingCsp = await req('/', { headers: { 'User-Agent': 'DMDWarriorAI-phase9-live-smoke/1.0 (+https://ai.dmdwarrior.com)' } });
const landingCspHeader = landingCsp.headers.get('content-security-policy') || '';
check('analytics:landing-csp-exact-ga-origins', landingCsp.http === 200
  && /script-src 'self' 'sha256-[A-Za-z0-9+/=]+' https:\/\/www\.googletagmanager\.com/.test(landingCspHeader)
  && /connect-src 'self' https:\/\/www\.google-analytics\.com https:\/\/analytics\.google\.com https:\/\/region1\.google-analytics\.com https:\/\/www\.googletagmanager\.com/.test(landingCspHeader)
  && !/unsafe-inline|unsafe-eval|\*/.test(landingCspHeader), landingCspHeader);
const analyticsConsent = await req('/api/analytics-consent', { headers: { 'User-Agent': 'DMDWarriorAI-phase9-live-smoke/1.0 (+https://ai.dmdwarrior.com)' } });
check('analytics:consent-eligibility-endpoint', analyticsConsent.http === 200
  && analyticsConsent.json?.load === true && analyticsConsent.json?.measurementId === 'G-K8M49QXNXQ'
  && analyticsConsent.json?.clientIp === undefined && analyticsConsent.json?.excludedConfigured === undefined
  && analyticsConsent.headers.get('cache-control') === 'no-store'
  && analyticsConsent.headers.get('set-cookie') === null
  && /noindex/.test(analyticsConsent.headers.get('x-robots-tag') || ''), analyticsConsent.json);
const analyticsGpc = await req('/api/analytics-consent', { headers: { 'User-Agent': 'DMDWarriorAI-phase9-live-smoke/1.0 (+https://ai.dmdwarrior.com)', 'Sec-GPC': '1' } });
check('analytics:gpc-fail-closed', analyticsGpc.http === 200 && analyticsGpc.json?.load === false && analyticsGpc.json?.measurementId === undefined && analyticsGpc.headers.get('set-cookie') === null, analyticsGpc.json);
const analyticsClient = await req('/ui/analytics.js', { headers: { Origin: 'https://dmdwarrior.com' } });
check('analytics:client-asset-consent-gated', analyticsClient.http === 200 && /javascript/.test(analyticsClient.headers.get('content-type') || '')
  && analyticsClient.text.includes('ANALYTICS_CONSENT_ENDPOINT') && analyticsClient.text.includes('createAnalyticsController')
  && analyticsClient.text.includes('send_page_view: false') && analyticsClient.text.includes("cookie_domain: 'none'")
  && analyticsClient.text.includes('ddw-analytics-consent') && analyticsClient.text.includes('openPreferences')
  && analyticsClient.text.includes('suppressAnalyticsLinkClicks') && !analyticsClient.text.includes('google-analytics.com')
  && analyticsClient.headers.get('access-control-allow-origin') === 'https://dmdwarrior.com'
  && /noindex/.test(analyticsClient.headers.get('x-robots-tag') || ''), { bytes: analyticsClient.text.length });

const robots = await req('/robots.txt');
check('robots', robots.http === 200 && robots.text === 'User-agent: *\nAllow: /\nSitemap: https://ai.dmdwarrior.com/sitemap.xml\n' && !/^Disallow:/m.test(robots.text), robots.text);
const sitemap = await req('/sitemap.xml');
const locs = [...sitemap.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
check('sitemap:10-canonical', sitemap.http === 200 && locs.length === 10 && SUPPORTED_LOCALES.every((l) => locs.includes(canonicalUrl(l))), locs);

const localeEn = await req('/ui/locales/en.json', { headers: { Origin: 'https://dmdwarrior.com' } });
check('locale:phase9-keys', localeEn.http === 200 && localeEn.json?.headerHeadline === 'AI-Powered Duchenne Information Assistant' && localeEn.json?.filters?.all === 'All Sources' && typeof localeEn.json?.followUpTemplates?.exonVariant === 'string' && typeof localeEn.json?.analyticsConsentTitle === 'string' && typeof localeEn.json?.analyticsConsentDescription === 'string' && typeof localeEn.json?.analyticsConsentAllow === 'string' && typeof localeEn.json?.analyticsConsentDecline === 'string' && typeof localeEn.json?.analyticsConsentClose === 'string' && typeof localeEn.json?.analyticsSettings === 'string' && localeEn.headers.get('access-control-allow-origin') === 'https://dmdwarrior.com', { keys: Object.keys(localeEn.json || {}).length });
const uiApp = await req('/ui/ui-app.js', { headers: { Origin: 'https://dmdwarrior.com' } });
check('ui:phase9-client-bundle', uiApp.http === 200 && uiApp.text.includes('ddw-filter') && uiApp.text.includes('ddw-followups') && /noindex/.test(uiApp.headers.get('x-robots-tag') || ''), { bytes: uiApp.text.length });

const baseline = await search({ query: 'NCT04906460', locale: 'en', limit: 5 });
check('api:baseline-search', baseline.http === 200 && baseline.json?.status === 'ok' && baseline.json?.results?.length >= 1 && baseline.json.results[0].type === 'clinical_trial' && baseline.headers.get('cache-control') === 'no-store', { status: baseline.json?.status, first: baseline.json?.results?.[0]?.id });
const filtered = await search({ query: 'NCT04906460', locale: 'en', limit: 5, sourceType: 'clinical_trial' });
check('api:sourceType-clinical_trial', filtered.http === 200 && filtered.json?.status === 'ok' && filtered.json.results.length >= 1 && filtered.json.results.every((r) => r.type === 'clinical_trial'), { count: filtered.json?.results?.length });
const wrong = await search({ query: 'NCT04906460', locale: 'en', limit: 5, sourceType: 'dictionary' });
check('api:sourceType-dictionary-no-false-trial', wrong.http === 200 && wrong.json?.status === 'no_results' && wrong.json.results.length === 0, wrong.json?.status);
const dict = await search({ query: 'What is exon skipping in Duchenne muscular dystrophy?', locale: 'en', limit: 5, sourceType: 'dictionary' });
check('api:sourceType-dictionary', dict.http === 200 && dict.json?.status === 'ok' && dict.json.results.length >= 1 && dict.json.results.every((r) => r.type === 'dictionary'), { count: dict.json?.results?.length });
const invalid = await search({ query: 'exon', locale: 'en', sourceType: 'news' });
check('api:invalid-sourceType-400', invalid.http === 400 && invalid.json?.error === 'invalid_source_type', invalid.json);
const advice = await search({ query: 'Which medicine should I take?', locale: 'en' });
check('api:advice-notice', advice.http === 200 && advice.json?.notices?.includes('medical_advice'), advice.json?.notices);
const absent = await search({ query: 'NCT99999999', locale: 'en' });
check('api:absent-nct-empty', absent.http === 200 && absent.json?.status === 'no_results' && absent.json.results.length === 0, absent.json?.status);
const baselineResults = Array.isArray(baseline.json?.results) ? baseline.json.results : [];
const filteredResults = Array.isArray(filtered.json?.results) ? filtered.json.results : [];
for (const r of [...baselineResults, ...filteredResults]) {
  check('api:no-internal-fields', !('score' in r) && !('vector' in r) && !('_debug' in r) && (!('excerpt' in r) || (typeof r.excerpt === 'string' && Array.from(r.excerpt).length <= 240)), r.id);
  check('api:result-url-allowlisted', typeof r.url === 'string' && r.url.startsWith('https://dmdwarrior.com/'), r.url);
}

const latencies = checks.length ? [baseline.ms, filtered.ms, wrong.ms, dict.ms] : [];
const report = {
  generatedAt: new Date().toISOString(),
  baseUrl: BASE,
  expectedSnapshot,
  index_version: health.json?.index_version || null,
  summary: { checks: checks.length, passed: checks.length - failures.length, failed: failures.length, allPass: failures.length === 0 },
  checks,
  failures,
  performance: { sampleMs: latencies, note: 'Low-volume read-only smoke; not a load test. Excerpt may be omitted when no safe verbatim sentence exists; UI falls back to description.' },
};
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ summary: report.summary, failures }, null, 2));
if (failures.length > 0) process.exitCode = 1;
