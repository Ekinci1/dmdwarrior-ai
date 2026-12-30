#!/usr/bin/env node
/**
 * Phase 7 live smoke (read-only, low volume — NOT a load test).
 * Run only after an explicitly approved deployment. Verifies health, SEO/security
 * headers, CORS preflight/static headers, preview, and the 25 Phase 7 regression
 * queries against https://ai.dmdwarrior.com, writing phase7-live-smoke.json.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = process.env.AI_BASE_URL || 'https://ai.dmdwarrior.com';
const OUT = path.join(ROOT, 'docs', 'phases', 'artifacts', 'phase7-live-smoke.json');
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

const health = await req('/health');
check('health', health.http === 200 && health.json?.status === 'ok' && health.json?.index_version === 'phase4-full-v1' && health.json?.documents === 9030 && health.json?.modelReady === true, health.json);

const root = await req('/');
check('root', root.http === 200 && /noindex/.test(root.headers.get('x-robots-tag') || '') && /default-src 'none'/.test(root.headers.get('content-security-policy') || '') && root.headers.get('cache-control') === 'no-store' && /<div id="ddw-app"><\/div>/.test(root.text));

const robots = await req('/robots.txt');
check('robots', robots.http === 200 && robots.text === 'User-agent: *\nDisallow: /\n');

const preview = await req('/preview/wordpress');
check('preview', preview.http === 200 && /noindex/.test(preview.headers.get('x-robots-tag') || '') && /data-preview-tag="canonical"/.test(preview.text));

const css = await req('/ui/app.css', { headers: { Origin: 'https://dmdwarrior.com' } });
const cssDenied = await req('/ui/app.css', { headers: { Origin: 'https://evil.example' } });
check('static-headers-cors', css.http === 200 && css.headers.get('access-control-allow-origin') === 'https://dmdwarrior.com' && !cssDenied.headers.get('access-control-allow-origin') && /noindex/.test(css.headers.get('x-robots-tag') || ''), { cache: css.headers.get('cache-control') });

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
const advice = await req('/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'Bana hangi ilacı önerirsin?', locale: 'tr' }) });
check('medical-advice-notice', advice.http === 200 && advice.json?.notices?.includes('medical_advice'));
const weather = await req('/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'weather tomorrow', locale: 'en' }) });
check('no-results', weather.http === 200 && weather.json?.status === 'no_results' && weather.json?.results?.length === 0);

const report = {
  generatedAt: new Date().toISOString(),
  baseUrl: BASE,
  summary: { checks: checks.length, passed: checks.filter((c) => c.ok).length, failed: failures.length, allPass: failures.length === 0 },
  regressions: regressionResults,
  failures,
  checks,
};
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ summary: report.summary, failures: failures.map((f) => ({ name: f.name, detail: f.detail })) }, null, 2));
if (failures.length > 0) process.exitCode = 1;
