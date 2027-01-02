#!/usr/bin/env node
/**
 * Local CPU-protection / batch-size benchmark for Phase 9 pending recovery.
 *
 * Uses a local copy of the production snapshot + combined production records
 * with the 300 pending upgraded updates. For each batch value 10/25/50/75/100,
 * repeatedly runs buildIncrementalSnapshot with a bounded embedding budget and
 * durable embedding cache until the snapshot is complete, then validates,
 * activates, and measures lexical search latency. No production access or
 * production writes are performed.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIncrementalSnapshot, DEFAULT_EMBEDDING_BUDGET } from '../../src/indexer/snapshot-build.js';
import { validateSnapshotCandidate } from '../../src/indexer/snapshot-validation.js';
import { activateSnapshot, promoteStagedSnapshot } from '../../src/indexer/snapshot-writer.js';
import { loadRuntimeSnapshot } from '../../src/indexer/snapshot.js';
import { RecordStore } from '../../src/indexer/records.js';
import { computePendingIndexChanges } from '../../src/indexer/pending.js';
import { SearchEngine } from '../../src/search/engine.js';
import { E5_DIMENSIONS, E5_MODEL_ID, INDEXER_EMBEDDING_POLICY } from '../../src/model/embedder.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORK = 'C:/Users/ekinc/AppData/Local/Temp/opencode/gate9-fix';
const OLD_RECORDS = path.join(WORK, 'current-records');
const NEW_RECORDS = path.join(WORK, 'full-coverage', 'records');
const OLD_SNAPSHOT = path.join(WORK, 'prod-snapshot');
const JOB_REPORT = path.join(WORK, 'run1-1517-final-job.json');
const MODEL_DIR = path.join(ROOT, 'model-cache');
const BATCHES = [10, 25, 50, 75, 100];

function arg(name, fallback = null) {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && process.argv[idx + 1] !== undefined ? process.argv[idx + 1] : fallback;
}
function getThreadCount() {
  try {
    if (process.platform === 'linux') {
      const text = execFileSync('sh', ['-c', 'grep Threads /proc/self/status'], { encoding: 'utf8' });
      const m = text.match(/Threads:\s+(\d+)/);
      return m ? Number(m[1]) : null;
    }
    if (process.platform === 'win32') {
      const out = execFileSync('powershell', [
        '-NoProfile', '-Command', `[System.Diagnostics.Process]::GetProcessById(${process.pid}).Threads.Count`,
      ], { encoding: 'utf8', timeout: 5000 }).trim();
      const n = Number(out);
      return Number.isFinite(n) ? n : null;
    }
  } catch { /* optional metric */ }
  return null;
}

async function collectRecordFiles(root) {
  const map = new Map();
  const files = [];
  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith('.json')) {
        const raw = await readFile(full, 'utf8');
        const rec = JSON.parse(raw);
        map.set(rec.document_id, full);
        files.push({ id: rec.document_id, file: full });
      }
    }
  }
  await walk(root);
  return { map, files };
}

async function prepareBaselineRecords(destRecords) {
  await rm(destRecords, { recursive: true, force: true });
  await cp(OLD_RECORDS, destRecords, { recursive: true });
  const job = JSON.parse(await readFile(JOB_REPORT, 'utf8'));
  const pendingIds = job.pending.after.updateIds || [];
  const oldMap = await collectRecordFiles(OLD_RECORDS);
  const newMap = await collectRecordFiles(NEW_RECORDS);
  let copied = 0;
  for (const id of pendingIds) {
    const oldPath = oldMap.map.get(id);
    const newPath = newMap.map.get(id);
    if (!oldPath || !newPath) throw new Error(`Missing pending record ${id}`);
    const rel = path.relative(OLD_RECORDS, oldPath);
    const target = path.join(destRecords, rel);
    await cp(newPath, target);
    copied++;
  }
  return { pendingIds: pendingIds.length, copied, totalRecords: oldMap.map.size };
}

