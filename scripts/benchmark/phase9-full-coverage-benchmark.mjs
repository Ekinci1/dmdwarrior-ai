#!/usr/bin/env node
/**
 * Phase 9 current-vs-proposed full-coverage resource benchmark (local only;
 * NOT a live/staging load test).
 *
 * For both the deployed snapshot and the simulated full-coverage snapshot:
 *  - snapshot/record disk sizes and file breakdown, total chunks
 *  - 1-changed-chunk incremental build (vector reuse + E5 model load) + validation + promotion
 *  - hot reload in a running local runtime + fresh cold start
 *  - serial search latency p50/p95/p99 on a fixed multilingual query set
 *  - concurrent search latency while an incremental sync build runs
 *  - RSS peak and CPU for each isolated child process
 */
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKER = path.join(ROOT, 'scripts', 'benchmark', 'phase9-worker.mjs');
const LATENCY_WORKER = path.join(ROOT, 'scripts', 'benchmark', 'phase9-latency-worker.mjs');
const MODEL_DIR = path.join(ROOT, 'model-cache');
const QUERIES = path.join(ROOT, 'tests', 'retrieval', 'phase9-relevance-audit.jsonl');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const CURRENT_SNAPSHOT = path.resolve(ROOT, arg('current-snapshot', ''));
const PROPOSED_SNAPSHOT = path.resolve(ROOT, arg('proposed-snapshot', ''));
const CURRENT_RECORDS = path.resolve(ROOT, arg('current-records', ''));
const PROPOSED_RECORDS = path.resolve(ROOT, arg('proposed-records', ''));
const PROPOSED_BUILD = arg('proposed-build', null) ? path.resolve(ROOT, arg('proposed-build')) : null;
const OUT = path.resolve(ROOT, arg('out', 'docs/phases/artifacts/phase9-full-coverage-resource-benchmark.json'));
if (!arg('current-snapshot', null) || !arg('proposed-snapshot', null) || !arg('current-records', null) || !arg('proposed-records', null)) {
  throw new Error('Required: --current-snapshot --proposed-snapshot --current-records --proposed-records');
}

async function dirBytes(dir) {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await dirBytes(full);
    else total += (await stat(full)).size;
  }
  return total;
}
async function snapshotFiles(dir) {
  const out = {};
  for (const name of ['documents.json', 'chunks.json', 'vectors.f32', 'lexical.json', 'lexical.bin', 'excerpts.json', 'excerpts.bin', 'manifest.json']) {
    try { out[name] = (await stat(path.join(dir, name))).size; } catch { /* optional */ }
  }
  return out;
}
async function runWorker(script, args) {
  const { stdout } = await execFileAsync(process.execPath, [script, ...args], {
    cwd: ROOT,
    maxBuffer: 32 * 1024 * 1024,
    timeout: 600_000,
  });
  const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
  return JSON.parse(lines[lines.length - 1]);
}
async function findOneChunkRecord(dir) {
  const types = await readdir(dir);
  for (const type of types) {
    const typeDir = path.join(dir, type);
    let locales;
    try { locales = await readdir(typeDir); } catch { continue; }
    for (const locale of locales) {
      const localeDir = path.join(typeDir, locale);
      let files;
      try { files = (await readdir(localeDir)).filter((f) => f.endsWith('.json')).sort(); } catch { continue; }
      for (const file of files) {
        const full = path.join(localeDir, file);
        const rec = JSON.parse(await readFile(full, 'utf8'));
        if (rec.status === 'published' && Array.isArray(rec.chunks) && rec.chunks.length === 1 && rec.chunks[0]?.text) {
          return { full, rec };
        }
      }
    }
  }
  return null;
}
async function copySnapshotSource(srcDir, dstDir) {
  await cp(srcDir, dstDir, { recursive: true });
}

