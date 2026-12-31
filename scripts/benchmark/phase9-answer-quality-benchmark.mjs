#!/usr/bin/env node
/**
 * Phase 9 answer-quality performance benchmark (local, offline, read-only).
 * Uses the runtime snapshot loader (same memory profile as the API server,
 * file-backed excerpts) and the real local snapshot + dev query set.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveActiveSnapshot, loadRuntimeSnapshot } from '../../src/indexer/snapshot.js';
import { E5Embedder } from '../../src/model/embedder.js';
import { SearchEngine, DEFAULT_SEARCH_OPTIONS } from '../../src/search/engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const DATA_DIR = path.resolve(ROOT, arg('data-dir', process.env.DATA_DIR || 'local-data'));
const MODEL_DIR = path.resolve(ROOT, arg('model-dir', process.env.MODEL_DIR || 'model-cache'));
const QUERY_FILE = path.resolve(ROOT, arg('queries', 'tests/retrieval/phase9-answer-quality-queries.jsonl'));
const OUT = path.resolve(ROOT, arg('out', 'local-data/benchmark/phase9-answer-quality-benchmark.json'));

const queries = (await readFile(QUERY_FILE, 'utf8')).trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
const { dir, active } = await resolveActiveSnapshot(path.join(DATA_DIR, 'index'));
const snapshot = await loadRuntimeSnapshot(dir);
const embedder = new E5Embedder({ modelDir: MODEL_DIR });
await embedder.load();
const engine = new SearchEngine(snapshot, { embedder, options: { ...DEFAULT_SEARCH_OPTIONS } });
await engine.search('warm-up query', { locale: 'en', limit: 5 });

const rssStartMb = Math.round(process.memoryUsage().rss / 1048576);
let rssPeakMb = rssStartMb;
const sampler = setInterval(() => {
  const rss = Math.round(process.memoryUsage().rss / 1048576);
  if (rss > rssPeakMb) rssPeakMb = rss;
}, 25);
sampler.unref();
const latencies = [];
const tAll = performance.now();
for (const q of queries) {
  const t0 = performance.now();
  const res = await engine.search(q.query, { locale: q.locale, limit: 5, mode: 'hybrid' });
  latencies.push(performance.now() - t0);
  if (!['ok', 'no_results'].includes(res.status)) throw new Error(`Unexpected search status for ${q.query_id}: ${res.status}`);
  const rss = Math.round(process.memoryUsage().rss / 1048576);
  if (rss > rssPeakMb) rssPeakMb = rss;
}
clearInterval(sampler);
const elapsedMs = performance.now() - tAll;
const sorted = [...latencies].sort((a, b) => a - b);
const pct = (p) => (sorted.length ? +sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)].toFixed(2) : null);
const memEnd = process.memoryUsage();
const report = {
  generatedAt: new Date().toISOString(),
  index_version: active.index_version,
  snapshot_dir: path.relative(ROOT, dir).replaceAll('\\', '/'),
  loader: 'loadRuntimeSnapshot (file-backed excerpts; server memory profile)',
  query_file: path.relative(ROOT, QUERY_FILE).replaceAll('\\', '/'),
  queries: queries.length,
  warm: true,
  elapsed_ms: +elapsedMs.toFixed(1),
  latency_ms: {
    min: sorted.length ? +sorted[0].toFixed(2) : null,
    p50: pct(0.5),
    p95: pct(0.95),
    p99: pct(0.99),
    max: sorted.length ? +sorted[sorted.length - 1].toFixed(2) : null,
    mean: sorted.length ? +(sorted.reduce((a, b) => a + b, 0) / sorted.length).toFixed(2) : null,
  },
  rss_mb: {
    start: rssStartMb,
    peak: rssPeakMb,
    end: Math.round(memEnd.rss / 1048576),
    heap_used_end: Math.round(memEnd.heapUsed / 1048576),
    external_end: Math.round(memEnd.external / 1048576),
  },
};
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(report, null, 2));
