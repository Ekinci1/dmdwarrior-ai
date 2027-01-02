/**
 * Phase 9 live incremental content sync.
 * Orchestrates: lock -> sitemap/inventory -> incremental job (fetch/records/
 * checkpoint) -> durable pending detection -> staged snapshot build -> validation
 * -> atomic activation + retention -> structured job report (running runtime updates LAST_GOOD after loading).
 *
 * All stages share one absolute deadline (--max-duration-ms). Raw user queries
 * are never part of this pipeline or its logs.
 */
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { collectSitemapEntries } from './sources/sitemaps.js';
import { buildInventory, summarizeInventory } from './sources/inventory.js';
import { fetchPageOutcome } from './sources/fetch-page.js';
import { createRateLimiter } from './sources/http.js';
import { RecordStore, sha256Hex } from './records.js';
import {
  planIndexJob,
  runIndexJob,
  coverageExceptionReason,
  DEFAULT_MIGRATION_MAX_PAGES,
  MAX_MIGRATION_BLOCKED_FAILURES,
} from './job.js';
import { acquireLock } from './lock.js';
import { resolveDataDir, resolveModelDir, resolveContentPaths, resolveIndexPaths } from '../config/paths.js';
import { resolveSnapshotDir } from './snapshot.js';
import { computePendingIndexChanges, writePendingState } from './pending.js';
import { buildIncrementalSnapshot, defaultSnapshotVersion } from './snapshot-build.js';
import { validateSnapshotCandidate } from './snapshot-validation.js';
import { promoteStagedSnapshot, removeStagedSnapshot, activateSnapshot } from './snapshot-writer.js';
import { rotateFileIfNeeded, pruneJobReports, pruneSnapshots } from './log-rotation.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../model/embedder.js';
import { CURRENT_CHUNKING_VERSION } from './normalize/chunk.js';

