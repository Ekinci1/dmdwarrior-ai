#!/usr/bin/env node
/**
 * Phase 9 monitoring summary CLI (local / server shell; never a public endpoint).
 * Reads DATA_DIR/jobs/*.json, pending state, ACTIVE/LAST_GOOD and snapshot manifests.
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDataDir, resolveContentPaths, resolveIndexPaths } from '../../src/config/paths.js';
import { resolveSnapshotDir } from '../../src/indexer/snapshot.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
async function readJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; }
}

async function main() {
  const dataDir = resolveDataDir({ env: process.env, rootDir: ROOT, override: arg('data-dir', null) });
  const content = resolveContentPaths(dataDir);
  const index = resolveIndexPaths(dataDir);
  const latest = await readJson(path.join(content.jobsDir, 'latest.json'));
  const lastSuccess = await readJson(path.join(content.jobsDir, 'last-success.json'));
  const lastFailure = await readJson(path.join(content.jobsDir, 'last-failure.json'));
  const pending = await readJson(content.pendingPath);
  const active = await readJson(index.activePath);
  const lastGood = await readJson(index.lastGoodPath);
  let activeManifest = null;
  if (active?.active) {
    try {
      const dir = resolveSnapshotDir(index.indexRoot, active.active);
      activeManifest = await readJson(path.join(dir, 'manifest.json'));
    } catch { /* invalid active */ }
  }
  let cronLog;
  try {
    const st = await stat(content.cronLogPath);
    cronLog = { exists: true, bytes: st.size, mtime: new Date(st.mtimeMs).toISOString() };
  } catch {
    cronLog = { exists: false };
  }
  const reportFiles = (await readdir(content.jobsDir).catch(() => [])).filter((n) => n.endsWith('.json'));
  const summary = {
    checked_at: new Date().toISOString(),
    data_dir: dataDir,
    cron_log: cronLog,
    active_snapshot: active ? {
      index_version: active.index_version,
      active: active.active,
      updated_at: active.updated_at || null,
      created_at: activeManifest?.created_at || null,
      documents: activeManifest?.doc_count ?? null,
      chunks: activeManifest?.chunk_count ?? null,
      by_locale: activeManifest?.documents_by_locale ?? null,
      by_type: activeManifest?.documents_by_type ?? null,
      has_excerpts: Boolean(activeManifest?.files?.['excerpts.bin']),
    } : null,
    last_known_good: lastGood ? {
      index_version: lastGood.index_version,
      active: lastGood.active,
      verified_at: lastGood.verified_at || null,
    } : null,
    pending: pending ? {
      pending: pending.pending,
      add: pending.add,
      update: pending.update,
      remove: pending.remove,
      orphan_active: pending.orphan_active ?? 0,
      first_pending_at: pending.first_pending_at || null,
      generated_at: pending.generated_at || null,
    } : null,
    last_success: lastSuccess ? {
      job_id: lastSuccess.job_id,
      finished_at: lastSuccess.finished_at,
      status: lastSuccess.status,
      duration_ms: lastSuccess.duration_ms,
      counters: lastSuccess.counters,
      snapshot_version: lastSuccess.snapshot?.version || null,
      activated: lastSuccess.snapshot?.activated ?? false,
      pending_after: lastSuccess.pending?.after?.total ?? null,
      resources: lastSuccess.resources || null,
      reconcile: lastSuccess.reconcile || null,
    } : null,
    last_failure: lastFailure ? {
      job_id: lastFailure.job_id,
      finished_at: lastFailure.finished_at,
      status: lastFailure.status,
      error_class: lastFailure.error_class,
      notes: lastFailure.notes || [],
    } : null,
    latest: latest ? {
      job_id: latest.job_id,
      status: latest.status,
      error_class: latest.error_class,
      finished_at: latest.finished_at,
      pending: latest.pending?.after ?? null,
      batch: latest.batch || null,
      reconcile: latest.reconcile || null,
    } : null,
    job_report_files: reportFiles.length,
  };
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(`[sync:status] failed (${err?.name || 'Error'}): ${err?.message || 'unknown'}`);
  process.exitCode = 1;
});
