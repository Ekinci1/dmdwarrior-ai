#!/usr/bin/env node
/**
 * Reproducible Phase 1 benchmark (local machine only):
 *  - cold start in fresh child processes (model + snapshot + first query)
 *  - warm hybrid latency (p50/p95/p99), memory, CPU
 *  - concurrency 1 / 5 / 10 (timeout, error, queue behavior)
 *  - lexical-only and model-failure fallback measurements
 *  - model / snapshot / vector sizes and a clearly-labeled 10k-chunk projection
 *
 * Output: local-data/benchmark/benchmark-raw.json (+ docs artifact with --write-docs)
 */
import { execFile } from 'node:child_process';
import { readFile, readdir, stat, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadSnapshot, resolveActiveSnapshot } from '../../src/indexer/snapshot.js';
import { E5Embedder } from '../../src/model/embedder.js';
import { SearchEngine, DEFAULT_SEARCH_OPTIONS } from '../../src/search/engine.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MODEL_DIR = path.resolve(ROOT, process.env.MODEL_DIR || 'model-cache');
const INDEX_ROOT = path.resolve(ROOT, process.env.DATA_DIR || 'local-data', 'index');

function flag(name) { return process.argv.includes(`--${name}`); }
function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[Math.max(0, idx)];
}
function median(values) {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return null;
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
const round = (n, d = 2) => (n === null || n === undefined ? null : Number(Number(n).toFixed(d)));
const mb = (bytes) => Number((bytes / 1048576).toFixed(2));

async function dirSize(dir) {
  let total = 0;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirSize(p);
    else total += (await stat(p)).size;
  }
  return total;
}

function summarizeLatencies(latencies, errors = [], timeouts = []) {
  const sorted = [...latencies].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    samples: sorted.length,
    errors: errors.length,
    timeouts: timeouts.length,
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    mean: sorted.length ? round(sum / sorted.length) : null,
    min: sorted.length ? round(sorted[0]) : null,
    max: sorted.length ? round(sorted[sorted.length - 1]) : null,
  };
}