function jobIdFor(now) {
  return `sync-${now.toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Capacity math for periodic reconciliation (4h cron = 6 runs/day, 42 runs/week). */
export function computeReconcileCapacity({ dueTotal = 0, maxPages = 300, cronIntervalHours = 4 } = {}) {
  const interval = Number.isFinite(cronIntervalHours) && cronIntervalHours > 0 ? cronIntervalHours : 4;
  const runsPerDay = 24 / interval;
  const runsPerWeek = runsPerDay * 7;
  const weeklyCapacity = maxPages * runsPerWeek;
  const due = Number.isFinite(dueTotal) && dueTotal > 0 ? dueTotal : 0;
  const requiredPagesPerRun = due > 0 ? Math.ceil(due / runsPerWeek) : 0;
  const estimatedRunsForDue = due > 0 ? Math.ceil(due / maxPages) : 0;
  const estimatedDaysForDue = estimatedRunsForDue > 0 ? Number((estimatedRunsForDue / runsPerDay).toFixed(2)) : 0;
  return {
    cron_interval_hours: interval,
    runs_per_day: runsPerDay,
    runs_per_week: runsPerWeek,
    max_pages_per_run: maxPages,
    weekly_capacity: weeklyCapacity,
    due_total: due,
    required_pages_per_run_for_window: requiredPagesPerRun,
    estimated_runs_for_due: estimatedRunsForDue,
    estimated_days_for_due: estimatedDaysForDue,
    new_content_headroom_pages_per_week: Math.max(0, weeklyCapacity - due),
    fits_window_with_max_pages: due === 0 || estimatedRunsForDue <= runsPerWeek,
  };
}

async function fileExists(p) {
  try { await access(p); return true; } catch { return false; }
}

/** Read documents from active snapshot (or LAST_GOOD fallback) with checksum verification. */
export async function readSnapshotDocuments(indexRoot) {
  for (const refFile of ['ACTIVE.json', 'LAST_GOOD.json']) {
    try {
      const ref = JSON.parse(await readFile(path.join(indexRoot, refFile), 'utf8'));
      if (!ref?.active) continue;
      const dir = resolveSnapshotDir(indexRoot, ref.active);
      const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
      const docsBuf = await readFile(path.join(dir, 'documents.json'));
      const expected = manifest.files?.['documents.json'];
      if (!expected || sha256Hex(docsBuf) !== expected.sha256) continue;
      return {
        dir,
        version: manifest.index_version,
        active: ref.active,
        manifest,
        documents: JSON.parse(docsBuf.toString('utf8')),
      };
    } catch { /* try next */ }
  }
  return { dir: null, version: null, active: null, manifest: null, documents: null };
}

/**
 * Compute progressive-migration progress metrics for job reports.
 * `coverage_percentage` is the percentage of published documents that are on
 * the current chunking version with full (>=100%) verified coverage and no
 * truncation; it must not be reported as 100% before migration completes.
 * @param {object} params
 */
export function computeMigrationProgress({
  records,
  migrationMaxPages = DEFAULT_MIGRATION_MAX_PAGES,
  cronIntervalHours = 4,
  now = new Date(),
  failedDocuments = 0,
  newContentWritten = 0,
  newContentChunkingCurrent = true,
} = {}) {
  const list = records instanceof Map ? [...records.values()] : (Array.isArray(records) ? records : []);
  const published = list.filter((rec) => rec && rec.status === 'published');
  const total = published.length;
  let legacy = 0;
  let migratedSuccessfully = 0;
  let totalChunks = 0;
  let truncated = 0;
  let coverageSum = 0;
  let coverageCount = 0;
  const coverageExceptions = [];
  for (const rec of published) {
    const chunks = Array.isArray(rec.chunks) ? rec.chunks.length : (Number.isInteger(rec.chunk_count) ? rec.chunk_count : 0);
    totalChunks += chunks;
    const coverage = Number.isFinite(rec.coverage_percentage) ? rec.coverage_percentage : null;
    if (rec.chunking_version !== CURRENT_CHUNKING_VERSION) {
      legacy++;
      continue;
    }
    if (coverage !== null) {
      coverageSum += coverage;
      coverageCount++;
    }
    const exceptionReason = coverageExceptionReason(rec);
    if (exceptionReason) {
      if (rec.chunk_truncated === true) truncated++;
      coverageExceptions.push({
        document_id: rec.document_id || null,
        reason: exceptionReason,
        coverage_percentage: coverage,
        chunk_truncated: rec.chunk_truncated === true,
        truncation_reason: rec.truncation_reason ?? null,
        chunk_count: chunks,
      });
    } else {
      migratedSuccessfully++;
    }
  }
  coverageExceptions.sort((a, b) => String(a.document_id).localeCompare(String(b.document_id)));
  const remaining = legacy;
  const unresolved = legacy + coverageExceptions.length;
  const interval = Number.isFinite(cronIntervalHours) && cronIntervalHours > 0 ? cronIntervalHours : 4;
  const limit = Math.max(1, Math.trunc(Number(migrationMaxPages) || DEFAULT_MIGRATION_MAX_PAGES));
  const estimatedRuns = remaining > 0 ? Math.ceil(remaining / limit) : 0;
  const baseDate = now instanceof Date ? now : new Date(now);
  const baseMs = Number.isFinite(baseDate.getTime()) ? baseDate.getTime() : Date.now();
  const estimatedCompletion = new Date(baseMs + estimatedRuns * interval * 3_600_000);
  const failedCount = Math.max(0, Math.trunc(Number(failedDocuments) || 0));
  return {
    chunking_version: CURRENT_CHUNKING_VERSION,
    total_documents: total,
    migrated_documents: migratedSuccessfully,
    remaining_legacy_documents: remaining,
    unresolved_documents: unresolved,
    migration_percentage: total > 0 ? Number(((migratedSuccessfully / total) * 100).toFixed(2)) : 100,
    total_chunks: totalChunks,
    fully_covered_documents: migratedSuccessfully,
    coverage_exception_documents: coverageExceptions.length,
    coverage_exceptions: coverageExceptions,
    truncated_documents: truncated,
    failed_documents: failedCount,
    coverage_percentage: total > 0 ? Number(((migratedSuccessfully / total) * 100).toFixed(2)) : 100,
    coverage_percentage_current_documents: coverageCount > 0 ? Number((coverageSum / coverageCount).toFixed(2)) : null,
    blocking_coverage_exceptions: coverageExceptions.length,
    coverage_gate_ready: remaining === 0 && coverageExceptions.length === 0 && truncated === 0 && failedCount === 0,
    migration_batch_limit: limit,
    cron_interval_hours: interval,
    estimated_remaining_runs: estimatedRuns,
    estimated_completion_date: remaining > 0 ? estimatedCompletion.toISOString() : new Date(baseMs).toISOString(),
    new_content_written_documents: Math.max(0, Math.trunc(Number(newContentWritten) || 0)),
    new_content_chunking_current: Boolean(newContentChunkingCurrent),
  };
}

function summarizePublishedRecords(records) {
  const byLocale = {};
  const byType = {};
  for (const rec of records.values()) {
    if (rec.status !== 'published') continue;
    byLocale[rec.locale] = (byLocale[rec.locale] || 0) + 1;
    byType[rec.source_type] = (byType[rec.source_type] || 0) + 1;
  }
  return { by_locale: byLocale, by_type: byType };
}

/**
 * Run one live sync cycle.
 * @param {object} params
 * @returns {Promise<{report: object, exitCode: number}>}
 */
export async function runLiveSync({
  env = process.env,
  rootDir = process.cwd(),
  dataDir = null,
  modelDir = null,
  mode = 'incremental',
  dryRun = false,
  trigger = 'manual',
  maxPages = 300,
  maxDurationMs = 300_000,
  concurrency = 2,
  rateMs = 350,
  timeoutMs = 25_000,
  retries = 2,
  baseDelayMs = 1_000,
  reconcileAfterHours = 168,
  cronIntervalHours = 4,
  unknownLastmodRefreshHours = 24,
  migrationMaxPages = DEFAULT_MIGRATION_MAX_PAGES,
  maxMigrationBlockedFailures = MAX_MIGRATION_BLOCKED_FAILURES,
  allowLargeRemoval = false,
  keepSnapshots = 5,
  forceRebuild = false,
  jobRetention = { maxFiles: 200, maxAgeDays: 30 },
  cronLogMaxBytes = 5 * 1024 * 1024,
  cronLogBackups = 3,
  allowEmptyRecords = false,
  deps = {},
} = {}) {
  if (trigger !== 'cron' && trigger !== 'manual') {
    throw new Error(`Invalid trigger "${String(trigger)}" (expected "cron" or "manual")`);
  }
  const nowFn = deps.now || (() => new Date());
  const startedAtDate = nowFn();
  const jobId = jobIdFor(startedAtDate);
  const startedMs = Date.now();
  const deadlineAt = Number.isFinite(maxDurationMs) && maxDurationMs > 0 ? startedMs + maxDurationMs : null;
  const resolvedDataDir = resolveDataDir({ env, rootDir, override: dataDir });
  const resolvedModelDir = resolveModelDir({ env, rootDir, override: modelDir });
  const contentPaths = resolveContentPaths(resolvedDataDir);
  const indexPaths = resolveIndexPaths(resolvedDataDir);
  const sitemapFetcher = deps.collectSitemapEntries || collectSitemapEntries;
  const sitemapCacheDir = path.join(contentPaths.rawDir, 'sitemaps');
  const pageFetcherFactory = deps.createPageFetcher || ((limiter) => (url) => fetchPageOutcome(url, {
    cacheDir: path.join(contentPaths.rawDir, 'pages'),
    useCache: false,
    saveCache: false,
    limiter,
    timeoutMs,
    maxBytes: 4_000_000,
    retries,
    baseDelayMs,
  }));

  const memStart = process.memoryUsage();
  const cpuStart = process.cpuUsage();
  let peakRss = memStart.rss;
  const sampler = setInterval(() => {
    try { peakRss = Math.max(peakRss, process.memoryUsage().rss); } catch { /* noop */ }
  }, 250);
  if (typeof sampler.unref === 'function') sampler.unref();

  const report = {
    job_id: jobId,
    trigger,
    mode,
    dry_run: Boolean(dryRun),
    started_at: startedAtDate.toISOString(),
    finished_at: null,
    duration_ms: 0,
    status: 'running',
    error_class: null,
    deadline: { max_duration_ms: maxDurationMs, exceeded: false, exceeded_phase: null },
    lock: { acquired: false, path: null },
    plan: null,
    reconcile: null,
    migration: null,
    migration_progress: null,
    migration_halted: null,
    batch: { max_pages: maxPages, processed: 0, deferred: 0, duration_limit_reached: false },
    counters: { added: 0, updated: 0, removed: 0, unchanged: 0, kept: 0, skipped_unchanged: 0, failed: 0, failed_transient: 0, failed_blocked: 0 },
    failures: [],
    warnings: [],
    pending: { before: null, after: null },
    snapshot: {
      needed: false,
      built: false,
      version: null,
      previous: null,
      validation: null,
      activated: false,
      embedded_chunks: 0,
      reused_chunks: 0,
      documents: 0,
      chunks: 0,
      metrics: null,
    },
    counts: { by_locale: {}, by_type: {} },
    resources: null,
    retention: { snapshots: null, jobs: null, cron_log: null },
    notes: [],
  };

  let syncLock = null;
  let opsLock = null;
  let controller = null;
  let deadlineTimer = null;
  let exitCode = 0;

  const checkDeadline = (phase) => {
    if (deadlineAt !== null && Date.now() >= deadlineAt) {
      report.deadline.exceeded = true;
      report.deadline.exceeded_phase = report.deadline.exceeded_phase || phase;
      return true;
    }
    return false;
  };

  async function writeReportFiles() {
    if (dryRun) return;
    await mkdir(contentPaths.jobsDir, { recursive: true });
    const reportPath = path.join(contentPaths.jobsDir, `${jobId}.json`);
    await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
    await writeFile(path.join(contentPaths.jobsDir, 'latest.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
    if (report.status === 'success' || report.status === 'interrupted') {
      await writeFile(path.join(contentPaths.jobsDir, 'last-success.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
    } else {
      await writeFile(path.join(contentPaths.jobsDir, 'last-failure.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
    }
  }

  async function finalize() {
    clearInterval(sampler);
    if (deadlineTimer) clearTimeout(deadlineTimer);
    const memEnd = process.memoryUsage();
    const cpu = process.cpuUsage(cpuStart);
    peakRss = Math.max(peakRss, memEnd.rss);
    report.resources = {
      scope: 'sync process only (server CPU/RAM via hPanel)',
      rss_start_mb: Number((memStart.rss / 1048576).toFixed(1)),
      rss_peak_mb: Number((peakRss / 1048576).toFixed(1)),
      rss_end_mb: Number((memEnd.rss / 1048576).toFixed(1)),
      heap_used_mb: Number((memEnd.heapUsed / 1048576).toFixed(1)),
      cpu_user_ms: Number((cpu.user / 1000).toFixed(1)),
      cpu_system_ms: Number((cpu.system / 1000).toFixed(1)),
    };
    report.duration_ms = Date.now() - startedMs;
    report.finished_at = nowFn().toISOString();
    if (!dryRun) {
      try {
        report.retention.cron_log = await rotateFileIfNeeded(contentPaths.cronLogPath, {
          maxBytes: cronLogMaxBytes,
          backups: cronLogBackups,
        });
      } catch { /* non-fatal */ }
      await writeReportFiles();
      try {
        report.retention.jobs = await pruneJobReports(contentPaths.jobsDir, {
          maxFiles: jobRetention.maxFiles ?? 200,
          maxAgeDays: jobRetention.maxAgeDays ?? 30,
          now: Date.now(),
        });
      } catch { /* non-fatal */ }
    }
    if (opsLock?.acquired) await opsLock.release().catch(() => {});
    if (syncLock?.acquired) await syncLock.release().catch(() => {});
    return { report, exitCode };
  }

  try {
    if (checkDeadline('start')) {
      report.status = 'interrupted';
      report.error_class = 'deadline_exceeded';
      return await finalize();
    }

    if (!dryRun) {
      await mkdir(resolvedDataDir, { recursive: true });
      syncLock = await acquireLock(contentPaths.syncLockPath, { staleAfterMs: deps.lockStaleMs || 6 * 3_600_000 });
      report.lock = { acquired: syncLock.acquired, path: contentPaths.syncLockPath };
      if (!syncLock.acquired) {
        report.status = 'lock_busy';
        report.error_class = 'sync_lock_busy';
        exitCode = 2;
        return await finalize();
      }
      // Clean stale stage temp dirs under index ops coordination when possible.
      opsLock = await acquireLock(indexPaths.opsLockPath, { staleAfterMs: 30 * 60_000 });
      if (opsLock.acquired) {
        await pruneSnapshots({
          indexRoot: indexPaths.indexRoot,
          keep: Number.MAX_SAFE_INTEGER,
          removeStaleTempsMs: 3_600_000,
        }).catch(() => {});
        await opsLock.release().catch(() => {});
        opsLock = null;
      }
    }

    const store = new RecordStore(contentPaths.recordsDir);
    let recordsBefore = await store.loadMap();
    if (recordsBefore.size === 0 && !allowEmptyRecords) {
      report.status = 'failed';
      report.error_class = 'record_store_empty';
      report.notes.push('Durable record store is empty; seed DATA_DIR/content/records before running live sync.');
      exitCode = 1;
      return await finalize();
    }

    const activeInfo = await readSnapshotDocuments(indexPaths.indexRoot);
    report.snapshot.previous = activeInfo.version;
    const pendingBefore = computePendingIndexChanges({ records: recordsBefore, activeDocuments: activeInfo.documents || [] });
    report.pending.before = pendingBefore;
    report.snapshot.needed = pendingBefore.total > 0 || forceRebuild;

    // ---- Sitemap + inventory (read-only fetch, low volume) ----
    let sitemapResult;
    try {
      sitemapResult = await sitemapFetcher({
        cacheDir: sitemapCacheDir,
        useCache: false,
        saveCache: !dryRun,
        minIntervalMs: 250,
        timeoutMs: Math.max(timeoutMs, 30_000),
        retries,
        baseDelayMs,
        deadlineAt,
      });
    } catch (err) {
      const kind = err?.kind || err?.code || err?.name || 'unknown';
      report.sitemap_fetch = {
        error_kind: kind,
        http_status: err?.httpStatus ?? null,
        attempts: err?.attempts ?? null,
        retry_limit: retries,
      };
      if (kind === 'deadline_exceeded') {
        report.status = 'interrupted';
        report.error_class = 'deadline_exceeded';
        report.deadline.exceeded = true;
        report.deadline.exceeded_phase = 'sitemap';
        report.notes.push('Sitemap fetch stopped at the job deadline; no content was removed and the active snapshot is unchanged.');
      } else {
        report.status = 'failed';
        report.error_class = 'sitemap_fetch_failed';
        report.notes.push(`Sitemap fetch failed (${kind}${err?.attempts ? `, attempts ${err.attempts}` : ''}); no content was removed and the active snapshot is unchanged.`);
        exitCode = 1;
      }
      return await finalize();
    }
    if (!sitemapResult || !Array.isArray(sitemapResult.entries) || sitemapResult.entries.length === 0) {
      report.status = 'failed';
      report.error_class = 'sitemap_empty_or_invalid';
      report.notes.push('Empty/invalid sitemap result; removals are skipped and the active snapshot is unchanged.');
      exitCode = 1;
      return await finalize();
    }
    const inventory = buildInventory(sitemapResult.entries);
    const inventorySummary = summarizeInventory(inventory);
    if (!dryRun) {
      await mkdir(contentPaths.inventoryDir, { recursive: true });
      const invJson = JSON.stringify({
        generatedAt: nowFn().toISOString(),
        source: 'public sitemaps (read-only)',
        summary: inventorySummary,
        entries: inventory.entries,
        sitemaps: (sitemapResult.sitemaps || []).map((s) => ({ name: s.name, count: s.count })),
      });
      await writeFile(contentPaths.inventoryPath, invJson + '\n', 'utf8');
      await writeFile(path.join(contentPaths.inventoryDir, 'entries.jsonl'), inventory.entries.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
    }

    const plan = planIndexJob({
      inventory,
      records: recordsBefore,
      mode,
      limit: dryRun ? maxPages : maxPages,
      now: nowFn(),
      unknownLastmodRefreshHours,
      reconcileAfterHours,
      migrationMaxPages,
    });
    report.plan = plan.summary;
    report.reconcile = {
      ...plan.reconcile,
      capacity: computeReconcileCapacity({
        dueTotal: plan.reconcile.due_total,
        maxPages,
        cronIntervalHours,
      }),
    };
    report.pending.before = pendingBefore;

    if (dryRun) {
      report.status = 'dry_run';
      report.batch.processed = 0;
      report.batch.deferred = plan.summary.deferred;
      report.counts = summarizePublishedRecords(recordsBefore);
      report.migration_progress = computeMigrationProgress({
        records: recordsBefore,
        migrationMaxPages,
        cronIntervalHours,
        now: nowFn(),
      });
      report.notes.push('Dry-run: no records, inventory, pending state, snapshot or job files were written.');
      return await finalize();
    }

    // ---- Incremental fetch job ----
    controller = new AbortController();
    if (deadlineAt !== null) {
      deadlineTimer = setTimeout(() => {
        try { controller.abort(); } catch { /* noop */ }
      }, Math.max(0, deadlineAt - Date.now()));
      if (typeof deadlineTimer.unref === 'function') deadlineTimer.unref();
    }
    const limiter = createRateLimiter({ minIntervalMs: rateMs });
    const pageFetcher = pageFetcherFactory(limiter);
    let jobResult;
    try {
      jobResult = await runIndexJob({
        inventory,
        store,
        pageFetcher,
        mode,
        limit: maxPages,
        dryRun: false,
        now: nowFn,
        checkpointPath: contentPaths.checkpointPath,
        unknownLastmodRefreshHours,
        reconcileAfterHours,
        signal: controller.signal,
        concurrency,
        jobId,
        migrationMaxPages,
        maxMigrationBlockedFailures,
      });
    } catch (err) {
      report.status = 'failed';
      report.error_class = err?.code || err?.name || 'job_failed';
      report.notes.push('Incremental fetch job failed; records already written stay durable and pending for the next run.');
      exitCode = 1;
      return await finalize();
    } finally {
      if (deadlineTimer) { clearTimeout(deadlineTimer); deadlineTimer = null; }
    }
    report.plan = jobResult.planned;
    report.migration = {
      chunking_version: CURRENT_CHUNKING_VERSION,
      planned_upgrades: jobResult.planned?.reasons?.['refresh:chunking_version_upgrade'] || 0,
      executed_upgrades_planned: Math.max(0, (jobResult.planned?.reasons?.['refresh:chunking_version_upgrade'] || 0)
        - (jobResult.planned?.migration_batch_deferred || 0)),
      batch_limit: jobResult.planned?.migration_batch_limit || migrationMaxPages,
      batch_deferred_upgrades: jobResult.planned?.migration_batch_deferred || 0,
      deferred_upgrades: jobResult.deferred || 0,
    };
    if (jobResult.migration_halted) {
      report.migration_halted = {
        reason: jobResult.migration_halted_reason || 'repeated_blocked_fetches',
        failed_blocked: jobResult.counters?.failed_blocked ?? 0,
      };
    }
    report.reconcile = {
      ...(jobResult.reconcile || report.reconcile || {}),
      capacity: report.reconcile?.capacity || computeReconcileCapacity({
        dueTotal: jobResult.reconcile?.due_total || 0,
        maxPages,
        cronIntervalHours,
      }),
    };
    report.batch = {
      max_pages: maxPages,
      processed: jobResult.processed,
      deferred: jobResult.deferred,
      duration_limit_reached: jobResult.interrupted === true,
    };
    report.counters = jobResult.counters;
    report.failures = jobResult.failures || [];
    report.warnings = jobResult.warnings || [];
    if (jobResult.interrupted) report.notes.push('Fetch phase interrupted (batch/deadline/signal); pending records will be processed next run.');

    const recordsAfterJob = await store.loadMap();
    const pendingAfterJob = computePendingIndexChanges({ records: recordsAfterJob, activeDocuments: activeInfo.documents || [] });
    report.pending.after = pendingAfterJob;
    await writePendingState(contentPaths.pendingPath, pendingAfterJob, { now: nowFn(), activeVersion: activeInfo.version });
    report.counts = summarizePublishedRecords(recordsAfterJob);

    const failedDocumentIds = new Set((jobResult.failures || []).map((f) => f.document_id).filter(Boolean));
    const changedPublished = [...recordsAfterJob.values()].filter((after) => {
      if (!after || after.status !== 'published') return false;
      const before = recordsBefore.get(after.document_id);
      return !before
        || before.content_hash !== after.content_hash
        || before.last_fetched_at !== after.last_fetched_at
        || before.chunking_version !== after.chunking_version;
    });
    let upgradedRecords = 0;
    for (const [docId, after] of recordsAfterJob.entries()) {
      if (!after || after.status !== 'published') continue;
      const before = recordsBefore.get(docId);
      if (before && before.status === 'published'
        && before.chunking_version !== CURRENT_CHUNKING_VERSION
        && after.chunking_version === CURRENT_CHUNKING_VERSION) upgradedRecords++;
    }
    const newContentChunkingCurrent = changedPublished.every((rec) => rec.chunking_version === CURRENT_CHUNKING_VERSION);
    report.migration = {
      ...(report.migration || {
        chunking_version: CURRENT_CHUNKING_VERSION,
        planned_upgrades: 0,
        deferred_upgrades: 0,
        batch_limit: migrationMaxPages,
      }),
      upgraded_records: upgradedRecords,
      remaining_legacy_records: computeMigrationProgress({ records: recordsAfterJob, migrationMaxPages, cronIntervalHours, now: nowFn() }).remaining_legacy_documents,
    };
    report.migration_progress = computeMigrationProgress({
      records: recordsAfterJob,
      migrationMaxPages,
      cronIntervalHours,
      now: nowFn(),
      failedDocuments: failedDocumentIds.size,
      newContentWritten: changedPublished.length,
      newContentChunkingCurrent,
    });

    if (jobResult.migration_halted) {
      report.status = 'failed';
      report.error_class = 'migration_halted_repeated_blocked';
      report.notes.push('Migration halted safely after repeated blocked page fetches; durable records and pending state are retained and the active snapshot is unchanged.');
      exitCode = 1;
      return await finalize();
    }

    const snapshotNeeded = pendingAfterJob.total > 0 || forceRebuild;
    report.snapshot.needed = snapshotNeeded;

    if (!snapshotNeeded) {
      report.status = jobResult.interrupted ? 'interrupted' : 'success';
      if (report.status === 'interrupted') {
        report.deadline.exceeded = true;
        report.deadline.exceeded_phase = report.deadline.exceeded_phase || 'fetch';
        report.error_class = 'deadline_exceeded';
      }
      return await finalize();
    }

    if (jobResult.interrupted) {
      report.status = 'interrupted';
      report.deadline.exceeded = true;
      report.deadline.exceeded_phase = report.deadline.exceeded_phase || 'fetch';
      report.error_class = 'deadline_exceeded';
      return await finalize();
    }

    if (checkDeadline('build')) {
      report.status = 'interrupted';
      report.error_class = 'deadline_exceeded';
      return await finalize();
    }

    // ---- Snapshot build (staged only) ----
    let version = defaultSnapshotVersion(nowFn());
    if (await fileExists(path.join(indexPaths.snapshotsDir, version))) version = `${version}-${Date.now() % 100000}`;
    report.snapshot.version = version;
    let build;
    try {
      build = await buildIncrementalSnapshot({
        recordsDir: contentPaths.recordsDir,
        indexRoot: indexPaths.indexRoot,
        modelDir: resolvedModelDir,
        version,
        embedder: deps.embedder || null,
        deadlineAt,
        inventoryPath: contentPaths.inventoryPath,
      });
    } catch (err) {
      const wasDeadline = err?.code === 'deadline_exceeded' || checkDeadline('build');
      if (wasDeadline) {
        report.deadline.exceeded = true;
        report.deadline.exceeded_phase = report.deadline.exceeded_phase || 'build';
      }
      report.status = wasDeadline ? 'interrupted' : 'failed';
      report.error_class = wasDeadline ? 'deadline_exceeded' : (err?.code || err?.name || 'snapshot_build_failed');
      report.notes.push('Snapshot build failed; durable records/pending state remain for the next run and ACTIVE snapshot is unchanged.');
      exitCode = report.status === 'interrupted' ? 0 : 1;
      return await finalize();
    }
    report.snapshot.built = true;
    report.snapshot.embedded_chunks = build.counts.embeddedChunks;
    report.snapshot.reused_chunks = build.counts.reusedChunks;
    report.snapshot.documents = build.documentsCount;
    report.snapshot.chunks = build.chunksCount;
    report.snapshot.metrics = build.metrics;
    const snapshotFilesMeta = build.manifest?.files || build.files || {};
    const snapshotBytes = Object.values(snapshotFilesMeta).reduce((sum, f) => sum + (Number(f?.bytes) || 0), 0);
    report.snapshot.bytes = snapshotBytes;
    report.snapshot.mb = Number((snapshotBytes / 1048576).toFixed(2));

    // ---- Validation (before promotion/activation) ----
    const validation = await validateSnapshotCandidate({
      snapshotDir: build.stagedDir,
      previousSnapshotDir: activeInfo.dir,
      allowLargeRemoval,
      requireExcerpts: true,
      expectedEmbedding: { model: E5_MODEL_ID, dtype: 'q8', dim: E5_DIMENSIONS },
    });
    report.snapshot.validation = {
      ok: validation.ok,
      passed: validation.passed,
      failed: validation.failed,
      checks: validation.checks.length,
      details: validation.details,
    };
    if (!validation.ok) {
      await removeStagedSnapshot(build.stagedDir);
      report.status = 'failed';
      report.error_class = 'snapshot_validation_failed';
      report.notes.push('Candidate snapshot failed validation; ACTIVE snapshot and live search remain unchanged.');
      exitCode = 1;
      return await finalize();
    }

    if (checkDeadline('validation')) {
      await removeStagedSnapshot(build.stagedDir);
      report.status = 'interrupted';
      report.error_class = 'deadline_exceeded';
      return await finalize();
    }

    // ---- Atomic promotion + activation under index ops lock ----
    opsLock = await acquireLock(indexPaths.opsLockPath, { staleAfterMs: 30 * 60_000 });
    if (!opsLock.acquired) {
      await removeStagedSnapshot(build.stagedDir);
      report.status = 'failed';
      report.error_class = 'index_ops_locked';
      report.notes.push('Index operations lock is held (rollback/activation in progress); candidate discarded, next run retries.');
      exitCode = 2;
      return await finalize();
    }
    try {
      await promoteStagedSnapshot({
        indexRoot: indexPaths.indexRoot,
        version,
        stagedDir: build.stagedDir,
      });
      await activateSnapshot(indexPaths.indexRoot, version);
      report.snapshot.activated = true;
      // LAST_GOOD.json is updated only by the running runtime after it successfully
      // loads and takes over this snapshot (not by activation itself).
      const newActiveInfo = await readSnapshotDocuments(indexPaths.indexRoot);
      const recordsFinal = await store.loadMap();
      const pendingAfterActivation = computePendingIndexChanges({
        records: recordsFinal,
        activeDocuments: newActiveInfo.documents || [],
      });
      report.pending.after = pendingAfterActivation;
      await writePendingState(contentPaths.pendingPath, pendingAfterActivation, {
        now: nowFn(),
        activeVersion: newActiveInfo.version,
      });
      report.counts = summarizePublishedRecords(recordsFinal);
      report.migration_progress = computeMigrationProgress({
        records: recordsFinal,
        migrationMaxPages,
        cronIntervalHours,
        now: nowFn(),
        failedDocuments: failedDocumentIds.size,
        newContentWritten: changedPublished.length,
        newContentChunkingCurrent,
      });
      // Retention while still holding the index ops lock.
      const activeName = version;
      let lastGoodName = null;
      try {
        const lg = JSON.parse(await readFile(path.join(indexPaths.indexRoot, 'LAST_GOOD.json'), 'utf8'));
        if (lg?.index_version) lastGoodName = lg.index_version;
      } catch { /* optional */ }
      report.retention.snapshots = await pruneSnapshots({
        indexRoot: indexPaths.indexRoot,
        keep: keepSnapshots,
        activeName,
        lastGoodName,
        protectedNames: ['phase4-full-v1', 'phase3-full-v1', 'phase2-full-v1'],
      });
      report.notes.push('Candidate snapshot validated and activated atomically; running runtime will update LAST_GOOD after loading it.');
    } catch (err) {
      try { await removeStagedSnapshot(build.stagedDir); } catch { /* noop */ }
      report.status = 'failed';
      report.error_class = err?.code || err?.name || 'activation_failed';
      report.notes.push('Promotion/activation failed; previous ACTIVE snapshot remains in effect and pending records are retained.');
      exitCode = 1;
      return await finalize();
    } finally {
      await opsLock.release().catch(() => {});
      opsLock = null;
    }

    report.status = jobResult.interrupted ? 'interrupted' : 'success';
    if (report.status === 'interrupted') report.error_class = 'deadline_exceeded';
    return await finalize();
  } catch (err) {
    report.status = 'failed';
    report.error_class = err?.code || err?.name || 'unexpected_error';
    report.notes.push('Unexpected sync failure; active snapshot remains unchanged.');
    exitCode = 1;
    return await finalize();
  }
}