async function benchmarkDataset(label, { snapshotDir, recordsDir }) {
  const manifest = JSON.parse(await readFile(path.join(snapshotDir, 'manifest.json'), 'utf8'));
  const baseVersion = manifest.index_version || `${label}-base`;
  const tmp = await mkdtemp(path.join(os.tmpdir(), `dmdw-fcb-${label}-`));
  const tempRecords = path.join(tmp, 'records');
  const tempData = path.join(tmp, 'data');
  const tempIndex = path.join(tempData, 'index');
  const tempBase = path.join(tempIndex, 'snapshots', baseVersion);
  const nextVersion = 'bench-fullcov-next-v1';
  try {
    const copyStart = performance.now();
    await cp(recordsDir, tempRecords, { recursive: true });
    await copySnapshotSource(snapshotDir, tempBase);
    await writeFile(path.join(tempIndex, 'ACTIVE.json'), JSON.stringify({
      active: `snapshots/${baseVersion}`, index_version: baseVersion, updated_at: new Date().toISOString(),
    }, null, 2) + '\n');
    const copyMs = performance.now() - copyStart;

    // Serial latency on the base snapshot (no concurrent build).
    const serialLatency = await runWorker(LATENCY_WORKER, [
      '--snapshot', snapshotDir, '--model-dir', MODEL_DIR, '--queries', QUERIES, '--max-queries', '120', '--rounds', '2',
    ]);

    // Simulate a 1-chunk content update for the incremental sync build.
    const picked = await findOneChunkRecord(tempRecords);
    if (!picked) throw new Error(`${label}: no single-chunk record found`);
    const newText = `${picked.rec.chunks[0].text.trim()} Full-coverage benchmark update sentence.`;
    picked.rec.chunks[0].text = newText;
    picked.rec.chunks[0].text_hash = sha256(newText);
    picked.rec.content_hash = sha256(`${picked.rec.title}|${picked.rec.description}|${newText}`);
    await writeFile(picked.full, JSON.stringify(picked.rec, null, 2) + '\n', 'utf8');

    // Start the incremental build and run latency queries concurrently.
    const buildPromise = runWorker(WORKER, [
      '--mode', 'build', '--records-dir', tempRecords, '--index-root', tempIndex,
      '--model-dir', MODEL_DIR, '--reuse-from', tempBase, '--version', nextVersion,
    ]);
    await new Promise((r) => setTimeout(r, 750));
    const concurrentLatency = await runWorker(LATENCY_WORKER, [
      '--snapshot', snapshotDir, '--model-dir', MODEL_DIR, '--queries', QUERIES, '--max-queries', '120', '--rounds', '1',
    ]);
    const build = await buildPromise;

    const hotreload = await runWorker(WORKER, [
      '--mode', 'hotreload', '--data-dir', tempData, '--model-dir', MODEL_DIR, '--next-version', nextVersion,
    ]);
    const startup = await runWorker(WORKER, [
      '--mode', 'startup', '--data-dir', tempData, '--model-dir', MODEL_DIR,
    ]);

    const baseSnapshotBytes = await dirBytes(snapshotDir);
    const recordsBytes = await dirBytes(recordsDir);
    return {
      label,
      dataset: {
        snapshot_version: baseVersion,
        documents: manifest.doc_count,
        chunks: manifest.chunk_count,
        base_snapshot_mb: Number((baseSnapshotBytes / 1048576).toFixed(2)),
        base_snapshot_files_bytes: await snapshotFiles(snapshotDir),
        records_mb: Number((recordsBytes / 1048576).toFixed(2)),
        simulated_change: { type: 'updated_existing_document', document_id: picked.rec.document_id, changed_chunks: 1 },
        temp_copy_ms: Number(copyMs.toFixed(1)),
      },
      incremental_build: {
        build_ms: build.build_ms,
        validation_ms: build.validation_ms,
        promote_ms: build.promote_ms,
        total_ms: build.total_ms,
        embedded_chunks: build.embedded_chunks,
        reused_chunks: build.reused_chunks,
        documents: build.documents,
        chunks: build.chunks,
        build_metrics: build.build_metrics,
        validation: build.validation,
        snapshot_mb: build.disk.snapshot_mb,
        excerpts_mb: build.disk.excerpts_mb,
        resources: build.resources,
        cpu_user_ms: build.cpu_user_ms,
        cpu_system_ms: build.cpu_system_ms,
        cpu_total_ms: build.cpu_total_ms,
      },
      hot_reload: {
        startup_ms: hotreload.startup_ms,
        reload_ms: hotreload.reload_ms,
        total_ms: hotreload.total_ms,
        reload: hotreload.reload,
        health_before: hotreload.health_before,
        health_after: hotreload.health_after,
        rss_after_start_mb: hotreload.rss_after_start_mb,
        resources: hotreload.resources,
        cpu_total_ms: hotreload.cpu_total_ms,
        reload_cpu_total_ms: hotreload.reload_cpu_total_ms,
      },
      cold_start: {
        startup_ms: startup.startup_ms,
        health: startup.health,
        search: startup.search,
        resources: startup.resources,
        cpu_total_ms: startup.cpu_total_ms,
      },
      search_latency_serial: serialLatency,
      concurrent_api_and_sync: {
        search_latency_while_build: concurrentLatency,
        build_peak_rss_mb: build.resources.rss_peak_mb,
        search_peak_rss_mb: concurrentLatency.resources.rss_peak_mb,
        combined_peak_rss_mb: Number((build.resources.rss_peak_mb + concurrentLatency.resources.rss_peak_mb).toFixed(1)),
        build_cpu_total_ms: build.cpu_total_ms,
        search_cpu_total_ms: concurrentLatency.cpu.total_ms,
        note: 'Two separate local child processes (sync build + runtime search) measured on the same machine; combined peak RSS is the sum of both process peaks.',
      },
    };
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 }).catch(() => {});
  }
}