async function runPool(engine, queries, { mode = 'hybrid', concurrency = 1, passes = 1, timeoutMs = 5000, limit = 5 } = {}) {
  const tasks = [];
  for (let p = 0; p < passes; p++) for (const q of queries) tasks.push(q);
  let next = 0;
  const latencies = [];
  const errors = [];
  const timeouts = [];
  const modes = {};
  let modelFallbacks = 0;
  const cpu0 = process.cpuUsage();
  const mem0 = process.memoryUsage();
  const wallStart = performance.now();
  const worker = async () => {
    for (;;) {
      const idx = next++;
      if (idx >= tasks.length) return;
      const q = tasks[idx];
      const t0 = performance.now();
      try {
        const result = await Promise.race([
          engine.search(q.query, { locale: q.locale, limit, mode }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs)),
        ]);
        latencies.push(performance.now() - t0);
        modes[result.mode] = (modes[result.mode] || 0) + 1;
        if (result.modelFallback) modelFallbacks++;
      } catch (err) {
        const ms = performance.now() - t0;
        if (String(err.message).includes('timeout')) timeouts.push(ms);
        else errors.push(String(err.message));
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const wallMs = performance.now() - wallStart;
  const cpu = process.cpuUsage(cpu0);
  const mem1 = process.memoryUsage();
  const ru = process.resourceUsage();
  return {
    mode,
    concurrency,
    passes,
    totalQueries: tasks.length,
    completed: latencies.length,
    wallMs: round(wallMs),
    throughputQps: round((latencies.length / wallMs) * 1000),
    latencyMs: summarizeLatencies(latencies, errors, timeouts),
    responseModes: modes,
    modelFallbacks,
    errors: errors.slice(0, 5),
    timeoutCount: timeouts.length,
    cpuUserMs: round(cpu.user / 1000, 1),
    cpuSystemMs: round(cpu.system / 1000, 1),
    rssBeforeMB: round(mem0.rss / 1048576, 1),
    rssAfterMB: round(mem1.rss / 1048576, 1),
    heapUsedAfterMB: round(mem1.heapUsed / 1048576, 1),
    maxRssMB: round(ru.maxRSS / 1024, 1),
    queueNote: concurrency > 1 ? 'Node.js single process; concurrent searches share one ONNX session and queue on the event loop.' : null,
  };
}

async function main() {
  const startedPerf = performance.now();
  const queriesPath = path.resolve(ROOT, 'tests/retrieval/queries.jsonl');
  const queries = (await readFile(queriesPath, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));

  // Environment snapshot
  const cpus = os.cpus();
  const environment = {
    os: `${os.type()} ${os.release()} (${os.platform()} ${os.arch()})`,
    machine: process.env.PROCESSOR_IDENTIFIER || cpus[0]?.model || 'unknown',
    cpuModel: cpus[0]?.model,
    logicalCpus: cpus.length,
    totalMemGB: round(os.totalmem() / 1073741824, 2),
    freeMemGBAtStart: round(os.freemem() / 1073741824, 2),
    node: process.version,
    v8: process.versions.v8,
    concurrentProcessesNote: 'Measurements taken on the local development machine; other user applications may be running.',
  };

  // Snapshot + model info
  const { dir: snapshotDir, active } = await resolveActiveSnapshot(INDEX_ROOT);
  const snapshotInfo = JSON.parse(await readFile(path.join(snapshotDir, 'manifest.json'), 'utf8'));
  let modelManifest = null;
  try { modelManifest = JSON.parse(await readFile(path.join(MODEL_DIR, 'model-manifest.json'), 'utf8')); } catch { /* optional */ }
  const modelCacheBytes = await dirSize(MODEL_DIR);
  const sizes = {
    modelCacheBytes,
    modelCacheMB: mb(modelCacheBytes),
    modelManifestTotalBytes: modelManifest?.totalBytes ?? null,
    snapshot: {
      totalBytes: snapshotInfo.files['documents.json'].bytes + snapshotInfo.files['chunks.json'].bytes + snapshotInfo.files['vectors.f32'].bytes + (await stat(path.join(snapshotDir, 'manifest.json'))).size,
      documentsJsonBytes: snapshotInfo.files['documents.json'].bytes,
      chunksJsonBytes: snapshotInfo.files['chunks.json'].bytes,
      vectorsF32Bytes: snapshotInfo.files['vectors.f32'].bytes,
    },
    projection10kChunks: {
      label: 'PROJECTION ONLY — not a measured full-site index',
      vectorBytes: 10_000 * snapshotInfo.embedding_dim * 4,
      vectorMB: mb(10_000 * snapshotInfo.embedding_dim * 4),
      chunkMetadataEstimateBytes: Math.round((snapshotInfo.files['chunks.json'].bytes / snapshotInfo.chunk_count) * 10_000),
      documentMetadataEstimateBytes: Math.round((snapshotInfo.files['documents.json'].bytes / snapshotInfo.doc_count) * (10_000 / (snapshotInfo.chunk_count / snapshotInfo.doc_count))),
      fragment: '10,000 x 384 x 4 bytes = 15,360,000 bytes (15.36 MB decimal / 14.65 MiB) vector data only; excludes model, BM25 structures and runtime overhead.',
    },
  };

  // ---- Cold start: 3 fresh processes ----
  const coldRuns = [];
  const workerPath = path.join(ROOT, 'scripts', 'benchmark', 'bench-worker.mjs');
  for (let i = 0; i < 3; i++) {
    const { stdout } = await execFileAsync(process.execPath, [workerPath, '--queries', queriesPath], {
      cwd: ROOT,
      env: { ...process.env },
      maxBuffer: 4 * 1024 * 1024,
      timeout: 180_000,
    });
    const parsed = JSON.parse(stdout.trim().split(/\r?\n/).pop());
    coldRuns.push(parsed);
  }
  const { stdout: lexStdout } = await execFileAsync(process.execPath, [workerPath, '--queries', queriesPath, '--no-model'], {
    cwd: ROOT,
    env: { ...process.env },
    maxBuffer: 4 * 1024 * 1024,
    timeout: 60_000,
  });
  const coldLexicalRun = JSON.parse(lexStdout.trim().split(/\r?\n/).pop());
  const cold = {
    runs: coldRuns,
    lexicalOnlyRun: coldLexicalRun,
    median: {
      modelLoadMs: round(median(coldRuns.map((r) => r.modelLoadMs)), 1),
      snapshotLoadMs: round(median(coldRuns.map((r) => r.snapshotLoadMs)), 1),
      engineInitMs: round(median(coldRuns.map((r) => r.engineInitMs)), 1),
      readyMs: round(median(coldRuns.map((r) => r.readyMs)), 1),
      firstQueryMs: round(median(coldRuns.map((r) => r.firstQueryMs))),
      warmP50Ms: round(median(coldRuns.map((r) => r.warmP50Ms))),
      warmP95Ms: round(median(coldRuns.map((r) => r.warmP95Ms))),
      rssMB: round(median(coldRuns.map((r) => r.rssMB)), 1),
      maxRssMB: round(median(coldRuns.map((r) => r.maxRssMB)), 1),
    },
  };

  // ---- Warm hybrid (resident model) ----
  const embedder = new E5Embedder({ modelDir: MODEL_DIR });
  const modelLoadMs = await embedder.load();
  const snapshot = await loadSnapshot(snapshotDir);
  const tEngine = performance.now();
  const engine = new SearchEngine(snapshot, { embedder });
  const engineInitMs = performance.now() - tEngine;
  for (let i = 0; i < 10; i++) await engine.search(queries[i % queries.length].query, { locale: queries[i % queries.length].locale });

  const warmHybrid = await runPool(engine, queries, { mode: 'hybrid', concurrency: 1, passes: 3 });
  const concurrencyRuns = [];
  for (const level of [1, 5, 10]) {
    concurrencyRuns.push(await runPool(engine, queries, { mode: 'hybrid', concurrency: level, passes: 2, timeoutMs: 5000 }));
  }
  const warmSemantic = await runPool(engine, queries, { mode: 'semantic', concurrency: 1, passes: 1 });

  // ---- Model failure fallback (embedder throws) ----
  const failingEmbedder = { async embedQueries() { throw new Error('simulated model failure'); } };
  const fallbackEngine = new SearchEngine(snapshot, { embedder: failingEmbedder });
  const modelUnavailableFallback = await runPool(fallbackEngine, queries, { mode: 'hybrid', concurrency: 1, passes: 1 });

  // ---- Lexical-only (no model loaded at all) ----
  const memBeforeLex = process.memoryUsage();
  const tLex = performance.now();
  const lexicalEngine = new SearchEngine(snapshot, { embedder: null });
  const lexicalEngineInitMs = performance.now() - tLex;
  for (let i = 0; i < 5; i++) await lexicalEngine.search(queries[i % queries.length].query, { locale: queries[i % queries.length].locale, mode: 'hybrid' });
  const lexicalOnly = await runPool(lexicalEngine, queries, { mode: 'hybrid', concurrency: 1, passes: 3 });
  lexicalOnly.engineInitMs = round(lexicalEngineInitMs);
  lexicalOnly.rssBeforeLexicalEngineMB = round(memBeforeLex.rss / 1048576, 1);
  const lexicalConcurrency = [];
  for (const level of [5, 10]) lexicalConcurrency.push(await runPool(lexicalEngine, queries, { mode: 'hybrid', concurrency: level, passes: 2 }));

  const result = {
    generatedAt: new Date().toISOString(),
    durationMs: round(performance.now() - startedPerf),
    environment,
    snapshot: { active, index_version: snapshotInfo.index_version, doc_count: snapshotInfo.doc_count, chunk_count: snapshotInfo.chunk_count, embedding_model: snapshotInfo.embedding_model, embedding_dtype: snapshotInfo.embedding_dtype, embedding_dim: snapshotInfo.embedding_dim, max_tokens: snapshotInfo.embedding_max_tokens },
    sizes,
    searchOptions: DEFAULT_SEARCH_OPTIONS,
    modelLoadMs: round(modelLoadMs, 1),
    engineInitMs: round(engineInitMs, 1),
    coldStart: cold,
    warm: {
      hybrid: warmHybrid,
      semantic: warmSemantic,
      lexicalOnly,
      modelUnavailableFallback,
    },
    concurrency: { hybrid: concurrencyRuns, lexicalOnly: lexicalConcurrency },
    notes: [
      'Cold start is measured in a fresh Node.js process per run (3 runs).',
      'Warm hybrid = resident model, 120 labeled queries x 3 passes, sequential.',
      'Model-failure fallback uses a stub embedder that throws; engine must return lexical-only results with modelFallback=true.',
      'Lexical-only measurement does not load the ONNX model at all.',
      '10k-chunk figures are projections, not measurements of the full site.',
    ],
  };

  const outDir = path.join(ROOT, 'local-data', 'benchmark');
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, 'benchmark-raw.json'), JSON.stringify(result, null, 2) + '\n');
  if (flag('write-docs')) {
    const docsDir = path.join(ROOT, 'docs', 'phases', 'artifacts');
    await mkdir(docsDir, { recursive: true });
    await writeFile(path.join(docsDir, 'phase1-benchmark.json'), JSON.stringify(result, null, 2) + '\n');
  }

  console.log(JSON.stringify({
    environment,
    sizes: { modelCacheMB: sizes.modelCacheMB, snapshotBytes: sizes.snapshot.totalBytes, vectorsBytes: sizes.snapshot.vectorsF32Bytes, projection10kChunkVectorsMB: sizes.projection10kChunks.vectorMB },
    coldMedian: cold.median,
    coldLexicalOnly: { readyMs: coldLexicalRun.readyMs, firstQueryMs: coldLexicalRun.firstQueryMs, warmP95Ms: coldLexicalRun.warmP95Ms, rssMB: coldLexicalRun.rssMB, maxRssMB: coldLexicalRun.maxRssMB },
    warmHybrid: { lat: warmHybrid.latencyMs, throughputQps: warmHybrid.throughputQps, cpuUserMs: warmHybrid.cpuUserMs, cpuSystemMs: warmHybrid.cpuSystemMs, rssBeforeMB: warmHybrid.rssBeforeMB, rssAfterMB: warmHybrid.rssAfterMB, maxRssMB: warmHybrid.maxRssMB },
    concurrencyHybrid: concurrencyRuns.map((c) => ({ concurrency: c.concurrency, wallMs: c.wallMs, throughputQps: c.throughputQps, p50: c.latencyMs.p50, p95: c.latencyMs.p95, p99: c.latencyMs.p99, errors: c.latencyMs.errors, timeouts: c.timeoutCount, maxRssMB: c.maxRssMB })),
    modelUnavailableFallback: { responseModes: modelUnavailableFallback.responseModes, modelFallbacks: modelUnavailableFallback.modelFallbacks, p50: modelUnavailableFallback.latencyMs.p50, p95: modelUnavailableFallback.latencyMs.p95 },
    lexicalOnly: { responseModes: lexicalOnly.responseModes, p50: lexicalOnly.latencyMs.p50, p95: lexicalOnly.latencyMs.p95, rssAfterMB: lexicalOnly.rssAfterMB, maxRssMB: lexicalOnly.maxRssMB, engineInitMs: lexicalOnly.engineInitMs },
    lexicalConcurrency: lexicalConcurrency.map((c) => ({ concurrency: c.concurrency, throughputQps: c.throughputQps, p95: c.latencyMs.p95, timeouts: c.timeoutCount })),
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
