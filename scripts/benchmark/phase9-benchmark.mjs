#!/usr/bin/env node
/**
 * Phase 9 full-scale local resource benchmark (NO live/staging load test).
 * Uses the real local dataset (9,030 docs / 40,736 chunks) copied to a temp dir,
 * simulates a 1-document content update, then measures in isolated child processes:
 *  - incremental snapshot build (vector reuse + E5 model load for changed chunk)
 *  - candidate snapshot validation
 *  - hot reload in a running local runtime (restart-free)
 *  - fresh application restart loading the new-format snapshot
 * Writes docs/phases/artifacts/phase9-resource-benchmark.json.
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
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');
const DATA_DIR = path.join(ROOT, 'local-data');
const INDEX_ROOT = path.join(DATA_DIR, 'index');
const RECORDS_DIR = path.join(DATA_DIR, 'content', 'records');
const INVENTORY = path.join(DATA_DIR, 'inventory', 'inventory.json');
const MODEL_DIR = path.join(ROOT, 'model-cache');
const NEXT_VERSION = 'bench-live-v1';
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

async function dirBytes(dir) {
  let total = 0;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await dirBytes(full);
    else total += (await stat(full)).size;
  }
  return total;
}

async function runWorker(args) {
  const { stdout } = await execFileAsync(process.execPath, [WORKER, ...args], {
    cwd: ROOT,
    maxBuffer: 16 * 1024 * 1024,
    timeout: 300_000,
  });
  const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
  return JSON.parse(lines[lines.length - 1]);
}

async function findOneChunkRecord(dir) {
  const types = await readdir(dir);
  for (const type of types) {
    const locales = await readdir(path.join(dir, type));
    for (const locale of locales) {
      const files = (await readdir(path.join(dir, type, locale))).filter((f) => f.endsWith('.json')).sort();
      for (const file of files) {
        const full = path.join(dir, type, locale, file);
        const rec = JSON.parse(await readFile(full, 'utf8'));
        if (rec.status === 'published' && Array.isArray(rec.chunks) && rec.chunks.length === 1 && rec.chunks[0]?.text) {
          return { full, rec };
        }
      }
    }
  }
  return null;
}

async function main() {
  const active = JSON.parse(await readFile(path.join(INDEX_ROOT, 'ACTIVE.json'), 'utf8'));
  const activeVersion = active.index_version;
  const baseSnapshotDir = path.join(INDEX_ROOT, 'snapshots', activeVersion);
  const baseManifest = JSON.parse(await readFile(path.join(baseSnapshotDir, 'manifest.json'), 'utf8'));
  if (baseManifest.doc_count !== 9030 || baseManifest.chunk_count !== 40736) {
    throw new Error(`Expected real dataset 9,030 docs / 40,736 chunks; found ${baseManifest.doc_count}/${baseManifest.chunk_count} (${activeVersion}).`);
  }

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-phase9-bench-'));
  const tempRecords = path.join(tmp, 'records');
  const tempData = path.join(tmp, 'data');
  const tempIndex = path.join(tempData, 'index');
  const tempBase = path.join(tempIndex, 'snapshots', activeVersion);
  try {
    const copyStart = performance.now();
    await cp(RECORDS_DIR, tempRecords, { recursive: true });
    await cp(baseSnapshotDir, tempBase, { recursive: true });
    await writeFile(path.join(tempIndex, 'ACTIVE.json'), JSON.stringify({
      active: `snapshots/${activeVersion}`,
      index_version: activeVersion,
      updated_at: new Date().toISOString(),
    }, null, 2) + '\n');
    const copyMs = performance.now() - copyStart;

    // Simulate one changed existing document while preserving 9,030 docs / 40,736 chunks.
    const picked = await findOneChunkRecord(tempRecords);
    if (!picked) throw new Error('No single-chunk record found for benchmark update simulation');
    const updatedText = `${picked.rec.chunks[0].text.trim()} Phase 9 benchmark update sentence.`;
    picked.rec.chunks[0].text = updatedText;
    picked.rec.chunks[0].text_hash = sha256(updatedText);
    picked.rec.content_hash = sha256(`${picked.rec.title}|${picked.rec.description}|${updatedText}`);
    await writeFile(picked.full, JSON.stringify(picked.rec, null, 2) + '\n', 'utf8');

    const build = await runWorker([
      '--mode', 'build',
      '--records-dir', tempRecords,
      '--index-root', tempIndex,
      '--model-dir', MODEL_DIR,
      '--reuse-from', tempBase,
      '--inventory', INVENTORY,
      '--version', NEXT_VERSION,
    ]);

    const hotreload = await runWorker([
      '--mode', 'hotreload',
      '--data-dir', tempData,
      '--model-dir', MODEL_DIR,
      '--next-version', NEXT_VERSION,
    ]);

    const startup = await runWorker([
      '--mode', 'startup',
      '--data-dir', tempData,
      '--model-dir', MODEL_DIR,
    ]);

    const disk = {
      copied_base_snapshot_mb: Number(((await dirBytes(tempBase)) / 1048576).toFixed(1)),
      copied_records_mb: Number(((await dirBytes(tempRecords)) / 1048576).toFixed(1)),
      new_snapshot_mb: build.disk.snapshot_mb,
      new_snapshot_excerpts_mb: build.disk.excerpts_mb,
      new_snapshot_bytes: build.disk.snapshot_bytes,
      temp_total_mb: Number(((await dirBytes(tmp)) / 1048576).toFixed(1)),
      local_active_snapshot_mb: Number(((await dirBytes(baseSnapshotDir)) / 1048576).toFixed(1)),
      local_model_cache_mb: Number(((await dirBytes(MODEL_DIR)) / 1048576).toFixed(1)),
      local_records_mb: Number(((await dirBytes(RECORDS_DIR)) / 1048576).toFixed(1)),
      note: 'Disk figures are raw bytes of files written/read in this local benchmark; production retention keeps base snapshot + last 5 live snapshots.',
    };

    const report = {
      generatedAt: new Date().toISOString(),
      scope: 'local only — no live/staging load test; real local dataset + local E5 q8 model',
      environment: {
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        cpu: os.cpus()?.[0]?.model || null,
        cpuCount: os.cpus()?.length || null,
        totalMemoryMb: Math.round(os.totalmem() / 1048576),
      },
      dataset: {
        active_snapshot: activeVersion,
        documents: baseManifest.doc_count,
        chunks: baseManifest.chunk_count,
        simulated_change: { type: 'updated_existing_document', document_id: picked.rec.document_id, changed_chunks: 1 },
        temp_copy_ms: Number(copyMs.toFixed(1)),
      },
      stages: { build, hotreload, startup },
      disk,
      notes: [
        'Build stage is a separate child process: model load + 1-chunk embedding + vector reuse + lexical index + excerpts sidecar + staged checksum verification + candidate validation + promotion (not activation).',
        'Hot reload stage starts a fresh runtime on the previous snapshot, swaps ACTIVE.json to the new snapshot and measures runtime.indexHolder.checkNow() including full snapshot checksum verification and SearchEngine swap; LAST_GOOD is updated only after successful takeover.',
        'Startup stage measures a fresh application process loading the new-format snapshot.',
        'All temporary copies/stages are removed after the benchmark.',
      ],
      artifacts: { output: 'docs/phases/artifacts/phase9-resource-benchmark.json' },
    };
    await (await import('node:fs/promises')).mkdir(ARTIFACTS, { recursive: true });
    await writeFile(path.join(ARTIFACTS, 'phase9-resource-benchmark.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({
      dataset: report.dataset,
      build: { total_ms: build.total_ms, build_ms: build.build_ms, validation_ms: build.validation_ms, promote_ms: build.promote_ms, embedded_chunks: build.embedded_chunks, reused_chunks: build.reused_chunks, rss_peak_mb: build.resources.rss_peak_mb, cpu_total_ms: build.cpu_total_ms, snapshot_mb: build.disk.snapshot_mb },
      hotreload: { startup_ms: hotreload.startup_ms, reload_ms: hotreload.reload_ms, rss_peak_mb: hotreload.resources.rss_peak_mb, reload_cpu_total_ms: hotreload.reload_cpu_total_ms, health_after: hotreload.health_after, last_good_version: hotreload.last_good_version },
      startup: { startup_ms: startup.startup_ms, rss_peak_mb: startup.resources.rss_peak_mb, health: startup.health },
      disk,
    }, null, 2));
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  }
}

main().catch((err) => {
  console.error(`[benchmark:phase9] failed (${err?.name || 'Error'}): ${err?.message || err}`);
  if (err?.stderr) console.error(String(err.stderr).slice(-2000));
  process.exitCode = 1;
});
