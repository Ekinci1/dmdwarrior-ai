#!/usr/bin/env node
/**
 * Phase 8 live smoke (read-only, low volume — NOT a load test).
 * Run ONLY after an explicitly approved Phase 8 deployment. Verifies the 10
 * indexable landing pages, redirects/404, robots/sitemap, CORS/security headers,
 * preview, exact NCT/exon behavior, and the 25 Phase 7 regression queries
 * against https://ai.dmdwarrior.com. Writes phase8-live-smoke.json.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';
import { HREFLANG_BY_LOCALE, LOCALE_ROUTES, canonicalUrl, escapeHtml, getLocaleMessages } from '../../src/server/seo.js';
import { loadActiveSnapshotExpectations } from './active-snapshot-expectations.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = process.env.AI_BASE_URL || 'https://ai.dmdwarrior.com';
const OUT = path.join(ROOT, 'docs', 'phases', 'artifacts', 'phase8-live-smoke.json');
const checks = [];
const failures = [];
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

const expectedSnapshot = await loadActiveSnapshotExpectations({ rootDir: ROOT });
const health = await req('/health');
check('health',
  health.http === 200
  && health.json?.status === 'ok'
  && health.json?.index_version === expectedSnapshot.index_version
  && health.json?.documents === expectedSnapshot.documents
  && health.json?.chunks === expectedSnapshot.chunks
  && health.json?.mode === 'hybrid'
  && health.json?.modelReady === true,
  { health: health.json, expected: { index_version: expectedSnapshot.index_version, documents: expectedSnapshot.documents, chunks: expectedSnapshot.chunks } });

const landingTitles = new Set();
for (const locale of SUPPORTED_LOCALES) {
  const route = LOCALE_ROUTES[locale];
  const messages = await getLocaleMessages(locale);
  const page = await req(route);
  const lang = locale === 'zh' ? 'zh-Hans' : locale === 'pt' ? 'pt-BR' : locale;
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  const title = page.text.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
  const ok = page.http === 200
    && page.headers.get('x-robots-tag') === 'index, follow'
    && page.headers.get('cache-control') === 'public, max-age=300'
    && /default-src 'none'/.test(page.headers.get('content-security-policy') || '')
    && /'sha256-/.test(page.headers.get('content-security-policy') || '')
    && page.text.includes(`<html lang="${lang}" dir="${dir}"`)
    && page.text.includes(`<link rel="canonical" href="${canonicalUrl(locale)}">`)
    && page.text.includes(`hreflang="${HREFLANG_BY_LOCALE[locale]}" href="${canonicalUrl(locale)}"`)
    && page.text.includes('hreflang="x-default" href="https://ai.dmdwarrior.com/"')
    && page.text.includes(`<h1 class="ddw-header__title">${escapeHtml(messages.headerHeadline)}</h1>`)
    && page.text.includes('<nav class="ddw-lang"')
    && page.text.includes('<nav class="ddw-nav"')
    && page.text.includes('class="ddw-theme-switch"')
    && (page.text.match(/data-topic-key=/g) || []).length === 4
    && !/noindex/i.test(page.text);
  check(`landing:${locale}`, ok, { http: page.http, robots: page.headers.get('x-robots-tag'), cache: page.headers.get('cache-control') });
  landingTitles.add(title);
}
check('landing:10-unique-titles', landingTitles.size === 10, { count: landingTitles.size });

for (const [from, to] of [['/en', '/'], ['/tr/', '/tr'], ['/?locale=tr', '/tr'], ['/?locale=zh-CN', '/zh']]) {
  const r = await req(from, { redirect: 'manual' });
  check(`redirect:${from}`, r.http === 301 && r.headers.get('location') === to, { http: r.http, location: r.headers.get('location') });
}
for (const invalid of ['/jp', '/zh-cn', '/pt-br', '/foo']) {
  const r = await req(invalid);
  check(`404:${invalid}`, r.http === 404 && /text\/html/.test(r.headers.get('content-type') || '') && /noindex/.test(r.headers.get('x-robots-tag') || '') && /<h1>Page not found<\/h1>/.test(r.text), { http: r.http });
}

const robots = await req('/robots.txt');
check('robots', robots.http === 200 && robots.text === 'User-agent: *\nAllow: /\nSitemap: https://ai.dmdwarrior.com/sitemap.xml\n' && !/^Disallow:/m.test(robots.text), robots.text);
// Use a normal app UA for live checks: Hostinger's edge WAF returns 403 for
// spoofed Googlebot/Bingbot user agents from unverified IPs (anti-spoofing).
// The app-level Googlebot-UA noindex behavior is verified locally in tests and
// phase8-e2e; real Googlebot verification happens in Search Console.
const liveHeaders = { 'User-Agent': 'DMDWarriorAI-live-smoke/1.0 (+https://ai.dmdwarrior.com)' };
for (const [route, expected] of [['/preview/wordpress', 200], ['/health', 200], ['/api/search', 405], ['/ui/app.css', 200], ['/embed/loader.js', 200], ['/robots.txt', 200], ['/sitemap.xml', 200], ['/jp', 404]]) {
  const r = await req(route, { headers: liveHeaders });
  check(`crawler-header-visible:${route}`, r.http === expected && /noindex/.test(r.headers.get('x-robots-tag') || ''), { http: r.http, robots: r.headers.get('x-robots-tag') });
}
const sitemap = await req('/sitemap.xml');
const sitemapLocs = [...sitemap.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
check('sitemap', sitemap.http === 200 && /application\/xml/.test(sitemap.headers.get('content-type') || '') && sitemapLocs.length === 10 && sitemapLocs.every((u) => SUPPORTED_LOCALES.map(canonicalUrl).includes(u)));

const preview = await req('/preview/wordpress');
check('preview', preview.http === 200 && /noindex/.test(preview.headers.get('x-robots-tag') || '') && /data-preview-tag="canonical"/.test(preview.text) && /data-preview-tag="hreflang"/.test(preview.text));

for (const asset of ['/ui/app.css', '/ui/conversation-core.js', '/ui/page.js', '/ui/brand/favicon-32.png']) {
  const r = await req(asset, { headers: { Origin: 'https://dmdwarrior.com' } });
  const denied = await req(asset, { headers: { Origin: 'https://evil.example' } });
  check(`static:${asset}`, r.http === 200 && r.headers.get('access-control-allow-origin') === 'https://dmdwarrior.com' && !denied.headers.get('access-control-allow-origin') && /noindex/.test(r.headers.get('x-robots-tag') || ''), { cache: r.headers.get('cache-control') });
}

const preflight = await req('/api/search', {
  method: 'OPTIONS',
  headers: { Origin: 'https://dmdwarrior.com', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
});
check('cors-preflight-allowed', preflight.http === 204 && preflight.headers.get('access-control-allow-origin') === 'https://dmdwarrior.com');
const preflightDenied = await req('/api/search', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
check('cors-preflight-denied', preflightDenied.http === 403 && !preflightDenied.headers.get('access-control-allow-origin'));

const regressions = (await readFile(path.join(ROOT, 'tests', 'retrieval', 'phase7-regressions.jsonl'), 'utf8')).trim().split(/\r?\n/).map((l) => JSON.parse(l));
const regressionResults = [];
for (const q of regressions) {
  const r = await req('/api/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://dmdwarrior.com' },
    body: JSON.stringify({ query: q.query, locale: q.locale, limit: 5 }),
  });
  const ids = r.json?.results?.map((x) => x.id) ?? [];
  const hit = ids.some((id) => q.expected_doc_ids.includes(id));
  const localeOk = (r.json?.results ?? []).every((x) => x.locale === q.locale && x.isLanguageFallback === false);
  const ok = r.http === 200 && r.json?.status === 'ok' && hit && localeOk && ids.length >= 1 && ids.length <= 5;
  check(`regression:${q.query_id}`, ok, { query: q.query, locale: q.locale, ids, ms: r.ms });
  regressionResults.push({ query_id: q.query_id, locale: q.locale, http: r.http, ms: r.ms, hit, count: ids.length, top: ids[0] ?? null, pass: ok });
}

const validation = await req('/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: '' }) });
check('validation-empty', validation.http === 400 && validation.json?.error === 'empty_query');
const nct = await req('/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'NCT04906460', locale: 'en' }) });
check('exact-nct', nct.http === 200 && nct.json?.results?.[0]?.type === 'clinical_trial' && nct.json.results[0].nctIds?.includes('NCT04906460'));
const exon = await req('/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'exon 44 deletion', locale: 'en' }) });
check('exact-exon', exon.http === 200 && exon.json?.results?.[0]?.type === 'tool' && exon.json.results[0].url?.startsWith('https://dmdwarrior.com/'));
const advice = await req('/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'Bana hangi ilacı önerirsin?', locale: 'tr' }) });
check('medical-advice-notice', advice.http === 200 && advice.json?.notices?.includes('medical_advice'));
const weather = await req('/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'weather tomorrow', locale: 'en' }) });
check('no-results', weather.http === 200 && weather.json?.status === 'no_results' && weather.json?.results?.length === 0);

const report = {
  generatedAt: new Date().toISOString(),
  baseUrl: BASE,
  expectedSnapshot,
  summary: { checks: checks.length, passed: checks.filter((c) => c.ok).length, failed: failures.length, allPass: failures.length === 0 },
  regressions: regressionResults,
  failures,
  checks,
};
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ summary: report.summary, failures: failures.map((f) => ({ name: f.name, detail: f.detail })) }, null, 2));
if (failures.length > 0) process.exitCode = 1;
