#!/usr/bin/env node
/**
 * Phase 6 worker: measures production-path cold start (loadRuntimeSnapshot + E5 model),
 * first query and warm query latency in a fresh process. Run with --no-model for lexical fallback.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRuntime } from '../../src/server/runtime.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const noModel = process.argv.includes('--no-model');
const t0 = performance.now();
const runtime = await buildRuntime({
  env: {
    ...process.env,
    DATA_DIR: path.resolve(ROOT, process.env.DATA_DIR || 'local-data'),
    MODEL_DIR: path.resolve(ROOT, process.env.MODEL_DIR || 'model-cache'),
    MODEL_ENABLED: noModel ? 'false' : 'true',
    SEARCH_MODE: 'hybrid',
    RATE_LIMIT_MAX: '0',
  },
  rootDir: ROOT,
});
const readyMs = performance.now() - t0;

const queries = (await readFile(path.join(ROOT, 'tests', 'retrieval', 'queries.jsonl'), 'utf8'))
  .trim().split(/\r?\n/).map((line) => JSON.parse(line));
const sample = [];
for (let i = 0; i < queries.length && sample.length < 12; i += 15) sample.push(queries[i]);

const latencies = [];
let firstQueryMs = null;
for (const q of sample) {
  const start = performance.now();
  await runtime.engine.search(q.query, { locale: q.locale, limit: 5, mode: 'hybrid' });
  const ms = performance.now() - start;
  if (firstQueryMs === null) firstQueryMs = ms;
  latencies.push(ms);
}
const sorted = [...latencies].sort((a, b) => a - b);
const pct = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
const mem = process.memoryUsage();
const ru = process.resourceUsage();

console.log(JSON.stringify({
  node: process.version,
  mode: noModel ? 'lexical' : 'hybrid',
  modelReady: Boolean(runtime.embedder),
  indexVersion: runtime.snapshot.index_version,
  documents: runtime.snapshot.documents,
  chunks: runtime.snapshot.chunks,
  readyMs: Number(readyMs.toFixed(1)),
  firstQueryMs: Number(firstQueryMs.toFixed(2)),
  warmP50Ms: Number(pct(50).toFixed(2)),
  warmP95Ms: Number(pct(95).toFixed(2)),
  warmP99Ms: Number(pct(99).toFixed(2)),
  rssMB: Number((mem.rss / 1048576).toFixed(1)),
  maxRssMB: Number((ru.maxRSS / 1024).toFixed(1)),
  heapUsedMB: Number((mem.heapUsed / 1048576).toFixed(1)),
}));
