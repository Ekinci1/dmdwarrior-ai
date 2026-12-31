#!/usr/bin/env node
/**
 * Production-safe Clinical Trials country metadata backfill (Phase 9 relevance).
 *
 * Operates ONLY on the given persistent DATA_DIR (on production:
 * /home/u574320886/dmdwarrior-ai-runtime/local-data):
 *   1. Reads the CURRENT production record store; no local-data snapshot or
 *      local record file is uploaded/overlaid.
 *   2. Resolves verified `trial.countries` from published Clinical Trials Hub
 *      JSON-LD (one page per trial translation group, preferring the English
 *      URL). `--fetch-live` fetches read-only from the allowlisted HTTPS source;
 *      without it only the existing DATA_DIR/raw/pages cache is read.
 *   3. Dry-run is the default. `--apply` acquires sync.lock + ops.lock, backs up
 *      every changed record file, and atomically writes only `trial.countries`
 *      into the current trial records (newer content/chunks/dates untouched).
 *   4. `--build-snapshot` (requires --apply) builds a new snapshot from the
 *      current production record store, reusing vectors from the current active
 *      production snapshot, validates it against the current active snapshot,
 *      then atomically activates it. The previous snapshot is kept for rollback.
 *
 * Usage:
 *   node scripts/index/backfill-trial-countries.mjs --data-dir <DATA_DIR> [--dry-run]
 *   node scripts/index/backfill-trial-countries.mjs --data-dir <DATA_DIR> --apply --fetch-live
 *   node scripts/index/backfill-trial-countries.mjs --data-dir <DATA_DIR> --apply --fetch-live --build-snapshot --model-dir <MODEL_DIR>
 */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDataDir, resolveModelDir, resolveContentPaths, resolveIndexPaths } from '../../src/config/paths.js';
import { RecordStore, sha256Hex } from '../../src/indexer/records.js';
import {
  extractVerifiedCountriesFromHtml,
  groupTrialRecords,
  mergeTrialCountries,
} from '../../src/indexer/trial-countries-backfill.js';
import { acquireLock } from '../../src/indexer/lock.js';
import { fetchPageOutcome } from '../../src/indexer/sources/fetch-page.js';
import { createRateLimiter } from '../../src/indexer/sources/http.js';
import { resolveActiveSnapshot } from '../../src/indexer/snapshot.js';
import { buildIncrementalSnapshot } from '../../src/indexer/snapshot-build.js';
import { validateSnapshotCandidate } from '../../src/indexer/snapshot-validation.js';
import { activateSnapshot, promoteStagedSnapshot, removeStagedSnapshot } from '../../src/indexer/snapshot-writer.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../../src/model/embedder.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const num = (name, fallback) => {
  const raw = arg(name, undefined);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`Invalid number for --${name}`);
  return n;
};

function timestampSlug(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}
function cacheBodyPath(cacheDir, url) {
  return path.join(cacheDir, `${createHash('sha256').update(url).digest('hex')}.body`);
}