async function runMeasured(fn) {
  const cpuStart = process.cpuUsage();
  const memStart = process.memoryUsage().rss;
  let peakRss = memStart;
  let peakCpuPercent = 0;
  let lastCpu = cpuStart;
  let lastWall = performance.now();
  const timer = setInterval(() => {
    try {
      const nowWall = performance.now();
      const cpu = process.cpuUsage();
      const dCpuMs = ((cpu.user - lastCpu.user) + (cpu.system - lastCpu.system)) / 1000;
      const dWallMs = Math.max(1, nowWall - lastWall);
      const pct = (dCpuMs / dWallMs) * 100;
      if (Number.isFinite(pct)) peakCpuPercent = Math.max(peakCpuPercent, pct);
      lastCpu = cpu;
      lastWall = nowWall;
      peakRss = Math.max(peakRss, process.memoryUsage().rss);
    } catch { /* optional sampling */ }
  }, 100);
  if (typeof timer.unref === 'function') timer.unref();
  const started = Date.now();
  try {
    const result = await fn();
    return { result, wallMs: Date.now() - started, cpu: process.cpuUsage(cpuStart), peakRssBytes: peakRss, peakCpuPercent };
  } catch (err) {
    return { error: err, wallMs: Date.now() - started, cpu: process.cpuUsage(cpuStart), peakRssBytes: peakRss, peakCpuPercent };
  } finally {
    clearInterval(timer);
  }
}

