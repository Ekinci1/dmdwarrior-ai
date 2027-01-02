#!/usr/bin/env node
/**
 * Local search latency worker (isolated child process; NOT a live/staging load test).
 * Loads a snapshot via the runtime loader (no chunks.json parse) + offline E5 model
 * and measures sequential /api equivalent search latency for a fixed query set.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRuntimeSnapshot } from '../../src/indexer/snapshot.js';
import { E5Embedder } from '../../src/model/embedder.js';
import { SearchEngine } from '../../src/search/engine.js';

console.log = (...args) => console.error(...args);
console.warn = (...args) => console.error(...args);
const emit = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const round = (n, d = 1) => Number(Number(n).toFixed(d));
const percentile = (sorted, p) => {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
};
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const snapshotDir = path.resolve(arg('snapshot'));
const modelDir = path.resolve(arg('model-dir', path.join(ROOT, 'model-cache')));
const queryFile = path.resolve(arg('queries', path.join(ROOT, 'tests/retrieval/phase9-relevance-audit.jsonl')));
const maxQueries = Number(arg('max-queries', '120'));
const rounds = Number(arg('rounds', '2'));

const queries = [];
for (const line of (await readFile(queryFile, 'utf8')).split(/\r?\n/)) {
  if (!line.trim()) continue;
  const row = JSON.parse(line);
  if (row?.query && row?.locale) queries.push({ locale: row.locale, query: row.query, category: row.category || null });
  if (queries.length >= maxQueries) break;
}
const started = process.memoryUsage();
let peakRss = started.rss;
let peakHeap = started.heapUsed;
const timer = setInterval(() => {
  const m = process.memoryUsage();
  if (m.rss > peakRss) peakRss = m.rss;
  if (m.heapUsed > peakHeap) peakHeap = m.heapUsed;
}, 50);
if (typeof timer.unref === 'function') timer.unref();
const cpuStart = process.cpuUsage();
const t0 = performance.now();
const snap = await loadRuntimeSnapshot(snapshotDir);
const loadMs = performance.now() - t0;
const embedder = new E5Embedder({ modelDir });
const modelMs = await embedder.load();
const engine = new SearchEngine(snap, { embedder });
const warmStart = performance.now();
for (const q of queries.slice(0, 5)) await engine.search(q.query, { locale: q.locale, limit: 5 });
const warmMs = performance.now() - warmStart;

const latencies = [];
let ok = 0;
let noResults = 0;
let errors = 0;
for (let r = 0; r < rounds; r++) {
  for (const q of queries) {
    const qs = performance.now();
    try {
      const res = await engine.search(q.query, { locale: q.locale, limit: 5 });
      const ms = performance.now() - qs;
      latencies.push(ms);
      if (res.status === 'ok') ok++;
      else if (res.status === 'no_results') noResults++;
    } catch {
      errors++;
    }
  }
}
clearInterval(timer);
const end = process.memoryUsage();
peakRss = Math.max(peakRss, end.rss);
peakHeap = Math.max(peakHeap, end.heapUsed);
const cpu = process.cpuUsage(cpuStart);
const sorted = [...latencies].sort((a, b) => a - b);
emit({
  mode: 'latency',
  snapshot: snap.manifest.index_version || null,
  documents: snap.manifest.doc_count || snap.documents.length,
  chunks: snap.manifest.chunk_count || null,
  queries_per_round: queries.length,
  rounds,
  samples: latencies.length,
  ok,
  no_results: noResults,
  errors,
  load_ms: round(loadMs, 1),
  model_load_ms: round(modelMs, 1),
  warmup_ms: round(warmMs, 1),
  latency_ms: {
    mean: round(latencies.reduce((a, b) => a + b, 0) / Math.max(1, latencies.length), 2),
    p50: round(percentile(sorted, 50), 2),
    p95: round(percentile(sorted, 95), 2),
    p99: round(percentile(sorted, 99), 2),
    min: round(sorted[0] ?? 0, 2),
    max: round(sorted[sorted.length - 1] ?? 0, 2),
  },
  resources: {
    rss_start_mb: round(started.rss / 1048576, 1),
    rss_peak_mb: round(peakRss / 1048576, 1),
    rss_end_mb: round(end.rss / 1048576, 1),
    heap_peak_mb: round(peakHeap / 1048576, 1),
  },
  cpu: {
    user_ms: round(cpu.user / 1000, 1),
    system_ms: round(cpu.system / 1000, 1),
    total_ms: round((cpu.user + cpu.system) / 1000, 1),
  },
  total_ms: round(performance.now() - t0, 1),
});
