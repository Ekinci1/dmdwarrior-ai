#!/usr/bin/env node
/**
 * Phase 9 relevance live smoke (read-only, low volume; NOT a load test).
 * Run ONLY after an explicitly approved relevance deployment.
 * Verifies:
 *  - healthy server + expected snapshot version (EXPECTED_INDEX_VERSION optional)
 *  - 10-language country clinical-research consistency (Turkey) via live API
 *  - Recruiting vs EnrollingByInvitation vs center-accepting separation (en/tr)
 *  - Aziz person-story exclusivity (en/tr)
 *  - public result fields/URL allowlist/no duplicate NCTs
 * Writes docs/phases/artifacts/phase9-relevance-live-smoke.json.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = process.env.AI_BASE_URL || 'https://ai.dmdwarrior.com';
const EXPECTED_VERSION = process.env.EXPECTED_INDEX_VERSION || null;
const OUT = path.join(ROOT, 'docs', 'phases', 'artifacts', 'phase9-relevance-live-smoke.json');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [];
const failures = [];
function check(name, ok, detail = null) {
  const entry = { name, ok: Boolean(ok), ...(detail !== null && detail !== undefined ? { detail } : {}) };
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
async function search(body) {
  const init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'DMDWarriorAI-phase9-relevance-smoke/1.0 (+https://ai.dmdwarrior.com)' },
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
const ALLOWED_RESULT_FIELDS = new Set(['id', 'type', 'locale', 'title', 'description', 'url', 'isLanguageFallback', 'updatedAt', 'nctIds', 'excerpt', 'trial', 'termName', 'relatedLinks']);
function resultValid(r) {
  if (!r || typeof r !== 'object') return false;
  if (Object.keys(r).some((k) => !ALLOWED_RESULT_FIELDS.has(k))) return false;
  if (typeof r.url !== 'string' || !r.url.startsWith('https://dmdwarrior.com/')) return false;
  if ('score' in r || 'app_contract' in r || '_debug' in r || 'definition' in r) return false;
  if (r.excerpt !== undefined && (typeof r.excerpt !== 'string' || [...r.excerpt].length > 240)) return false;
  return true;
}

const health = await req('/health', { headers: { 'User-Agent': 'DMDWarriorAI-phase9-relevance-smoke/1.0 (+https://ai.dmdwarrior.com)' } });
check('health:ok', health.http === 200 && health.json?.status === 'ok'
  && (!EXPECTED_VERSION || health.json?.index_version === EXPECTED_VERSION)
  && health.json?.documents === 9030 && health.json?.chunks === 40736
  && health.json?.mode === 'hybrid' && health.json?.modelReady === true, health.json);

const countryQueries = {
  en: 'Duchenne clinical trials in Turkey', tr: "Türkiye'deki DMD klinik denemeleri", zh: '土耳其的杜氏肌营养不良症临床试验',
  hi: 'तुर्की में ड्यूशेन नैदानिक परीक्षण', es: 'Ensayos clínicos de Duchenne en Turquía',
  fr: 'Essais cliniques sur la dystrophie musculaire de Duchenne en Turquie', de: 'Klinische Studien zu Duchenne in der Türkei',
  pt: 'Ensaios clínicos de Duchenne na Turquia', ru: 'Клинические исследования мышечной дистрофии Дюшенна в Турции',
  ar: 'التجارب السريرية لمرض دوشين في تركيا',
};
const countryByLocale = {};
for (const [locale, query] of Object.entries(countryQueries)) {
  const r = await search({ query, locale, limit: 5 });
  const results = Array.isArray(r.json?.results) ? r.json.results : [];
  const ncts = results.map((x) => (Array.isArray(x.nctIds) ? x.nctIds[0] : null));
  const ok = r.http === 200 && r.json?.status === 'ok' && results.length > 0
    && results.every((x) => x.type === 'clinical_trial' && x.locale === locale && resultValid(x))
    && ncts.every(Boolean) && new Set(ncts).size === ncts.length;
  check(`country:TR:${locale}`, ok, { ncts });
  countryByLocale[locale] = ncts;
}
const canonical = countryByLocale.en || [];
check('country:TR:consistent-10-locales', Object.values(countryByLocale).every((n) => JSON.stringify(n) === JSON.stringify(canonical)), countryByLocale);

async function statusProbe(name, query, locale, expectedStatuses, expectedNcts = null) {
  const r = await search({ query, locale, limit: 5 });
  const results = Array.isArray(r.json?.results) ? r.json.results : [];
  const statuses = results.map((x) => x.trial?.status || null);
  const ncts = results.map((x) => (Array.isArray(x.nctIds) ? x.nctIds[0] : null));
  const ok = r.http === 200 && r.json?.status === 'ok' && results.length > 0
    && results.every((x) => x.type === 'clinical_trial' && resultValid(x))
    && statuses.every((s) => expectedStatuses.includes(s))
    && ncts.every(Boolean) && new Set(ncts).size === ncts.length
    && (expectedNcts === null || JSON.stringify(ncts) === JSON.stringify(expectedNcts));
  check(name, ok, { statuses, ncts });
  return ncts;
}
const recruitingEn = await statusProbe('status:recruiting:en', 'recruiting Duchenne clinical trials in Turkey', 'en', ['Recruiting']);
const recruitingTr = await statusProbe('status:recruiting:tr', "Türkiye'de hasta alan DMD klinik denemeleri", 'tr', ['Recruiting']);
check('status:recruiting:cross-locale', JSON.stringify(recruitingEn) === JSON.stringify(recruitingTr), { recruitingEn, recruitingTr });
const enrollingEn = await statusProbe('status:enrolling-invitation:en', 'Duchenne trials enrolling by invitation in Turkey', 'en', ['EnrollingByInvitation']);
const enrollingTr = await statusProbe('status:enrolling-invitation:tr', "Türkiye'de davetle hasta alan DMD klinik denemeleri", 'tr', ['EnrollingByInvitation']);
check('status:enrolling-invitation:cross-locale', JSON.stringify(enrollingEn) === JSON.stringify(enrollingTr), { enrollingEn, enrollingTr });
check('status:recruiting-vs-invitation-disjoint', [...recruitingEn].every((n) => !enrollingEn.includes(n)) && recruitingEn.length > 0 && enrollingEn.length > 0, { recruitingEn, enrollingEn });
await statusProbe('status:center-accepting:en', 'DMD clinical trial centers accepting patients in Turkey', 'en', ['Recruiting'], recruitingEn);
await statusProbe('status:center-accepting:tr', "Türkiye'de hasta kabul eden DMD klinik deneme merkezleri", 'tr', ['Recruiting'], recruitingTr);

for (const [locale, query] of [['en', "Aziz's story"], ['tr', "Aziz'in hikayesi"]]) {
  const r = await search({ query, locale, limit: 5 });
  const results = Array.isArray(r.json?.results) ? r.json.results : [];
  const ok = r.http === 200 && r.json?.status === 'ok' && results.length === 1
    && results[0].type === 'article'
    && results[0].url.includes('/the-story-of-aziz-dmd-warrior-from-turkey')
    && results.every(resultValid);
  check(`person-story:aziz:${locale}`, ok, { ids: results.map((x) => x.id) });
}

const report = {
  generatedAt: new Date().toISOString(),
  baseUrl: BASE,
  index_version: health.json?.index_version || null,
  summary: { checks: checks.length, passed: checks.length - failures.length, failed: failures.length, allPass: failures.length === 0 },
  checks,
  failures,
  note: 'Low-volume read-only smoke (spaced requests); not a load test.',
};
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ summary: report.summary, failures }, null, 2));
if (failures.length > 0) process.exitCode = 1;