async function main() {
  const now = new Date();
  const stamp = timestampSlug(now);
  const apply = flag('apply');
  const buildSnapshot = flag('build-snapshot');
  const fetchLive = flag('fetch-live');
  const allowPartial = flag('allow-partial');
  if (buildSnapshot && !apply) throw new Error('--build-snapshot requires --apply');
  if (flag('dry-run') && apply) throw new Error('Use either --dry-run or --apply, not both');
  const dataDir = resolveDataDir({ env: process.env, rootDir: ROOT, override: arg('data-dir', null) });
  const modelDir = resolveModelDir({ env: process.env, rootDir: ROOT, override: arg('model-dir', null) });
  const content = resolveContentPaths(dataDir);
  const indexPaths = resolveIndexPaths(dataDir);
  const cacheDir = path.resolve(ROOT, arg('cache-dir', path.join(content.rawDir, 'pages')));
  const rateMs = num('rate-ms', 350);
  const timeoutMs = num('timeout-ms', 25_000);
  const retries = num('retries', 2);
  const dtype = arg('dtype', 'q8');

  const store = new RecordStore(content.recordsDir);
  const records = await store.loadAll();
  if (records.length === 0) throw new Error(`No records found under ${content.recordsDir}`);
  const groups = groupTrialRecords(records);
  let active = null;
  try { active = await resolveActiveSnapshot(indexPaths.indexRoot); } catch { /* no active */ }
  if (buildSnapshot && !active) throw new Error('No active snapshot found; --build-snapshot requires a current production active snapshot');

  const report = {
    generated_at: now.toISOString(),
    mode: apply ? 'apply' : 'dry_run',
    data_dir: path.relative(ROOT, dataDir).replaceAll('\\', '/') || '.',
    active_snapshot_before: active?.active?.active ?? null,
    active_index_version_before: active?.active?.index_version ?? null,
    source: fetchLive ? 'live_public_html' : 'raw_cache',
    records_total: records.length,
    trial_groups: groups.length,
    groups_fetched: 0,
    groups_no_verified_locations: 0,
    failures: [],
    warnings: [],
    records_changed: 0,
    records_unchanged: 0,
    records_no_trial_metadata: 0,
    changes: [],
    backup_dir: null,
    snapshot: null,
    locks: { sync: false, ops: false },
  };
  const updates = []; // { before, updated, document_id, countries_before, countries_after, fetch_url }

  let syncLock = null;
  let opsLock = null;
  try {
    if (apply) {
      syncLock = await acquireLock(content.syncLockPath, { staleAfterMs: 6 * 3_600_000, attempts: 1 });
      report.locks.sync = syncLock.acquired;
      if (!syncLock.acquired) {
        const err = new Error('sync lock is busy (cron/sync in progress or stale lock); pause the AI Cron Job and retry');
        err.exitCode = 2;
        throw err;
      }
      opsLock = await acquireLock(indexPaths.opsLockPath, { staleAfterMs: 30 * 60_000, attempts: 1 });
      report.locks.ops = opsLock.acquired;
      if (!opsLock.acquired) {
        const err = new Error('index ops lock is busy (rollback/activation in progress); retry later');
        err.exitCode = 2;
        throw err;
      }
    }

    const limiter = createRateLimiter({ minIntervalMs: Math.max(0, rateMs) });
    for (const group of groups) {
      const url = group.fetch_url;
      if (!url) {
        report.failures.push({ translation_group_id: group.translation_group_id, error: 'missing_url' });
        continue;
      }
      let html;
      if (fetchLive) {
        const outcome = await fetchPageOutcome(url, {
          cacheDir: null, useCache: false, saveCache: false, limiter, timeoutMs, maxBytes: 4_000_000, retries, baseDelayMs: 1_000,
        });
        if (outcome.outcome !== 'ok' || typeof outcome.html !== 'string') {
          report.failures.push({
            translation_group_id: group.translation_group_id, source_id: group.source_id, url,
            outcome: outcome.outcome || 'fetch_failed', status: outcome.status ?? null, error: outcome.error || null,
          });
          continue;
        }
        html = outcome.html;
      } else {
        try {
          html = await readFile(cacheBodyPath(cacheDir, url), 'utf8');
        } catch {
          report.failures.push({
            translation_group_id: group.translation_group_id, source_id: group.source_id, url,
            outcome: 'cache_missing', error: 'cached public HTML not found; use --fetch-live or --cache-dir',
          });
          continue;
        }
      }
      report.groups_fetched++;
      const extracted = extractVerifiedCountriesFromHtml(html);
      if (!extracted.ok) {
        if (extracted.hasStudy && extracted.issues.includes('missing_verified_study_locations')) {
          // Published MedicalStudy exists but no verified studyLocation: do not invent a country.
          report.groups_no_verified_locations++;
          report.warnings.push({ translation_group_id: group.translation_group_id, warning: 'no_verified_study_locations' });
          for (const rec of group.records) {
            const merged = mergeTrialCountries(rec, []);
            if (merged.reason === 'missing_trial_metadata') report.records_no_trial_metadata++;
            else report.records_unchanged++;
          }
          continue;
        }
        report.failures.push({
          translation_group_id: group.translation_group_id, source_id: group.source_id, url,
          outcome: 'adapter_failed', error: extracted.issues.join(','),
        });
        continue;
      }
      for (const rec of group.records) {
        const merged = mergeTrialCountries(rec, extracted.countries);
        if (merged.reason === 'missing_trial_metadata') { report.records_no_trial_metadata++; continue; }
        if (!merged.changed) { report.records_unchanged++; continue; }
        report.records_changed++;
        updates.push({
          before: rec,
          updated: merged.record,
          translation_group_id: group.translation_group_id,
          document_id: rec.document_id,
          countries_before: merged.before || [],
          countries_after: merged.countries,
        });
      }
    }

    if (report.failures.length > 0 && !allowPartial) {
      const err = new Error(`Stopped before writing: ${report.failures.length} trial group(s) could not be verified (use --allow-partial only if explicitly approved)`);
      err.exitCode = 3;
      throw err;
    }

    report.changes = updates.map((u) => ({
      document_id: u.document_id,
      translation_group_id: u.translation_group_id,
      countries_before: u.countries_before,
      countries_after: u.countries_after,
    }));

    if (apply) {
      if (updates.length > 0) {
        const backupDir = path.join(dataDir, 'backups', `trial-countries-${stamp}`);
        report.backup_dir = backupDir;
        const backupManifest = {
          generated_at: now.toISOString(),
          active_snapshot_before: report.active_snapshot_before,
          active_index_version_before: report.active_index_version_before,
          data_dir: report.data_dir,
          record_count: updates.length,
          records: updates.map((u) => ({
            document_id: u.document_id,
            file: path.relative(content.recordsDir, store.pathFor(u.before)).replaceAll('\\', '/'),
            countries_before: u.countries_before,
            countries_after: u.countries_after,
          })),
        };
        for (const u of updates) {
          const relative = path.relative(content.recordsDir, store.pathFor(u.before));
          const dest = path.join(backupDir, 'content', 'records', relative);
          await mkdir(path.dirname(dest), { recursive: true });
          await copyFile(store.pathFor(u.before), dest);
        }
        await writeFile(path.join(backupDir, 'manifest.json'), JSON.stringify(backupManifest, null, 2) + '\n', 'utf8');
        if (active?.active?.active) {
          try { await copyFile(indexPaths.activePath, path.join(backupDir, 'ACTIVE.json.before')); } catch { /* optional */ }
        }
      }
      for (const u of updates) await store.write(u.updated);
    }

    if (apply && buildSnapshot) {
      const reuseFrom = path.basename(active.dir);
      const version = arg('version', `live-${stamp}`);
      if (!/^[a-zA-Z0-9._-]+$/.test(version)) throw new Error(`Invalid snapshot version: ${version}`);
      if (version === active.active.index_version || version === reuseFrom) throw new Error('New snapshot version must differ from the active production snapshot');
      const build = await buildIncrementalSnapshot({
        recordsDir: content.recordsDir,
        indexRoot: indexPaths.indexRoot,
        modelDir,
        version,
        reuseFrom,
        dtype,
        inventoryPath: content.inventoryPath,
      });
      let validation;
      try {
        validation = await validateSnapshotCandidate({
          snapshotDir: build.stagedDir,
          previousSnapshotDir: active.dir,
          allowLargeRemoval: false,
          requireExcerpts: true,
          expectedEmbedding: { model: E5_MODEL_ID, dtype, dim: E5_DIMENSIONS },
        });
        if (!validation.ok) throw new Error(`Snapshot validation failed: ${validation.failed.join(', ')}`);
        await promoteStagedSnapshot({ indexRoot: indexPaths.indexRoot, version, stagedDir: build.stagedDir });
        await activateSnapshot(indexPaths.indexRoot, version);
      } catch (err) {
        await removeStagedSnapshot(build.stagedDir);
        throw err;
      }
      report.snapshot = {
        version,
        activated: true,
        validation_ok: true,
        validation_checks: validation.passed,
        previous_snapshot: reuseFrom,
        documents: build.documentsCount,
        chunks: build.chunksCount,
        embedded_chunks: build.counts?.embeddedChunks ?? build.manifest?.build_metrics?.embedded_chunks ?? null,
        reused_chunks: build.counts?.reusedChunks ?? build.manifest?.build_metrics?.reused_chunks ?? null,
        counts: build.counts ?? null,
        files: build.files ?? null,
        metrics: build.manifest?.build_metrics ?? null,
      };
    }

    report.status = report.failures.length > 0 ? 'partial' : 'success';
    report.changed_files_hash = sha256Hex(JSON.stringify(report.changes));
  } catch (err) {
    report.status = report.status || 'failed';
    report.error = err?.message || String(err);
    process.exitCode = err?.exitCode || 1;
  } finally {
    if (opsLock?.acquired) await opsLock.release().catch(() => {});
    if (syncLock?.acquired) await syncLock.release().catch(() => {});
  }

  if (apply) {
    await mkdir(content.jobsDir, { recursive: true });
    const jobReportPath = path.join(content.jobsDir, `trial-countries-backfill-${stamp}.json`);
    await writeFile(jobReportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
    report.job_report = path.relative(ROOT, jobReportPath).replaceAll('\\', '/');
  }
  if (arg('report', null)) {
    const reportPath = path.resolve(ROOT, arg('report'));
    await mkdir(path.dirname(reportPath), { recursive: true });
    await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }
  const printable = {
    status: report.status,
    mode: report.mode,
    active_snapshot_before: report.active_snapshot_before,
    records_total: report.records_total,
    trial_groups: report.trial_groups,
    groups_fetched: report.groups_fetched,
    groups_no_verified_locations: report.groups_no_verified_locations,
    records_changed: report.records_changed,
    records_unchanged: report.records_unchanged,
    records_no_trial_metadata: report.records_no_trial_metadata,
    failures_total: report.failures.length,
    failures: report.failures.slice(0, 20),
    backup_dir: report.backup_dir,
    snapshot: report.snapshot,
    job_report: report.job_report || null,
    locks_released: true,
    error: report.error || null,
  };
  console.log(JSON.stringify(printable, null, 2));
  if (report.status === 'failed') process.exitCode = process.exitCode || 1;
}

main().catch((err) => {
  console.error('[trial-countries-backfill] failed:', err?.message || err);
  process.exitCode = err?.exitCode || 1;
});
