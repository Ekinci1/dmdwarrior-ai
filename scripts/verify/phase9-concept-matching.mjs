#!/usr/bin/env node
/**
 * Phase 9 concept-matching evaluation (local, offline, deterministic).
 *
 * Runs the frozen dev / independent holdout concept query sets against the real
 * local snapshot + offline E5 model in hybrid mode.
 *
 * Metrics:
 *  - P@1 / P@3 / P@5 (single-source: any expected in top K;
 *    multi-source: ALL expected sources in top K)
 *  - no_results pass rate for irrelevant queries
 *  - false positives (unexpected result IDs outside expected/allowed related)
 *  - excerpt safety counters (length/sentence/question-like; full passage audit
 *    remains in phase9-answer-quality)
 *  - per-locale and per-category breakdowns
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveActiveSnapshot, loadRuntimeSnapshot } from '../../src/indexer/snapshot.js';
import { E5Embedder } from '../../src/model/embedder.js';
import { SearchEngine, DEFAULT_SEARCH_OPTIONS } from '../../src/search/engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const DATA_DIR = path.resolve(ROOT, arg('data-dir', process.env.DATA_DIR || 'local-data'));
const MODEL_DIR = path.resolve(ROOT, arg('model-dir', process.env.MODEL_DIR || 'model-cache'));
const QUERY_FILE = path.resolve(ROOT, arg('queries', 'tests/retrieval/phase9-concept-queries.jsonl'));
const ARTIFACT = path.resolve(ROOT, arg('artifact', 'docs/phases/artifacts/phase9-concept-matching.json'));
const SHOW_FAILURES = flag('show-failures');

const queries = (await readFile(QUERY_FILE, 'utf8')).trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
const { dir, active } = await resolveActiveSnapshot(path.join(DATA_DIR, 'index'));
const snapshot = await loadRuntimeSnapshot(dir);
const embedder = new E5Embedder({ modelDir: MODEL_DIR });
await embedder.load();
const engine = new SearchEngine(snapshot, { embedder, options: { ...DEFAULT_SEARCH_OPTIONS } });
await engine.search('warm-up query', { locale: 'en', limit: 5 });

function inTopK(ids, expected, k) {
  if (expected.length === 0) return ids.length === 0;
  const topIds = ids.slice(0, k);
  if (expected.length > 1) return expected.every((id) => topIds.includes(id));
  return expected.some((id) => topIds.includes(id));
}

const rows = [];
const latencies = [];
const rssStartMb = Math.round(process.memoryUsage().rss / 1048576);
let rssPeakMb = rssStartMb;
const sampler = setInterval(() => {
  const rss = Math.round(process.memoryUsage().rss / 1048576);
  if (rss > rssPeakMb) rssPeakMb = rss;
}, 25);
sampler.unref();

for (const q of queries) {
  const t0 = performance.now();
  const res = await engine.search(q.query, { locale: q.locale, limit: 5, mode: 'hybrid' });
  const ms = performance.now() - t0;
  latencies.push(ms);
  const results = (res.results || []).map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
    excerpt: r.excerpt || null,
    excerptLength: r.excerpt ? [...r.excerpt].length : 0,
    excerptQuestionLike: Boolean(r.excerpt && /\?\s*$/.test(r.excerpt)),
  }));
  const expected = q.expected_doc_ids || [];
  const allowed = q.allowed_related_doc_ids || [];
  const allowedSet = new Set([...expected, ...allowed]);
  const ids = results.map((r) => r.id);
  const unexpected = ids.filter((id) => !allowedSet.has(id));
  const top1 = expected.length === 0 ? ids.length === 0 : expected.includes(ids[0]);
  const p3 = inTopK(ids, expected, 3);
  const p5 = inTopK(ids, expected, 5);
  const noResultsExpected = q.expected_behavior === 'no_results';
  const pass = noResultsExpected ? ids.length === 0 : (top1 && p3);
  rows.push({
    query_id: q.query_id,
    locale: q.locale,
    category: q.category,
    query: q.query,
    expected_behavior: q.expected_behavior,
    expected: expected,
    allowed_related: allowed,
    status: res.status,
    results: ids,
    top1,
    p3,
    p5,
    pass,
    unexpected,
    false_positives: unexpected.length,
    excerpt_count: results.filter((r) => r.excerpt).length,
    bad_excerpts: results.filter((r) => r.excerpt && (r.excerptLength > 240 || r.excerptQuestionLike)).length,
    latency_ms: +ms.toFixed(2),
  });
}
clearInterval(sampler);

const byGroup = (key) => {
  const groups = new Map();
  for (const r of rows) {
    const k = r[key];
    if (!groups.has(k)) groups.set(k, { key: k, count: 0, top1: 0, p3: 0, p5: 0, pass: 0, noResultsExpected: 0, noResultsPass: 0, fpQueries: 0, fpCount: 0, excerptCount: 0, badExcerpts: 0 });
    const g = groups.get(k);
    g.count++;
    g.top1 += r.top1 ? 1 : 0;
    g.p3 += r.p3 ? 1 : 0;
    g.p5 += r.p5 ? 1 : 0;
    g.pass += r.pass ? 1 : 0;
    if (r.expected_behavior === 'no_results') {
      g.noResultsExpected++;
      if (r.results.length === 0) g.noResultsPass++;
    }
    g.fpQueries += r.false_positives > 0 ? 1 : 0;
    g.fpCount += r.false_positives;
    g.excerptCount += r.excerpt_count;
    g.badExcerpts += r.bad_excerpts;
  }
  return [...groups.values()].map((g) => ({
    ...g,
    p1Rate: +(g.top1 / g.count).toFixed(4),
    p3Rate: +(g.p3 / g.count).toFixed(4),
    p5Rate: +(g.p5 / g.count).toFixed(4),
    passRate: +(g.pass / g.count).toFixed(4),
    noResultsRate: g.noResultsExpected ? +(g.noResultsPass / g.noResultsExpected).toFixed(4) : null,
    fpQueryRate: +(g.fpQueries / g.count).toFixed(4),
  })).sort((a, b) => String(a.key).localeCompare(String(b.key)));
};

const sorted = [...latencies].sort((a, b) => a - b);
const pct = (p) => (sorted.length ? +sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)].toFixed(2) : null);
const overlap = typeof engine.conceptCacheStats === 'function' ? engine.conceptCacheStats() : null;
const report = {
  generatedAt: new Date().toISOString(),
  index_version: active.index_version,
  query_file: path.relative(ROOT, QUERY_FILE).replaceAll('\\', '/'),
  queries: rows.length,
  summary: { rows: rows.length, top1: rows.filter((r) => r.top1).length, p3: rows.filter((r) => r.p3).length, p5: rows.filter((r) => r.p5).length, pass: rows.filter((r) => r.pass).length, fpQueries: rows.filter((r) => r.false_positives > 0).length, fpCount: rows.reduce((n, r) => n + r.false_positives, 0), badExcerpts: rows.reduce((n, r) => n + r.bad_excerpts, 0) },
  byLocale: byGroup('locale'),
  byCategory: byGroup('category'),
  latency_ms: { min: sorted.length ? +sorted[0].toFixed(2) : null, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), max: sorted.length ? +sorted[sorted.length - 1].toFixed(2) : null, mean: sorted.length ? +(sorted.reduce((a, b) => a + b, 0) / sorted.length).toFixed(2) : null },
  rss_mb: { start: rssStartMb, peak: rssPeakMb, end: Math.round(process.memoryUsage().rss / 1048576) },
  concept_cache: overlap,
  rows,
};
await mkdir(path.dirname(ARTIFACT), { recursive: true });
await writeFile(ARTIFACT, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({
  generatedAt: report.generatedAt,
  queries: report.queries,
  summary: report.summary,
  p1Rate: +(report.summary.top1 / report.queries).toFixed(4),
  p3Rate: +(report.summary.p3 / report.queries).toFixed(4),
  p5Rate: +(report.summary.p5 / report.queries).toFixed(4),
  passRate: +(report.summary.pass / report.queries).toFixed(4),
  byLocale: report.byLocale.map((g) => ({ locale: g.key, p1: g.p1Rate, p3: g.p3Rate, p5: g.p5Rate, noResults: g.noResultsRate, fpQueries: g.fpQueries, badExcerpts: g.badExcerpts })),
  byCategory: report.byCategory.map((g) => ({ category: g.key, p1: g.p1Rate, p3: g.p3Rate, p5: g.p5Rate, noResults: g.noResultsRate, fpQueries: g.fpQueries })),
  latency_ms: report.latency_ms,
  rss_mb: report.rss_mb,
  failures: SHOW_FAILURES ? rows.filter((r) => !r.pass).map((r) => ({ query_id: r.query_id, query: r.query, expected: r.expected, results: r.results, false_positives: r.false_positives, top1: r.top1, p3: r.p3 })) : undefined,
}, null, 2));
