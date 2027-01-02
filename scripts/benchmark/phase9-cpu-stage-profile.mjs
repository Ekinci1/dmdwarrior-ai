#!/usr/bin/env node
/**
 * Local CPU stage profile for CPU protection pre-deployment validation.
 * Measures actual process CPU time (process.cpuUsage = all threads) at exact
 * phase boundaries (sync callback points) plus 100 ms sampler windows with
 * 1 s / 5 s rolling peaks. Uses real E5 model with indexer policy
 * (intraOpNumThreads=1, interOpNumThreads=1, executionMode=sequential) and a
 * local production snapshot/record copy. No production access or load test.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIncrementalSnapshot } from '../../src/indexer/snapshot-build.js';
import { validateSnapshotCandidate } from '../../src/indexer/snapshot-validation.js';
import { createIndexerEmbedder, E5_DIMENSIONS, E5_MODEL_ID, INDEXER_EMBEDDING_POLICY } from '../../src/model/embedder.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORK = 'C:/Users/ekinc/AppData/Local/Temp/opencode/gate9-fix';
const BASELINE_RECORDS = path.join(WORK, 'bench-baseline-records');
const OLD_SNAPSHOT = path.join(WORK, 'prod-snapshot');
const MODEL_DIR = path.join(ROOT, 'model-cache');
const SCENARIO = path.join(WORK, 'profile-scenario');

const PHASE_LABEL = {
  start: 'records_load',
  records_loaded: 'prepare_inputs',
  inputs_prepared: 'reuse_and_vector_copy',
  reuse_done: 'cache_lookup',
  cache_lookup_done: 'model_load_pre',
  model_load_start: 'model_initialization',
  model_loaded: 'embedding_tokenization_inference',
  embedding_done: 'post_embedding',
  lexical_start: 'lexical_build',
  lexical_done: 'pre_stage',
  stage_start: 'snapshot_serialization_stage',
  stage_done: 'pre_validation',
  validation: 'validation',
  done: 'done',
};

function makeSampler() {
  const samples = [];
  let lastCpu = process.cpuUsage();
  let lastT = performance.now();
  let peakRss = process.memoryUsage().rss;
  const timer = setInterval(() => {
    const now = performance.now();
    const cpu = process.cpuUsage();
    const dCpuMs = ((cpu.user - lastCpu.user) + (cpu.system - lastCpu.system)) / 1000;
    const dWallMs = Math.max(0.1, now - lastT);
    samples.push({ tMs: Number(now.toFixed(1)), dWallMs: Number(dWallMs.toFixed(1)), dCpuMs: Number(dCpuMs.toFixed(2)), cpuPercent: Number(((dCpuMs / dWallMs) * 100).toFixed(1)) });
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
    lastCpu = cpu;
    lastT = now;
  }, 100);
  if (typeof timer.unref === 'function') timer.unref();
  return {
    samples,
    stop() { clearInterval(timer); return { samples, peakRssMb: Number((peakRss / 1048576).toFixed(1)) }; },
  };
}

function rollingPeak(samples, windowMs) {
  let best = 0;
  let bestAt = null;
  for (let i = 0; i < samples.length; i++) {
    const startT = samples[i].tMs;
    let wall = 0;
    let cpu = 0;
    let j = i;
    while (j < samples.length && samples[j].tMs - startT <= windowMs) {
      wall += samples[j].dWallMs;
      cpu += samples[j].dCpuMs;
      j++;
    }
    if (wall > 0 && wall >= Math.min(windowMs, 100)) {
      const pct = (cpu / wall) * 100;
      if (pct > best) { best = pct; bestAt = samples[i].tMs; }
    }
  }
  return { peakCpuPercent: Number(best.toFixed(1)), atMs: bestAt };
}

async function main() {
  await rm(SCENARIO, { recursive: true, force: true });
  const indexRoot = path.join(SCENARIO, 'index');
  const cacheDir = path.join(SCENARIO, 'embedding-cache');
  await mkdir(indexRoot, { recursive: true });
  const events = [];
  const cpuNow = () => {
    const c = process.cpuUsage();
    return { userMs: c.user / 1000, systemMs: c.system / 1000 };
  };
  const recordEvent = (name, extra = null) => {
    const cpu = cpuNow();
    events.push({ name, label: PHASE_LABEL[name] || name, tMs: Number(performance.now().toFixed(1)), cpuUserMs: Number(cpu.userMs.toFixed(2)), cpuSystemMs: Number(cpu.systemMs.toFixed(2)), extra });
  };
  const sampler = makeSampler();
  recordEvent('profiler_start');
  const build = await buildIncrementalSnapshot({
    recordsDir: BASELINE_RECORDS,
    indexRoot,
    modelDir: MODEL_DIR,
    version: 'profile-v1',
    reuseFrom: OLD_SNAPSHOT,
    dtype: 'q8',
    deadlineAt: Date.now() + 295_000,
    inventoryPath: null,
    batchSize: INDEXER_EMBEDDING_POLICY.batchSize,
    embeddingCacheDir: cacheDir,
    embeddingPolicy: INDEXER_EMBEDDING_POLICY,
    embeddingBudget: { maxDocuments: 300, maxChunks: 5000, maxTokens: 1_000_000, maxDurationMs: 290_000 },
    onPhase: (name, extra) => recordEvent(name, extra),
  });
  recordEvent('validation');
  const valStart = performance.now();
  const validation = await validateSnapshotCandidate({
    snapshotDir: build.stagedDir,
    previousSnapshotDir: OLD_SNAPSHOT,
    requireExcerpts: true,
    expectedEmbedding: { model: E5_MODEL_ID, dtype: 'q8', dim: E5_DIMENSIONS },
  });
  const validationMs = Math.round(performance.now() - valStart);
  recordEvent('done');
  const totalCpu = cpuNow();
  const stopped = sampler.stop();

  const phaseSegments = [];
  for (let i = 0; i < events.length - 1; i++) {
    const a = events[i];
    const b = events[i + 1];
    const wallMs = Math.max(0, b.tMs - a.tMs);
    const cpuMs = Math.max(0, (b.cpuUserMs - a.cpuUserMs) + (b.cpuSystemMs - a.cpuSystemMs));
    phaseSegments.push({
      phase: a.label || a.name,
      event: a.name,
      startedAtMs: a.tMs,
      wallMs: Number(wallMs.toFixed(1)),
      cpuUserMs: Number(Math.max(0, b.cpuUserMs - a.cpuUserMs).toFixed(1)),
      cpuSystemMs: Number(Math.max(0, b.cpuSystemMs - a.cpuSystemMs).toFixed(1)),
      cpuTotalMs: Number(cpuMs.toFixed(1)),
      avgCpuPercent: wallMs > 0 ? Number(((cpuMs / wallMs) * 100).toFixed(1)) : 0,
      extra: a.extra,
    });
  }
  const totalSpanMs = Math.max(1, events[events.length - 1].tMs - events[0].tMs);

  // Isolated tokenization on 200 real chunks after model load, separated from load.
  const allChunks = JSON.parse(await readFile(path.join(WORK, 'full-coverage', 'index', 'snapshots', 'full-coverage-v1', 'chunks.json'), 'utf8'));
  const sampleChunks = allChunks.slice(0, 200).map((c) => `Sample title\n${c.text}`);
  const tokenizer = createIndexerEmbedder({ modelDir: MODEL_DIR });
  const tokenLoadStart = performance.now();
  await tokenizer.load();
  const tokenLoadMs = Math.round(performance.now() - tokenLoadStart);
  const tokCpu0 = process.cpuUsage();
  const tokStart = performance.now();
  const tokCount = await tokenizer.countTokens(sampleChunks);
  const tokWall = Math.round(performance.now() - tokStart);
  const tokCpu = process.cpuUsage(tokCpu0);

  const artifact = {
    generatedAt: new Date().toISOString(),
    scope: 'Local CPU stage profile with real E5 model + indexer session policy; production snapshot copy; no production access/load test',
    method: {
      cpuMeasurement: 'process.cpuUsage() (user+system across all process threads). Phase CPU is measured exactly at synchronous phase boundaries (onPhase callbacks); 100ms setInterval samples provide 100ms/1s/5s rolling peaks. Native inference and synchronous JS blocks the event loop, so 100ms callbacks pause during those blocks and resume with aggregate delta over the actual wall gap; boundary CPU accounting remains exact for each phase.',
      windows: ['100ms sampler', '1s rolling max (actual wall/cpu deltas)', '5s rolling max (actual wall/cpu deltas)', 'exact phase-boundary CPU/wall', 'whole-run average'],
      note: 'Short peaks are distinguished from sustained averages; local benchmark is not a production capacity guarantee.'
    },
    build: {
      totalSpanMs: Number(totalSpanMs.toFixed(1)),
      totalCpuMs: Number(((totalCpu.userMs) + totalCpu.systemMs).toFixed(1)),
      avgCpuPercent: Number(((((totalCpu.userMs) + totalCpu.systemMs) / totalSpanMs) * 100).toFixed(1)),
      peakSampledCpuPercent: stopped.samples.length ? Math.max(...stopped.samples.map((s) => s.cpuPercent)) : 0,
      rolling1s: rollingPeak(stopped.samples, 1000),
      rolling5s: rollingPeak(stopped.samples, 5000),
      peakRssMb: stopped.peakRssMb,
      events,
      phaseSegments,
      samples: stopped.samples,
      buildMetrics: build.metrics,
      buildCounts: { embeddedChunks: build.counts.embeddedChunks, cacheReused: build.counts.embeddingCacheReusedChunks, activeReused: build.counts.activeSnapshotReusedChunks },
      validation: { ok: validation.ok, passed: validation.passed, failed: validation.failed, durationMs: validationMs },
      chunksCount: build.chunksCount,
      documentsCount: build.documentsCount,
    },
    isolatedTokenization: {
      sampleChunks: sampleChunks.length,
      tokensCounted: tokCount,
      modelLoadMs: tokenLoadMs,
      tokenizationWallMs: tokWall,
      tokenizationCpuMs: Number(((tokCpu.user + tokCpu.system) / 1000).toFixed(1)),
      tokenizationAvgCpuPercent: Number(((((tokCpu.user + tokCpu.system) / 1000) / Math.max(1, tokWall)) * 100).toFixed(1)),
    },
    sessionPolicy: {
      policy: INDEXER_EMBEDDING_POLICY,
      runtimePolicy: build.metrics.embedder_runtime_policy,
      runtimePolicyReportedInManifest: build.metrics.embedding_policy,
    }
  };
  await rm(SCENARIO, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  const out = path.join(ROOT, 'docs', 'phases', 'artifacts', 'phase9-cpu-stage-profile.json');
  await writeFile(out, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({
    totalSpanMs: artifact.build.totalSpanMs, totalCpuMs: artifact.build.totalCpuMs, avgCpuPercent: artifact.build.avgCpuPercent,
    peak100ms: artifact.build.peakSampledCpuPercent, rolling1s: artifact.build.rolling1s, rolling5s: artifact.build.rolling5s,
    peakRssMb: artifact.build.peakRssMb, validation: artifact.build.validation,
    phaseSegments: phaseSegments.map((p) => ({ phase: p.phase, wallMs: p.wallMs, cpuMs: p.cpuTotalMs, avgCpu: p.avgCpuPercent })),
    isolatedTokenization: artifact.isolatedTokenization,
  }, null, 2));
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