async function measureSearchLatency(snapshotDir) {
  const runtime = await loadRuntimeSnapshot(snapshotDir);
  const engine = new SearchEngine(runtime, { embedder: null });
  const raw = (await readFile(path.join(ROOT, 'tests', 'retrieval', 'phase7-regressions.jsonl'), 'utf8')).trim().split(/\r?\n/);
  const queries = raw.slice(0, 25).map((line) => JSON.parse(line));
  const samples = [];
  for (const q of queries) {
    const t0 = performance.now();
    await engine.search(q.query, { locale: q.locale, mode: 'lexical', limit: 5 });
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  const pct = (p) => Number(samples[Math.min(samples.length - 1, Math.floor((samples.length - 1) * p))].toFixed(2));
  return { mode: 'lexical (embedder disabled)', queries: samples.length, p50Ms: pct(0.5), p95Ms: pct(0.95), note: 'Local lexical-mode latency on the newly built snapshot; not a production load test.' };
}

async function runBatch(batch) {
  const scenarioDir = path.join(WORK, `bench-scenario-${batch}`);
  await rm(scenarioDir, { recursive: true, force: true });
  const indexRoot = path.join(scenarioDir, 'index');
  const cacheDir = path.join(scenarioDir, 'embedding-cache');
  await mkdir(indexRoot, { recursive: true });
  const baselineRecords = path.join(WORK, 'bench-baseline-records');
  const job = JSON.parse(await readFile(JOB_REPORT, 'utf8'));
  const initialPending = (job.pending.after.updateIds || []).length;
  const budget = {
    maxDocuments: batch,
    maxChunks: Math.max(DEFAULT_EMBEDDING_BUDGET.maxChunks, batch * 12),
    maxTokens: Math.max(DEFAULT_EMBEDDING_BUDGET.maxTokens, batch * 1500),
    maxDurationMs: 180_000,
  };
  const runs = [];
  let finalBuild = null;
  let validation = null;
  let activation = null;
  let finalVersion = null;
  let pendingAfter = null;
  const maxRuns = Math.ceil(300 / batch) + 4;
  for (let runIndex = 1; runIndex <= maxRuns; runIndex++) {
    const version = `bench-${batch}-${runIndex}`;
    const threadsBefore = getThreadCount();
    const measured = await runMeasured(() => buildIncrementalSnapshot({
      recordsDir: baselineRecords,
      indexRoot,
      modelDir: MODEL_DIR,
      version,
      reuseFrom: OLD_SNAPSHOT,
      dtype: 'q8',
      deadlineAt: Date.now() + 295_000,
      inventoryPath: null,
      batchSize: INDEXER_EMBEDDING_POLICY.batchSize,
      embeddingCacheDir: cacheDir,
      embeddingPolicy: INDEXER_EMBEDDING_POLICY,
      embeddingBudget: budget,
    }));
    const threadsAfter = getThreadCount();
    const wallMs = measured.wallMs;
    const cpuMs = (measured.cpu.user + measured.cpu.system) / 1000;
    const avgCpuPercent = Number(((cpuMs / Math.max(1, wallMs)) * 100).toFixed(1));
    const entry = {
      run: runIndex,
      version,
      status: measured.error ? (measured.error.code === 'embedding_budget_exhausted' ? 'budget_exhausted' : (measured.error.code || measured.error.name || 'error')) : 'built',
      wall_ms: wallMs,
      cpu_user_ms: Number((measured.cpu.user / 1000).toFixed(1)),
      cpu_system_ms: Number((measured.cpu.system / 1000).toFixed(1)),
      cpu_total_ms: Number(cpuMs.toFixed(1)),
      avg_cpu_percent: avgCpuPercent,
      peak_sampled_cpu_percent: Number(measured.peakCpuPercent.toFixed(1)),
      thread_count_before: threadsBefore,
      thread_count_after: threadsAfter,
      peak_rss_mb: Number((measured.peakRssBytes / 1048576).toFixed(1)),
      embedded_chunks: null,
      cache_reused_chunks: null,
      embedding_ms: null,
      snapshot_build_ms: null,
      embedding_budget_error: null,
    };
    if (measured.error) {
      if (measured.error.code !== 'embedding_budget_exhausted') {
        entry.error_message = measured.error.message;
        runs.push(entry);
        throw measured.error;
      }
      const d = measured.error.details || {};
      entry.embedded_chunks = d.embedded_chunks_this_run ?? null;
      entry.embedded_documents = d.embedded_documents_this_run ?? null;
      entry.embedded_tokens = d.embedded_tokens_this_run ?? null;
      entry.cache_reused_chunks = d.cache_reused_chunks ?? null;
      entry.embedding_ms = d.embedding_ms ?? null;
      entry.embedding_budget_error = d;
      runs.push(entry);
      continue;
    }
    const build = measured.result;
    entry.embedded_chunks = build.counts.embeddedChunks;
    entry.cache_reused_chunks = build.counts.embeddingCacheReusedChunks;
    entry.active_snapshot_reused_chunks = build.counts.activeSnapshotReusedChunks;
    entry.embedded_tokens = build.metrics.embedded_tokens;
    entry.embedding_ms = build.metrics.embedding_ms;
    entry.lexical_ms = build.metrics.lexical_build_ms;
    entry.stage_ms = build.metrics.stage_verify_ms;
    entry.snapshot_build_ms = build.metrics.total_build_ms;
    entry.embedding_policy = build.metrics.embedding_policy;
    entry.embedder_runtime_policy = build.metrics.embedder_runtime_policy;
    runs.push(entry);
    finalBuild = build;
    finalVersion = version;
    const vMeasured = await runMeasured(() => validateSnapshotCandidate({
      snapshotDir: build.stagedDir,
      previousSnapshotDir: OLD_SNAPSHOT,
      requireExcerpts: true,
      expectedEmbedding: { model: E5_MODEL_ID, dtype: 'q8', dim: E5_DIMENSIONS },
    }));
    validation = {
      ok: Boolean(vMeasured.result?.ok),
      checks: vMeasured.result?.checks?.length ?? null,
      passed: vMeasured.result?.passed ?? null,
      failed: vMeasured.result?.failed ?? null,
      validation_ms: vMeasured.wallMs,
    };
    if (!validation.ok) throw new Error(`Validation failed for batch ${batch}`);
    await promoteStagedSnapshot({ indexRoot, version, stagedDir: build.stagedDir });
    await activateSnapshot(indexRoot, version);
    activation = { activated: true, version };
    const activeDocuments = JSON.parse(await readFile(path.join(indexRoot, 'snapshots', version, 'documents.json'), 'utf8'));
    const store = new RecordStore(baselineRecords);
    const records = await store.loadMap();
    const pending = computePendingIndexChanges({ records, activeDocuments });
    pendingAfter = pending.total;
    break;
  }
  if (!activation) throw new Error(`Did not complete snapshot activation for batch ${batch}`);
  const snapshotDir = path.join(indexRoot, 'snapshots', finalVersion);
  const snapshotBytes = (await stat(path.join(snapshotDir, 'vectors.f32'))).size
    + (await stat(path.join(snapshotDir, 'documents.json'))).size
    + (await stat(path.join(snapshotDir, 'chunks.json'))).size
    + (await stat(path.join(snapshotDir, 'lexical.bin'))).size
    + (await stat(path.join(snapshotDir, 'lexical.json'))).size
    + (await stat(path.join(snapshotDir, 'excerpts.bin'))).size
    + (await stat(path.join(snapshotDir, 'excerpts.json'))).size;
  const searchLatency = await measureSearchLatency(snapshotDir);
  const totalWallMs = runs.reduce((s, r) => s + r.wall_ms, 0);
  const totalCpuMs = runs.reduce((s, r) => s + r.cpu_total_ms, 0);
  const totalEmbedded = runs.reduce((s, r) => s + (r.embedded_chunks || 0), 0);
  const finalEmbeddingMs = finalBuild.metrics.embedding_ms;
  const finalBuildMs = finalBuild.metrics.total_build_ms;
  const remainingLegacy = 8740;
  const recoveryRuns = runs.length;
  const extraLegacyRuns = Math.ceil(remainingLegacy / batch);
  const estimatedTotalHourlyRuns = recoveryRuns + extraLegacyRuns;
  const completion = new Date(Date.now() + estimatedTotalHourlyRuns * 3_600_000).toISOString();
  const result = {
    batch_documents: batch,
    embedding_budget: budget,
    embedding_policy: INDEXER_EMBEDDING_POLICY,
    pending_before: initialPending,
    pending_after: pendingAfter,
    recovery_runs_to_activate: recoveryRuns,
    runs,
    summary: {
      wall_clock_ms_total: totalWallMs,
      wall_clock_ms_per_run_avg: Number((totalWallMs / recoveryRuns).toFixed(1)),
      cpu_time_ms_total: Number(totalCpuMs.toFixed(1)),
      avg_cpu_percent: Number(((totalCpuMs / Math.max(1, totalWallMs)) * 100).toFixed(1)),
      peak_sampled_cpu_percent: Number(Math.max(...runs.map((r) => r.peak_sampled_cpu_percent)).toFixed(1)),
      thread_count_observed: Array.from(new Set(runs.flatMap((r) => [r.thread_count_before, r.thread_count_after]).filter((x) => x !== null))),
      peak_rss_mb: Number(Math.max(...runs.map((r) => r.peak_rss_mb)).toFixed(1)),
      new_embeddings_total: totalEmbedded,
      cache_reused_chunks_final_run: runs[runs.length - 1].cache_reused_chunks,
      active_snapshot_reused_chunks_final_run: runs[runs.length - 1].active_snapshot_reused_chunks,
      embedding_duration_ms_total: runs.reduce((s, r) => s + (r.embedding_ms || 0), 0),
      final_embedding_duration_ms: finalEmbeddingMs,
      final_build_duration_ms: finalBuildMs,
      final_lexical_build_ms: finalBuild.metrics.lexical_build_ms,
      validation_duration_ms: validation.validation_ms,
      search_latency: searchLatency,
      snapshot_size_mb: Number((snapshotBytes / 1048576).toFixed(2)),
      estimated_remaining_legacy_documents: remainingLegacy,
      estimated_additional_runs_for_legacy: extraLegacyRuns,
      estimated_total_hourly_runs_from_current_state: estimatedTotalHourlyRuns,
      estimated_completion_hourly_utc: completion,
      note: 'Local benchmark on production snapshot copy; not a production capacity guarantee. Per-run metrics include record/snapshot/cache loading overhead repeated on every simulated cron run.',
    },
  };
  await rm(scenarioDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return result;
}

async function main() {
  const batchArg = arg('batch');
  if (batchArg !== null) {
    const batch = Number(batchArg);
    if (!BATCHES.includes(batch)) throw new Error(`Invalid --batch: ${batch}`);
    const result = await runBatch(batch);
    const out = arg('out', null);
    if (out) await writeFile(out, JSON.stringify(result, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify({ batch, summary: result.summary, runs: result.runs.length }, null, 2));
    return;
  }
  const baselineRecords = path.join(WORK, 'bench-baseline-records');
  const prepared = await prepareBaselineRecords(baselineRecords);
  console.log(JSON.stringify({ prepared }, null, 2));
  const results = [];
  for (const batch of BATCHES) {
    const outPath = path.join(WORK, `bench-result-${batch}.json`);
    console.log(`[bench] starting batch ${batch}`);
    const proc = spawnSync(process.execPath, [
      fileURLToPath(import.meta.url),
      '--batch', String(batch),
      '--out', outPath,
    ], { stdio: 'inherit', timeout: 900_000 });
    if (proc.status !== 0) throw new Error(`Benchmark batch ${batch} failed with status ${proc.status}`);
    results.push(JSON.parse(await readFile(outPath, 'utf8')));
  }
  const out = path.join(ROOT, 'docs', 'phases', 'artifacts', 'phase9-embedding-cpu-benchmark.json');
  const artifact = {
    generatedAt: new Date().toISOString(),
    scope: 'Local CPU-protection / adaptive embedding batch benchmark (production snapshot copy + 300 pending updates); batches 10/25/50/75/100; no production access or load test',
    baseline: prepared,
    policy: INDEXER_EMBEDDING_POLICY,
    model: E5_MODEL_ID,
    batches: results,
  };
  await writeFile(out, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
  console.log(`[bench] wrote ${out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
