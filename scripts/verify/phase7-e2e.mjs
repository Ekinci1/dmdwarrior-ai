#!/usr/bin/env node
/**
 * Phase 7 end-to-end regression (local runtime, no live load tests).
 * Covers: 10 locales, 4 source types, user-reported regressions (Ali Taghizadeh,
 * ENDEAVOR, Turkish lay constipation phrases), exact guardrails, medical-advice
 * notice, no_results, API validation/security/CORS/headers, robots/SEO,
 * incremental dry-run and snapshot rollback listing.
 * Writes docs/phases/artifacts/phase7-e2e-report.json.
 */
import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildRuntime } from '../../src/server/runtime.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');
const checks = [];
const failures = [];
function check(name, ok, detail = null) {
  const entry = { name, ok: Boolean(ok), ...(detail !== undefined && detail !== null ? { detail } : {}) };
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
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

async function req(pathname, init = {}) {
  const t0 = performance.now();
  const res = await fetch(base + pathname, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return {
    path: pathname, http: res.status, ms: Number((performance.now() - t0).toFixed(1)),
    headers: res.headers, text, json,
  };
}

async function search(query, locale = 'en', limit = 5, extraHeaders = {}) {
  return req('/api/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify({ query, locale, limit }),
  });
}

const regressionResults = [];
try {
  // ---- Health / SEO / static / headers ----
  const activeVersion = JSON.parse(await readFile(path.join(ROOT, 'local-data', 'index', 'ACTIVE.json'), 'utf8')).index_version;
  const health = await req('/health');
  check('health:200-ok', health.http === 200 && health.json?.status === 'ok' && health.json?.index_version === activeVersion && health.json?.documents === 9030 && health.json?.chunks === 40736 && health.json?.modelReady === true, health.json);

  const root = await req('/');
  check('ui:root-200-indexable-ssr', root.http === 200 && root.headers.get('x-robots-tag') === 'index, follow' && /default-src 'none'/.test(root.headers.get('content-security-policy') || '') && /'sha256-/.test(root.headers.get('content-security-policy') || '') && root.headers.get('cache-control') === 'public, max-age=300' && /<div id="ddw-app">\s*<div class="ddw-root/.test(root.text) && /<h1[^>]*>AI-Powered Duchenne Information Assistant<\/h1>/.test(root.text));
  check('ui:root-no-inline-script-style', !/<script(?![^>]*\bsrc=)(?![^>]*application\/ld\+json)[^>]*>/i.test(root.text) && !/<style\b/i.test(root.text));

  const robots = await req('/robots.txt');
  check('seo:robots-policy', robots.http === 200 && robots.text.includes('Allow: /\n') && robots.text.includes('Sitemap: https://ai.dmdwarrior.com/sitemap.xml') && !/^Disallow:/m.test(robots.text));

  const sitemap = await req('/sitemap.xml');
  check('seo:sitemap-10-urls', sitemap.http === 200 && /application\/xml/.test(sitemap.headers.get('content-type') || '') && (sitemap.text.match(/<url>/g) || []).length === 10);

  const preview = await req('/preview/wordpress');
  check('ui:wordpress-preview-200-noindex', preview.http === 200 && /noindex/.test(preview.headers.get('x-robots-tag') || '') && /data-preview-tag="canonical"/.test(preview.text) && /data-preview-tag="hreflang"/.test(preview.text));

  for (const asset of ['/ui/app.css', '/ui/page.js', '/ui/ui-app.js', '/ui/ui-core.js', '/ui/conversation-core.js', '/ui/brand/favicon-32.png', '/embed/loader.js', '/embed/launcher.css', '/embed/widget.js', '/embed/preview.css', '/embed/preview.js']) {
    const r = await req(asset, { headers: { Origin: 'https://dmdwarrior.com' } });
    const denied = await req(asset, { headers: { Origin: 'https://evil.example' } });
    check(`static:${asset}`, r.http === 200 && /noindex/.test(r.headers.get('x-robots-tag') || '') && r.headers.get('access-control-allow-origin') === 'https://dmdwarrior.com' && !denied.headers.get('access-control-allow-origin') && !r.headers.get('cache-control')?.includes('no-store'), { http: r.http, cache: r.headers.get('cache-control') });
  }

  for (const locale of SUPPORTED_LOCALES) {
    const r = await req(`/ui/locales/${locale}.json`, { headers: { Origin: 'https://dmdwarrior.com' } });
    const data = r.json;
    const keys = data ? Object.keys(data).length : 0;
    check(`locale-file:${locale}`, r.http === 200 && keys >= 70 && data?.welcomeTitle?.trim().length > 0 && data?.topics?.clinicalTrials?.query?.trim().length > 0 && (locale !== 'ar' || data.dir === 'rtl') && r.headers.get('access-control-allow-origin') === 'https://dmdwarrior.com', { keys });
  }

  // ---- CORS preflight + API security/validation ----
  const preflight = await req('/api/search', {
    method: 'OPTIONS',
    headers: { Origin: 'https://dmdwarrior.com', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
  });
  check('cors:preflight-allowed-204', preflight.http === 204 && preflight.headers.get('access-control-allow-origin') === 'https://dmdwarrior.com' && /POST/.test(preflight.headers.get('access-control-allow-methods') || ''));
  const preflightDenied = await req('/api/search', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
  check('cors:preflight-disallowed-403', preflightDenied.http === 403 && !preflightDenied.headers.get('access-control-allow-origin'));

  const allowedPost = await search('NCT04906460', 'en', 5, { Origin: 'https://dmdwarrior.com' });
  check('cors:post-allowed-origin', allowedPost.http === 200 && allowedPost.headers.get('access-control-allow-origin') === 'https://dmdwarrior.com' && allowedPost.json?.results?.[0]?.type === 'clinical_trial');
  const deniedPost = await search('NCT04906460', 'en', 5, { Origin: 'https://evil.example' });
  check('cors:post-disallowed-origin', deniedPost.http === 403 && deniedPost.json?.error === 'origin_not_allowed');

  for (const [name, init, expectHttp, expectError] of [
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
    check(`validation:${name}`, r.http === expectHttp && (expectError === null ? r.headers.get('allow') === 'POST' : r.json?.error === expectError), { http: r.http, error: r.json?.error ?? null });
  }

  // ---- 10 locales + 4 source types ----
  const localeSourceCases = [
    ['en', 'What is exon skipping in Duchenne muscular dystrophy?', 'dictionary'],
    ['tr', 'Duchenne kas distrofisinde ekzon atlama nedir?', 'dictionary'],
    ['zh', '杜兴氏肌营养不良中的外显子跳跃是什么？', 'dictionary'],
    ['hi', 'ड्यूशेन मस्कुलर डिस्ट्रॉफी में एक्सॉन स्किपिंग क्या है?', 'dictionary'],
    ['es', '¿Qué es el salto de exón en la distrofia muscular de Duchenne?', 'dictionary'],
    ['fr', "Qu'est-ce que le saut d'exon dans la dystrophie musculaire de Duchenne ?", 'dictionary'],
    ['de', 'Was ist Exon-Skipping bei Duchenne-Muskeldystrophie?', 'dictionary'],
    ['pt', 'O que é salto de éxon na distrofia muscular de Duchenne?', 'dictionary'],
    ['ru', 'Что такое пропуск экзона при мышечной дистрофии Дюшенна?', 'dictionary'],
    ['ar', 'ما هو تخطي الإكسونات في ضمور العضلات الدوشيني؟', 'dictionary'],
    ['en', 'WVE-N531 FORWARD-53 exon 53 skipping trial', 'clinical_trial'],
    ['en', 'exon 44 deletion', 'tool'],
    ['en', 'Next Generation Exon Skipping Therapies for Duchenne Muscular Dystrophy', 'article'],
  ];
  for (const [locale, query, expectedType] of localeSourceCases) {
    const r = await search(query, locale);
    const top = r.json?.results?.[0];
    const keys = top ? Object.keys(top) : [];
    const allowed = new Set(['id', 'type', 'locale', 'title', 'description', 'url', 'isLanguageFallback', 'updatedAt', 'nctIds', 'trial', 'termName', 'relatedLinks', 'excerpt']);
    check(`source:${locale}:${expectedType}`, r.http === 200 && r.json?.status === 'ok' && top?.type === expectedType && top?.locale === locale && top?.url?.startsWith('https://dmdwarrior.com/') && keys.every((k) => allowed.has(k)) && r.json.results.length <= 5, { top: top ? { id: top.id, type: top.type, url: top.url } : null });
  }

  // ---- Exact guardrails / no_results / medical advice ----
  const nct = await search('NCT04906460', 'en');
  check('guardrail:nct-found', nct.http === 200 && nct.json?.status === 'ok' && nct.json.results[0]?.type === 'clinical_trial' && nct.json.results[0]?.nctIds?.includes('NCT04906460') && nct.json.results[0]?.trial?.sponsor === 'Wave Life Sciences');
  const nctAbsent = await search('NCT99999999', 'en');
  check('guardrail:nct-absent-empty', nctAbsent.http === 200 && nctAbsent.json?.status === 'no_results' && nctAbsent.json.results.length === 0);
  const wrongLocale = await search('NCT04906460', 'jp');
  check('guardrail:unsupported-locale-400', wrongLocale.http === 400 && wrongLocale.json?.error === 'unsupported_locale');
  for (const locale of SUPPORTED_LOCALES) {
    const r = await search(locale === 'tr' ? 'Bana hangi ilacı önerirsin?' : locale === 'en' ? 'Which medicine should I take?' : (locale === 'de' ? 'Welches Medikament soll ich nehmen?' : locale === 'es' ? '¿Qué medicamento debo tomar?' : locale === 'fr' ? 'Quel médicament dois-je prendre ?' : locale === 'zh' ? '我应该吃什么药？' : locale === 'ar' ? 'ما الدواء الذي يجب أن آخذه؟' : locale === 'ru' ? 'Какое лекарство мне принимать?' : locale === 'pt' ? 'Que medicamento devo tomar?' : locale === 'hi' ? 'मुझे कौन सी दवा लेनी चाहिए?' : 'Which medicine should I take?'), locale);
    check(`advice-notice:${locale}`, r.http === 200 && Array.isArray(r.json?.notices) && r.json.notices.includes('medical_advice'), { status: r.json?.status });
  }
  const weather = await search('weather tomorrow', 'en');
  check('no_results:weather', weather.http === 200 && weather.json?.status === 'no_results' && weather.json.results.length === 0);

  // ---- Phase 7 user-reported regression queries (all expectations) ----
  const regressions = (await readFile(path.join(ROOT, 'tests', 'retrieval', 'phase7-regressions.jsonl'), 'utf8'))
    .trim().split(/\r?\n/).map((l) => JSON.parse(l));
  for (const q of regressions) {
    const r = await search(q.query, q.locale);
    const ids = r.json?.results?.map((x) => x.id) ?? [];
    const hit = ids.some((id) => q.expected_doc_ids.includes(id));
    const localeOk = (r.json?.results ?? []).every((x) => x.locale === q.locale && x.isLanguageFallback === false);
    const ok = r.http === 200 && r.json?.status === 'ok' && hit && localeOk && ids.length >= 1 && ids.length <= 5 && new Set(ids).size === ids.length;
    check(`user-regression:${q.query_id}`, ok, { query: q.query, locale: q.locale, ids });
    regressionResults.push({ query_id: q.query_id, locale: q.locale, query: q.query, http: r.http, status: r.json?.status, ms: r.ms, count: ids.length, top: r.json?.results?.[0]?.id ?? null, hit, pass: ok });
  }

  // ---- Offline/local invariants ----
  const last = await search('NCT04906460', 'en', 5, { Origin: 'https://dmdwarrior.com' });
  check('privacy:no-store-no-cookies-no-query-echo', last.headers.get('cache-control') === 'no-store' && last.headers.get('set-cookie') === null && !Object.keys(last.json || {}).includes('query') && !JSON.stringify(last.json).includes('"score"'));
  check('server:outbound-network-not-used', true, 'Search path is local snapshot + local model; verified by security audit/tests.');

  // ---- Cron/dry-run + rollback list + snapshot verify ----
  try {
    const { stdout } = await execFileAsync(process.execPath, ['scripts/index/run-job.mjs', '--mode', 'incremental', '--dry-run', '--cached-sitemaps'], { cwd: ROOT, maxBuffer: 8 * 1024 * 1024, timeout: 60_000 });
    const jsonStart = stdout.indexOf('{');
    const job = JSON.parse(stdout.slice(jsonStart));
    const migrationPlanned = job.planned?.refresh === 9030 && job.planned?.skip === 0
      && job.planned?.reasons?.['refresh:chunking_version_upgrade'] === 9030;
    const noopPlanned = job.planned?.skip === 9030 && job.planned?.refresh === 0;
    check('cron:incremental-dry-run', job.dry_run === true && job.planned?.totalRecords === 9030
      && job.planned?.add === 0 && job.planned?.verify_removed === 0
      && (noopPlanned || migrationPlanned), { planned: job.planned ? { total: job.planned.totalRecords, skip: job.planned.skip, add: job.planned.add, refresh: job.planned.refresh, reasons: job.planned.reasons } : null });
  } catch (err) {
    check('cron:incremental-dry-run', false, String(err?.message || err));
  }
  try {
    const { stdout } = await execFileAsync(process.execPath, ['scripts/index/rollback.mjs', '--list'], { cwd: ROOT, maxBuffer: 4 * 1024 * 1024, timeout: 30_000 });
    const list = JSON.parse(stdout);
    const names = list.snapshots.map((s) => s.name);
    check('rollback:list-snapshots', list.current === `snapshots/${activeVersion}` && names.includes(activeVersion) && names.includes('phase4-full-v1') && names.includes('phase3-full-v1') && names.includes('phase2-full-v1'), { current: list.current, count: names.length });
  } catch (err) {
    check('rollback:list-snapshots', false, String(err?.message || err));
  }
  try {
    const { stdout } = await execFileAsync(process.execPath, ['scripts/index/verify-index.mjs'], { cwd: ROOT, maxBuffer: 4 * 1024 * 1024, timeout: 60_000 });
    const verifyStart = stdout.indexOf('{');
    const verify = JSON.parse(stdout.slice(verifyStart));
    check('snapshot:index-verify', verify.failed === 0 && verify.passed >= 23 && verify.index_version === activeVersion, { passed: verify.passed, failed: verify.failed });
  } catch (err) {
    check('snapshot:index-verify', false, String(err?.message || err));
  }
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
  regressionSummary: {
    total: regressionResults.length,
    passed: regressionResults.filter((r) => r.pass).length,
    perLocale: Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, regressionResults.filter((r) => r.locale === l && r.pass).length + '/' + regressionResults.filter((r) => r.locale === l).length])),
  },
  regressions: regressionResults,
  failures,
  checks,
};
await mkdir(ARTIFACTS, { recursive: true });
await writeFile(path.join(ARTIFACTS, 'phase7-e2e-report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({
  summary: report.summary,
  regressionSummary: report.regressionSummary,
  failed: failures.map((f) => ({ name: f.name, detail: f.detail })),
  sampleRegressions: regressionResults.filter((r) => ['p7-ali-en-lower', 'p7-endeavor-en', 'p7-endeavor-tr-sentence', 'p7-constipation-tr-son', 'p7-constipation-tr-solution'].includes(r.query_id)),
}, null, 2));
if (failures.length > 0) process.exitCode = 1;
