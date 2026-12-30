#!/usr/bin/env node
/**
 * Cold-start worker (spawned by run-benchmark.mjs in a fresh process).
 * Prints one JSON object with model/snapshot/engine load times, first query
 * latency, a few warm query latencies and memory/CPU usage.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSnapshot, resolveActiveSnapshot } from '../../src/indexer/snapshot.js';
import { E5Embedder } from '../../src/model/embedder.js';
import { SearchEngine } from '../../src/search/engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const modelDir = path.resolve(ROOT, process.env.MODEL_DIR || 'model-cache');
const indexRoot = path.resolve(ROOT, process.env.DATA_DIR || 'local-data', 'index');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

const noModel = process.argv.includes('--no-model');
const t0 = performance.now();
const cpu0 = process.cpuUsage();
let modelLoadMs = 0;
let embedder = null;
if (!noModel) {
  embedder = new E5Embedder({ modelDir });
  modelLoadMs = await embedder.load();
}
const tModel = performance.now();
const { dir } = await resolveActiveSnapshot(indexRoot);
const snapshot = await loadSnapshot(dir);
const tSnapshot = performance.now();
const engine = new SearchEngine(snapshot, { embedder });
const engineInitMs = performance.now() - tSnapshot;
const readyMs = performance.now() - t0;

const queries = (await readFile(path.resolve(ROOT, arg('queries', 'tests/retrieval/queries.jsonl')), 'utf8'))
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l))
  .slice(0, 12);

const latencies = [];
let firstQueryMs = null;
for (const q of queries) {
  const s = performance.now();
  await engine.search(q.query, { locale: q.locale, limit: 5, mode: 'hybrid' });
  const ms = performance.now() - s;
  if (firstQueryMs === null) firstQueryMs = ms;
  latencies.push(Number(ms.toFixed(3)));
}
const cpu = process.cpuUsage(cpu0);
const mem = process.memoryUsage();
const ru = process.resourceUsage();
const sorted = [...latencies].sort((a, b) => a - b);

console.log(JSON.stringify({
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  mode: noModel ? 'lexical-only' : 'hybrid',
  snapshot: dir,
  index_version: snapshot.manifest.index_version,
  modelLoadMs: Number(modelLoadMs.toFixed(1)),
  snapshotLoadMs: Number((tSnapshot - tModel).toFixed(1)),
  engineInitMs: Number(engineInitMs.toFixed(1)),
  readyMs: Number(readyMs.toFixed(1)),
  firstQueryMs: Number(firstQueryMs.toFixed(2)),
  queryLatenciesMs: latencies,
  warmP50Ms: Number(percentile(sorted, 50).toFixed(2)),
  warmP95Ms: Number(percentile(sorted, 95).toFixed(2)),
  rssMB: Number((mem.rss / 1048576).toFixed(1)),
  maxRssMB: Number((ru.maxRSS / 1024).toFixed(1)),
  heapUsedMB: Number((mem.heapUsed / 1048576).toFixed(1)),
  externalMB: Number((mem.external / 1048576).toFixed(1)),
  cpuUserMs: Number((cpu.user / 1000).toFixed(1)),
  cpuSystemMs: Number((cpu.system / 1000).toFixed(1)),
}));
