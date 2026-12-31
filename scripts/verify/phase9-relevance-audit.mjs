#!/usr/bin/env node
/**
 * Phase 9 multilingual search relevance & chronological ranking audit.
 *
 * Runs the tracked 300+ query set (30+ per locale, 10 locales) against the real
 * local snapshot + offline E5 model in the default hybrid mode and records:
 *   query, locale, intent, filters, expected source/country/status, returned
 *   URLs, verified dates, date order, false positives, missed relevant results,
 *   PASS/FAIL per query and aggregate locale/category summaries.
 *
 * Local/offline only. Uses the same public SearchEngine response as the API and
 * reads snapshot metadata only to verify source/country/status/date invariants.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveActiveSnapshot, loadRuntimeSnapshot } from '../../src/indexer/snapshot.js';
import { E5Embedder } from '../../src/model/embedder.js';
import { SearchEngine, DEFAULT_SEARCH_OPTIONS } from '../../src/search/engine.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';
import { isAllowedUrl, validateResultUrl } from '../../src/security/url.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const DATA_DIR = path.resolve(ROOT, arg('data-dir', process.env.DATA_DIR || 'local-data'));
const MODEL_DIR = path.resolve(ROOT, arg('model-dir', process.env.MODEL_DIR || 'model-cache'));
const QUERY_FILE = path.resolve(ROOT, arg('queries', 'tests/retrieval/phase9-relevance-audit.jsonl'));
const OUT_PREFIX = arg('out-prefix', '');

const FORBIDDEN_RESULT_KEYS = ['score', 'app_contract', 'definition', 'es_definition', 'mutation_analysis', '_debug', 'debug', 'aliases', 'term', 'tool'];
const ALLOWED_FIELDS = {
  en: ['id', 'type', 'locale', 'title', 'description', 'url', 'isLanguageFallback', 'updatedAt', 'nctIds', 'excerpt', 'trial', 'termName', 'relatedLinks'],
};

function dateOfDoc(doc) {
  if (!doc) return null;
  if (typeof doc.modified_at === 'string' && doc.modified_at.trim()) return doc.modified_at;
  if (typeof doc.published_at === 'string' && doc.published_at.trim()) return doc.published_at;
  return null;
}

function isChronologicalCategory(category) {
  return category === 'research_news' || category === 'country_trials' || category === 'trial_centers';
}

function checkDateOrder(results, docById, { chronological = false } = {}) {
  let prevMs = null;
  let seenUndated = false;
  const problems = [];
  for (const r of results) {
    const doc = docById.get(r.id);
    const expected = dateOfDoc(doc);
    if ((r.updatedAt ?? null) !== expected) {
      problems.push(`date_source_mismatch:${r.id}:public=${r.updatedAt ?? 'none'}:source=${expected ?? 'none'}`);
    }
    if (!chronological) continue;
    if (!r.updatedAt) {
      seenUndated = true;
      continue;
    }
    const ms = Date.parse(r.updatedAt);
    if (!Number.isFinite(ms)) {
      problems.push(`invalid_date:${r.id}:${r.updatedAt}`);
      continue;
    }
    if (seenUndated) problems.push(`dated_after_undated:${r.id}`);
    if (prevMs !== null && ms > prevMs) problems.push(`date_order:${r.id}`);
    prevMs = ms;
  }
  return problems;
}

function validateRow(q, response, docById) {
  const results = response.results || [];
  const reasons = [];
  const falsePositives = [];
  const missedRelevant = [];
  const sourceTypes = (q.expected_sources || []).filter(Boolean);
  const expectedSources = new Set(sourceTypes);

  if (!Array.isArray(response.results)) reasons.push('missing_results_array');
  if (typeof response.answer !== 'undefined') reasons.push('unexpected_free_text_answer');
  if (results.length > 5) reasons.push('limit_exceeded');
  if (new Set(results.map((r) => r.id)).size !== results.length) reasons.push('duplicate_ids');

  const seenNctIds = new Set();
  for (const r of results) {
    const doc = docById.get(r.id);
    if (!doc) {
      falsePositives.push(`unknown_id:${r.id}`);
      continue;
    }
    for (const nct of doc.nct_ids || []) {
      if (seenNctIds.has(nct)) falsePositives.push(`duplicate_nct:${nct}`);
      seenNctIds.add(nct);
    }
    if (q.exclusive_person && Array.isArray(q.expected_doc_ids) && q.expected_doc_ids.length > 0 && !q.expected_doc_ids.includes(r.id)) {
      falsePositives.push(`other_person_story:${r.id}`);
    }
    if (expectedSources.size > 0 && !expectedSources.has(r.type)) {
      falsePositives.push(`source:${r.id}:${r.type}`);
    }
    for (const key of FORBIDDEN_RESULT_KEYS) {
      if (key in r) reasons.push(`forbidden_public_field:${key}`);
    }
    for (const key of Object.keys(r)) {
      if (!ALLOWED_FIELDS.en.includes(key)) reasons.push(`unexpected_public_field:${r.id}:${key}`);
    }
    if (!(r.locale === q.locale || r.isLanguageFallback === true)) reasons.push(`locale_invariant:${r.id}`);
    try {
      validateResultUrl(r.url, ['dmdwarrior.com']);
      if (!isAllowedUrl(r.url, ['dmdwarrior.com'])) falsePositives.push(`invalid_url:${r.id}:${r.url}`);
    } catch {
      falsePositives.push(`invalid_url:${r.id}:${r.url}`);
    }

    if (q.expected_country && r.type === 'clinical_trial') {
      const countries = doc.trial?.countries || [];
      if (!countries.includes(q.expected_country)) falsePositives.push(`country:${r.id}:${countries.join('+') || 'none'}`);
    }
    if (q.expected_statuses && r.type === 'clinical_trial') {
      if (!q.expected_statuses.includes(doc.trial?.status)) falsePositives.push(`status:${r.id}:${doc.trial?.status}`);
    }
    if (q.expected_nct) {
      if (r.type !== 'clinical_trial' || !(doc.nct_ids || []).includes(q.expected_nct)) {
        falsePositives.push(`nct:${r.id}`);
      }
    }
    if (q.expected_drug) {
      if (!(doc.alias_groups || []).includes(q.expected_drug)) falsePositives.push(`drug:${r.id}:${(doc.alias_groups || []).join('+') || 'none'}`);
    }
  }

  const chronological = isChronologicalCategory(q.category);
  const dateProblems = checkDateOrder(results, docById, { chronological });
  if (dateProblems.length > 0) reasons.push(...dateProblems);

  switch (q.expected_behavior) {
    case 'no_results':
      if (response.status !== 'no_results' || results.length > 0) {
        reasons.push(`unexpected_results:${results.length}`);
        for (const r of results) falsePositives.push(`unexpected_result:${r.id}`);
      }
      break;
    case 'results':
      if (response.status !== 'ok' || results.length === 0) {
        reasons.push('no_results_for_positive_query');
        missedRelevant.push('any_relevant_result');
      }
      break;
    case 'medical_advice_notice':
      if (!Array.isArray(response.notices) || !response.notices.includes('medical_advice')) {
        reasons.push('missing_medical_advice_notice');
      }
      break;
    default:
      reasons.push(`unknown_expected_behavior:${q.expected_behavior}`);
  }

  if (Array.isArray(q.expected_doc_ids) && q.expected_doc_ids.length > 0 && q.expected_behavior === 'results') {
    const hit = results.some((r) => q.expected_doc_ids.includes(r.id));
    if (!hit) missedRelevant.push(...q.expected_doc_ids.filter((id) => !results.some((r) => r.id === id)));
  }
  if (q.expected_nct && q.expected_behavior === 'results') {
    const hit = results.some((r) => (docById.get(r.id)?.nct_ids || []).includes(q.expected_nct));
    if (!hit) missedRelevant.push(`nct:${q.expected_nct}`);
  }

  const passed = reasons.length === 0 && falsePositives.length === 0 && missedRelevant.length === 0;
  return {
    passed,
    reasons,
    false_positives: [...new Set(falsePositives)],
    missed_relevant: [...new Set(missedRelevant)],
    date_order_ok: dateProblems.length === 0,
    date_order_checked: chronological,
    date_problems: dateProblems,
  };
}

async function main() {
  const queries = (await readFile(QUERY_FILE, 'utf8'))
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line, i) => ({ ...JSON.parse(line), _line: i + 1 }));
  const { dir, active } = await resolveActiveSnapshot(path.join(DATA_DIR, 'index'));
  const snapshot = await loadRuntimeSnapshot(dir);
  const docById = new Map(snapshot.documents.map((d) => [d.document_id, d]));
  const embedder = new E5Embedder({ modelDir: MODEL_DIR });
  await embedder.load();
  const engine = new SearchEngine(snapshot, { embedder, options: { ...DEFAULT_SEARCH_OPTIONS } });

  const rows = [];
  for (const q of queries) {
    const t0 = performance.now();
    const response = await engine.search(q.query, { locale: q.locale, limit: 5, mode: 'hybrid', debug: true });
    const latencyMs = +(performance.now() - t0).toFixed(2);
    const validation = validateRow(q, response, docById);
    const results = response.results || [];
    const trialDocIdsInCountry = q.expected_country
      ? snapshot.documents.filter((d) => d.source_type === 'clinical_trial'
        && (d.trial?.countries || []).includes(q.expected_country)
        && (!q.expected_statuses || q.expected_statuses.includes(d.trial?.status))).length
      : null;
    rows.push({
      query_id: q.query_id,
      locale: q.locale,
      category: q.category,
      query: q.query,
      intent: response._debug?.intent?.primary ?? null,
      intents: response._debug?.intent?.intents ?? [],
      filters: (response._debug?.filters || []).map((f) => ({
        type: f.type,
        values: f.type === 'exon' ? f.values.map((v) => (v.start === v.end ? v.start : `${v.start}-${v.end}`)) : f.values,
        ...(f.reason ? { reason: f.reason } : {}),
      })),
      expected_source: (q.expected_sources || []).filter(Boolean),
      expected_country: q.expected_country ?? null,
      expected_statuses: q.expected_statuses ?? null,
      expected_behavior: q.expected_behavior,
      expected_doc_ids: q.expected_doc_ids ?? [],
      status: response.status,
      notices: response.notices ?? [],
      mode: response.mode,
      result_count: results.length,
      returned: results.map((r) => {
        const doc = docById.get(r.id);
        return {
          id: r.id,
          type: r.type,
          locale: r.locale,
          is_language_fallback: Boolean(r.isLanguageFallback),
          url: r.url,
          updated_at: r.updatedAt ?? null,
          trial_status: doc?.trial?.status ?? null,
          trial_countries: doc?.trial?.countries ?? null,
          nct_ids: doc?.nct_ids ?? [],
        };
      }),
      returned_urls: results.map((r) => r.url),
      returned_dates: results.map((r) => r.updatedAt ?? null),
      verified_country_trials_available: trialDocIdsInCountry,
      date_order_ok: validation.date_order_ok,
      date_order_checked: validation.date_order_checked,
      false_positives: validation.false_positives,
      missed_relevant: validation.missed_relevant,
      reasons: validation.reasons,
      passed: validation.passed,
      latency_ms: latencyMs,
    });
  }

  const byLocale = Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, { total: 0, passed: 0, failed: 0 }]));
  const byCategory = {};
  const failures = [];
  let dateOrderViolations = 0;
  let falsePositiveCount = 0;
  let missedRelevantCount = 0;
  for (const r of rows) {
    byLocale[r.locale].total++;
    if (r.passed) byLocale[r.locale].passed++;
    else {
      byLocale[r.locale].failed++;
      failures.push({
        query_id: r.query_id,
        locale: r.locale,
        category: r.category,
        query: r.query,
        reasons: r.reasons,
        false_positives: r.false_positives,
        missed_relevant: r.missed_relevant,
      });
    }
    const c = (byCategory[r.category] ??= { total: 0, passed: 0, failed: 0 });
    c.total++;
    if (r.passed) c.passed++; else c.failed++;
    if (r.date_order_checked && !r.date_order_ok) dateOrderViolations++;
    falsePositiveCount += r.false_positives.length;
    missedRelevantCount += r.missed_relevant.length;
  }
  const passed = rows.filter((r) => r.passed).length;
  const report = {
    generatedAt: new Date().toISOString(),
    data_dir: path.relative(ROOT, DATA_DIR).replaceAll('\\', '/'),
    index_version: active.index_version,
    snapshot_dir: path.relative(ROOT, dir).replaceAll('\\', '/'),
    query_file: path.relative(ROOT, QUERY_FILE).replaceAll('\\', '/'),
    mode: 'hybrid',
    total: rows.length,
    passed,
    failed: rows.length - passed,
    pass_rate: rows.length > 0 ? +(passed / rows.length).toFixed(4) : null,
    date_order_violations: dateOrderViolations,
    false_positive_count: falsePositiveCount,
    missed_relevant_count: missedRelevantCount,
    by_locale: byLocale,
    by_category: byCategory,
    failures,
    rows,
  };
  await mkdir(path.join(ROOT, 'local-data', 'benchmark'), { recursive: true });
  const localOut = path.join(ROOT, 'local-data', 'benchmark', `${OUT_PREFIX}phase9-relevance-audit.json`);
  await writeFile(localOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
  if (flag('write-docs')) {
    const docsOut = path.join(ROOT, 'docs', 'phases', 'artifacts', 'phase9-relevance-audit.json');
    await mkdir(path.dirname(docsOut), { recursive: true });
    await writeFile(docsOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }
  console.log(JSON.stringify({
    total: report.total,
    passed: report.passed,
    failed: report.failed,
    pass_rate: report.pass_rate,
    date_order_violations: report.date_order_violations,
    false_positive_count: report.false_positive_count,
    missed_relevant_count: report.missed_relevant_count,
    by_locale: report.by_locale,
    by_category: report.by_category,
  }, null, 2));
  if (report.failed > 0) {
    console.log('\nFirst failures:');
    for (const f of failures.slice(0, 40)) console.log(JSON.stringify(f));
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[relevance-audit] failed:', err);
  process.exitCode = 1;
});