const current = await benchmarkDataset('current', { snapshotDir: CURRENT_SNAPSHOT, recordsDir: CURRENT_RECORDS });
const proposed = await benchmarkDataset('proposed', { snapshotDir: PROPOSED_SNAPSHOT, recordsDir: PROPOSED_RECORDS });
let migrationBuild = null;
if (PROPOSED_BUILD) {
  try { migrationBuild = JSON.parse(await readFile(PROPOSED_BUILD, 'utf8')); } catch { /* optional */ }
}
const artifact = {
  generatedAt: new Date().toISOString(),
  scope: 'local only - NO live/staging load test; current deployed snapshot copy vs simulated full-coverage snapshot using local E5 q8 model',
  environment: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpu: os.cpus()?.[0]?.model || null,
    cpuCount: os.cpus()?.length || null,
    totalMemoryMb: Math.round(os.totalmem() / 1048576),
    hosting_limits_reference: { ram_mb: 6144, cost_usd: 0, shared_sites: 9 },
  },
  full_coverage_migration_build: migrationBuild ? {
    documents: migrationBuild.documents,
    chunks: migrationBuild.chunks,
    counts: migrationBuild.counts,
    metrics: migrationBuild.metrics,
    lexical: migrationBuild.lexical,
    validation: migrationBuild.validation,
    manifest_files: migrationBuild.manifestFiles,
    records_ms: migrationBuild.records_ms,
    total_ms: migrationBuild.total_ms,
  } : null,
  current,
  proposed,
  comparison: {
    documents: { current: current.dataset.documents, proposed: proposed.dataset.documents },
    chunks: { current: current.dataset.chunks, proposed: proposed.dataset.chunks },
    snapshot_mb: { current: current.dataset.base_snapshot_mb, proposed: proposed.dataset.base_snapshot_mb },
    records_mb: { current: current.dataset.records_mb, proposed: proposed.dataset.records_mb },
    incremental_build_ms: { current: current.incremental_build.total_ms, proposed: proposed.incremental_build.total_ms },
    incremental_build_rss_peak_mb: { current: current.incremental_build.resources.rss_peak_mb, proposed: proposed.incremental_build.resources.rss_peak_mb },
    cold_start_ms: { current: current.cold_start.startup_ms, proposed: proposed.cold_start.startup_ms },
    cold_start_rss_peak_mb: { current: current.cold_start.resources.rss_peak_mb, proposed: proposed.cold_start.resources.rss_peak_mb },
    hot_reload_ms: { current: current.hot_reload.reload_ms, proposed: proposed.hot_reload.reload_ms },
    search_p50_ms: { current: current.search_latency_serial.latency_ms.p50, proposed: proposed.search_latency_serial.latency_ms.p50 },
    search_p95_ms: { current: current.search_latency_serial.latency_ms.p95, proposed: proposed.search_latency_serial.latency_ms.p95 },
    search_p99_ms: { current: current.search_latency_serial.latency_ms.p99, proposed: proposed.search_latency_serial.latency_ms.p99 },
    concurrent_p95_ms: {
      current: current.concurrent_api_and_sync.search_latency_while_build.latency_ms.p95,
      proposed: proposed.concurrent_api_and_sync.search_latency_while_build.latency_ms.p95,
    },
    concurrent_combined_peak_rss_mb: {
      current: current.concurrent_api_and_sync.combined_peak_rss_mb,
      proposed: proposed.concurrent_api_and_sync.combined_peak_rss_mb,
    },
  },
};
await writeFile(OUT, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ out: OUT, comparison: artifact.comparison }, null, 2));
