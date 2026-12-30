#!/usr/bin/env node
/**
 * Phase 9 benchmark worker (runs in a fresh child process for isolated RSS/CPU).
 * Modes: build | hotreload | startup. Outputs one JSON object on stdout.
 */
import { readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildIncrementalSnapshot } from '../../src/indexer/snapshot-build.js';
import { validateSnapshotCandidate } from '../../src/indexer/snapshot-validation.js';
import { promoteStagedSnapshot } from '../../src/indexer/snapshot-writer.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../../src/model/embedder.js';
import { buildRuntime } from '../../src/server/runtime.js';

// Keep stdout reserved for the JSON result; runtime/index logs go to stderr.
console.log = (...args) => console.error(...args);
console.warn = (...args) => console.error(...args);
const emit = (result) => process.stdout.write(JSON.stringify(result) + '\n');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const round = (n, d = 1) => Number(Number(n).toFixed(d));
const mb = (n) => round(n / 1048576, 1);

function memorySampler() {
  const started = process.memoryUsage();
  let peakRss = started.rss;
  let peakHeap = started.heapUsed;
  const timer = setInterval(() => {
    const m = process.memoryUsage();
    if (m.rss > peakRss) peakRss = m.rss;
    if (m.heapUsed > peakHeap) peakHeap = m.heapUsed;
  }, 50);
  if (typeof timer.unref === 'function') timer.unref();
  return {
    stop() {
      clearInterval(timer);
      const end = process.memoryUsage();
      if (end.rss > peakRss) peakRss = end.rss;
      if (end.heapUsed > peakHeap) peakHeap = end.heapUsed;
      return {
        rss_start_mb: mb(started.rss),
        rss_peak_mb: mb(peakRss),
        rss_end_mb: mb(end.rss),
        heap_start_mb: mb(started.heapUsed),
        heap_peak_mb: mb(peakHeap),
        heap_end_mb: mb(end.heapUsed),
      };
    },
  };
}

function cpuSince(start) {
  const used = process.cpuUsage(start);
  return { cpu_user_ms: round(used.user / 1000, 1), cpu_system_ms: round(used.system / 1000, 1), cpu_total_ms: round((used.user + used.system) / 1000, 1) };
}

async function dirBytes(dir) {
  let total = 0;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await dirBytes(full);
    else total += (await stat(full)).size;
  }
  return total;
}

async function writeActive(indexRoot, version) {
  const data = JSON.stringify({
    active: `snapshots/${version}`,
    index_version: version,
    updated_at: new Date().toISOString(),
  }, null, 2) + '\n';
  const tmp = path.join(indexRoot, `ACTIVE.json.tmp-bench-${process.pid}`);
  await writeFile(tmp, data, 'utf8');
  await rename(tmp, path.join(indexRoot, 'ACTIVE.json'));
}

async function main() {
  const mode = arg('mode', '');
  if (!['build', 'hotreload', 'startup'].includes(mode)) throw new Error('Invalid --mode');

  if (mode === 'build') {
    const recordsDir = path.resolve(arg('records-dir'));
    const indexRoot = path.resolve(arg('index-root'));
    const modelDir = path.resolve(arg('model-dir'));
    const reuseFrom = path.resolve(arg('reuse-from'));
    const inventoryPath = arg('inventory', null);
    const version = arg('version', 'bench-live-1');
    const mem = memorySampler();
    const cpuStart = process.cpuUsage();
    const t0 = performance.now();
    const build = await buildIncrementalSnapshot({
      recordsDir,
      indexRoot,
      modelDir,
      version,
      reuseFrom,
      inventoryPath: inventoryPath ? path.resolve(inventoryPath) : null,
    });
    const buildMs = performance.now() - t0;
    const vStart = performance.now();
    const validation = await validateSnapshotCandidate({
      snapshotDir: build.stagedDir,
      previousSnapshotDir: reuseFrom,
      requireExcerpts: true,
      expectedEmbedding: { model: E5_MODEL_ID, dtype: 'q8', dim: E5_DIMENSIONS },
    });
    const validationMs = performance.now() - vStart;
    if (!validation.ok) throw new Error(`Validation failed: ${validation.failed.join(', ')}`);
    const pStart = performance.now();
    const promoted = await promoteStagedSnapshot({ indexRoot, version, stagedDir: build.stagedDir });
    const promoteMs = performance.now() - pStart;
    const totalMs = performance.now() - t0;
    const snapshotBytes = await dirBytes(promoted.snapshotDir);
    const excerptsBytes = await stat(path.join(promoted.snapshotDir, 'excerpts.bin')).then((s) => s.size).catch(() => 0);
    const resources = mem.stop();
    const result = {
      mode,
      version,
      documents: build.documentsCount,
      chunks: build.chunksCount,
      embedded_chunks: build.counts.embeddedChunks,
      reused_chunks: build.counts.reusedChunks,
      build_ms: round(buildMs, 1),
      validation_ms: round(validationMs, 1),
      promote_ms: round(promoteMs, 1),
      total_ms: round(totalMs, 1),
      build_metrics: build.metrics,
      validation: { ok: validation.ok, checks: validation.checks.length, passed: validation.passed, failed: validation.failed },
      disk: {
        snapshot_bytes: snapshotBytes,
        snapshot_mb: mb(snapshotBytes),
        excerpts_bytes: excerptsBytes,
        excerpts_mb: mb(excerptsBytes),
      },
      resources,
      ...cpuSince(cpuStart),
    };
    emit(result);
    return;
  }

  if (mode === 'hotreload') {
    const dataDir = path.resolve(arg('data-dir'));
    const modelDir = path.resolve(arg('model-dir'));
    const nextVersion = arg('next-version');
    const mem = memorySampler();
    const cpuStart = process.cpuUsage();
    const t0 = performance.now();
    const runtime = await buildRuntime({
      env: {
        DATA_DIR: dataDir,
        MODEL_DIR: modelDir,
        MODEL_ENABLED: 'true',
        SEARCH_MODE: 'hybrid',
        INDEX_WATCH_ENABLED: 'false',
        RATE_LIMIT_MAX: '1000',
      },
      rootDir: process.cwd(),
    });
    const startupMs = performance.now() - t0;
    const healthBefore = runtime.healthInfo();
    const searchBefore = await runtime.engine.search('NCT04906460', { locale: 'en', mode: 'hybrid' });
    const rssAfterStart = process.memoryUsage().rss;
    const cpuBeforeReload = process.cpuUsage(cpuStart);
    const rStart = performance.now();
    await writeActive(path.join(dataDir, 'index'), nextVersion);
    const reload = await runtime.indexHolder.checkNow();
    const reloadMs = performance.now() - rStart;
    const healthAfter = runtime.healthInfo();
    const searchAfter = await runtime.engine.search('NCT04906460', { locale: 'en', mode: 'hybrid' });
    const lastGood = JSON.parse(await readFile(path.join(dataDir, 'index', 'LAST_GOOD.json'), 'utf8'));
    runtime.indexHolder.stopWatching();
    const resources = mem.stop();
    const cpuTotal = process.cpuUsage(cpuStart);
    const cpuReload = { user: cpuTotal.user - cpuBeforeReload.user, system: cpuTotal.system - cpuBeforeReload.system };
    const result = {
      mode,
      startup_ms: round(startupMs, 1),
      reload_ms: round(reloadMs, 1),
      total_ms: round(performance.now() - t0, 1),
      reload,
      health_before: healthBefore,
      health_after: healthAfter,
      last_good_version: lastGood.index_version,
      rss_after_start_mb: mb(rssAfterStart),
      search_before: { status: searchBefore.status, count: searchBefore.results.length, first_type: searchBefore.results[0]?.type || null },
      search_after: { status: searchAfter.status, count: searchAfter.results.length, first_type: searchAfter.results[0]?.type || null },
      resources,
      cpu_user_ms: round(cpuTotal.user / 1000, 1),
      cpu_system_ms: round(cpuTotal.system / 1000, 1),
      cpu_total_ms: round((cpuTotal.user + cpuTotal.system) / 1000, 1),
      reload_cpu_user_ms: round(cpuReload.user / 1000, 1),
      reload_cpu_system_ms: round(cpuReload.system / 1000, 1),
      reload_cpu_total_ms: round((cpuReload.user + cpuReload.system) / 1000, 1),
    };
    emit(result);
    return;
  }

  // startup mode: fresh process loading the currently active (new-format) snapshot
  const dataDir = path.resolve(arg('data-dir'));
  const modelDir = path.resolve(arg('model-dir'));
  const mem = memorySampler();
  const cpuStart = process.cpuUsage();
  const t0 = performance.now();
  const runtime = await buildRuntime({
    env: {
      DATA_DIR: dataDir,
      MODEL_DIR: modelDir,
      MODEL_ENABLED: 'true',
      SEARCH_MODE: 'hybrid',
      INDEX_WATCH_ENABLED: 'false',
      RATE_LIMIT_MAX: '1000',
    },
    rootDir: process.cwd(),
  });
  const startupMs = performance.now() - t0;
  const health = runtime.healthInfo();
  const search = await runtime.engine.search('NCT04906460', { locale: 'en', mode: 'hybrid' });
  runtime.indexHolder.stopWatching();
  const resources = mem.stop();
  emit({
    mode,
    startup_ms: round(startupMs, 1),
    health,
    search: { status: search.status, count: search.results.length, first_type: search.results[0]?.type || null },
    resources,
    ...cpuSince(cpuStart),
  });
}

main().catch((err) => {
  console.error(err?.stack || err);
  process.exitCode = 1;
});
