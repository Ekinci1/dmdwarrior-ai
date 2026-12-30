/**
 * Incremental content indexing job (Phase 2).
 *
 * Safety properties:
 *  - Dry-run never fetches pages or writes records (only returns the plan).
 *  - Records are written atomically; existing records are the durable checkpoint.
 *  - A checkpoint JSON is updated after every processed action and allows resume.
 *  - New / changed pages are fetched; unchanged pages are skipped by sitemap lastmod
 *    (or a TTL when lastmod is missing).
 *  - Pages missing from a new sitemap are verified by fetching them:
 *      404/410/redirect -> marked unavailable (removed from the active index)
 *      200              -> kept (sitemap omission is not trusted as deletion)
 *      transient/blocked-> kept, reported as failure (never mass-deleted)
 */
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildUnavailableRecord, processPageToRecord } from './page-processor.js';

export function normalizeUrlKey(input) {
  try {
    const u = new URL(input);
    const p = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.origin}${p}`.toLowerCase();
  } catch {
    return String(input).toLowerCase();
  }
}

/**
 * @param {object} params
 * @param {{entries: object[]}} params.inventory
 * @param {Map<string, object>} params.records
 * @param {'full'|'incremental'} [params.mode]
 * @param {number|null} [params.limit] maximum number of network actions in this run
 * @param {Date} [params.now]
 * @param {number} [params.unknownLastmodRefreshHours]
 * @param {number} [params.reconcileAfterHours] periodic full reconciliation window (0 disables)
 */
export function planIndexJob({
  inventory,
  records,
  mode = 'incremental',
  limit = null,
  now = new Date(),
  unknownLastmodRefreshHours = 24,
  reconcileAfterHours = 168,
}) {
  const actions = [];
  const reconcileCutoff = reconcileAfterHours > 0 ? now.getTime() - reconcileAfterHours * 3_600_000 : null;
  let oldestVerifiedMs = null;
  let reconcileDueTotal = 0;
  for (const rec of records.values()) {
    if (rec.status !== 'published') continue;
    const verifiedMs = new Date(rec.last_verified_at || rec.last_fetched_at || 0).getTime();
    if (Number.isFinite(verifiedMs)) {
      if (oldestVerifiedMs === null || verifiedMs < oldestVerifiedMs) oldestVerifiedMs = verifiedMs;
      if (reconcileCutoff !== null && verifiedMs < reconcileCutoff) reconcileDueTotal++;
    }
  }
  for (const entry of inventory.entries) {
    const rec = records.get(entry.document_id);
    if (!rec || rec.status !== 'published') {
      actions.push({
        action: 'add',
        reason: !rec ? 'new' : 'previously_unavailable',
        entry,
        record: rec ?? null,
      });
      continue;
    }
    if (normalizeUrlKey(rec.url) !== normalizeUrlKey(entry.url)) {
      actions.push({ action: 'refresh', reason: 'url_changed', entry, record: rec });
      continue;
    }
    if (mode === 'full') {
      actions.push({ action: 'refresh', reason: 'full_mode', entry, record: rec });
      continue;
    }
    if (entry.lastmod && rec.source_lastmod === entry.lastmod) {
      const verifiedMs = new Date(rec.last_verified_at || rec.last_fetched_at || 0).getTime();
      if (reconcileCutoff !== null && verifiedMs < reconcileCutoff) {
        actions.push({ action: 'refresh', reason: 'reconcile_due', entry, record: rec });
      } else {
        actions.push({ action: 'skip', reason: 'lastmod_unchanged', entry, record: rec });
      }
      continue;
    }
    if (!entry.lastmod && !rec.source_lastmod) {
      const refTime = new Date(rec.last_fetched_at || rec.last_verified_at || 0).getTime();
      const ageHours = (now.getTime() - refTime) / 3_600_000;
      if (ageHours < unknownLastmodRefreshHours) {
        actions.push({ action: 'skip', reason: 'no_lastmod_recent', entry, record: rec });
        continue;
      }
      actions.push({ action: 'refresh', reason: 'no_lastmod_stale', entry, record: rec });
      continue;
    }
    actions.push({
      action: 'refresh',
      reason: entry.lastmod ? 'lastmod_changed' : 'lastmod_missing',
      entry,
      record: rec,
    });
  }

  const inventoryIds = new Set(inventory.entries.map((e) => e.document_id));
  const sortedRecords = [...records.values()].sort((a, b) => (a.document_id < b.document_id ? -1 : 1));
  for (const rec of sortedRecords) {
    if (rec.status !== 'published' || inventoryIds.has(rec.document_id)) continue;
    actions.push({ action: 'verify_removed', reason: 'missing_from_sitemap', entry: null, record: rec });
  }

  const summary = {
    totalInventory: inventory.entries.length,
    totalRecords: records.size,
    add: 0, refresh: 0, skip: 0, verify_removed: 0, deferred: 0,
    reasons: {},
  };
  for (const a of actions) {
    summary[a.action]++;
    summary.reasons[`${a.action}:${a.reason}`] = (summary.reasons[`${a.action}:${a.reason}`] || 0) + 1;
  }
  const reconcile = {
    window_hours: reconcileAfterHours > 0 ? reconcileAfterHours : null,
    due_total: reconcileDueTotal,
    due_in_plan: summary.reasons['refresh:reconcile_due'] || 0,
    oldest_verified_at: oldestVerifiedMs === null ? null : new Date(oldestVerifiedMs).toISOString(),
    oldest_verification_age_hours: oldestVerifiedMs === null ? null : Math.round(((now.getTime() - oldestVerifiedMs) / 3_600_000) * 10) / 10,
  };

  // Prioritize new content and real updates before periodic reconciliation and
  // removal verification so a batch limit never delays fresh content behind
  // low-cost background checks.
  const priorityOf = (a) => {
    if (a.action === 'add') return 0;
    if (a.action === 'refresh' && ['url_changed', 'lastmod_changed', 'lastmod_missing', 'full_mode'].includes(a.reason)) return 1;
    if (a.action === 'verify_removed') return 2;
    if (a.action === 'refresh') return 3;
    return 4;
  };
  const orderedExecuted = actions
    .map((action, index) => ({ action, index }))
    .filter(({ action }) => action.action !== 'skip')
    .sort((a, b) => priorityOf(a.action) - priorityOf(b.action) || a.index - b.index)
    .map(({ action }) => action);

  let executed = orderedExecuted;
  let deferred = [];
  if (limit !== null && Number.isFinite(limit) && limit >= 0) {
    deferred = executed.slice(limit);
    executed = executed.slice(0, limit);
    summary.deferred = deferred.length;
  }
  return { actions, executed, deferred, summary, reconcile };
}

function defaultJobId(now) {
  return `job-${now.toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Execute a planned indexing job.
 * @param {object} params
 * @param {{entries: object[]}} params.inventory
 * @param {import('./records.js').RecordStore} params.store
 * @param {(url: string) => Promise<{outcome:string,status?:number,html?:string,finalUrl?:string,error?:string}>} params.pageFetcher
 * @param {'full'|'incremental'} [params.mode]
 * @param {number|null} [params.limit]
 * @param {boolean} [params.dryRun]
 * @param {() => Date} [params.now]
 * @param {string|null} [params.checkpointPath]
 * @param {number} [params.unknownLastmodRefreshHours]
 * @param {number} [params.reconcileAfterHours]
 * @param {{aborted:boolean}} [params.signal]
 * @param {(state:object)=>void} [params.onProgress]
 * @param {number} [params.concurrency]
 */
export async function runIndexJob({
  inventory,
  store,
  pageFetcher,
  mode = 'incremental',
  limit = null,
  dryRun = false,
  now = () => new Date(),
  checkpointPath = null,
  unknownLastmodRefreshHours = 24,
  reconcileAfterHours = 168,
  signal = null,
  onProgress = null,
  jobId = null,
  concurrency = 1,
}) {
  const started = now();
  const id = jobId || defaultJobId(started);
  const records = await store.loadMap();
  const plan = planIndexJob({ inventory, records, mode, limit, now: started, unknownLastmodRefreshHours, reconcileAfterHours });
  const base = {
    job_id: id,
    mode,
    started_at: started.toISOString(),
    dry_run: Boolean(dryRun),
    planned: plan.summary,
    reconcile: plan.reconcile,
  };

  if (dryRun) {
    const samples = plan.executed.slice(0, 100).map((a) => ({
      action: a.action,
      reason: a.reason,
      document_id: a.entry?.document_id ?? a.record?.document_id ?? null,
      url: a.entry?.url ?? a.record?.url ?? null,
    }));
    return {
      ...base,
      finished_at: now().toISOString(),
      would_execute: plan.executed.length,
      deferred: plan.deferred.length,
      samples,
    };
  }

  const inventoryUrlSet = new Set(inventory.entries.map((e) => normalizeUrlKey(e.url)));
  const counters = {
    added: 0, updated: 0, unchanged: 0, removed: 0, kept: 0,
    failed: 0, failed_transient: 0, failed_blocked: 0,
    skipped_unchanged: plan.summary.skip,
  };
  const failures = [];
  const warnings = [];
  const isPermanentRedirectToInventory = (outcome, currentUrl) => {
    if (outcome.outcome !== 'redirected' || outcome.permanent !== true || !outcome.finalUrl) return false;
    const targetKey = normalizeUrlKey(outcome.finalUrl);
    return targetKey !== normalizeUrlKey(currentUrl) && inventoryUrlSet.has(targetKey);
  };
  const state = {
    ...base,
    checkpoint_path: checkpointPath,
    concurrency,
    total_actions: plan.executed.length,
    processed: 0,
    deferred: plan.deferred.length,
    counters,
    completed: false,
    interrupted: false,
    last_document_id: null,
  };

  let checkpointChain = Promise.resolve();
  const writeCheckpoint = () => {
    if (!checkpointPath) return Promise.resolve();
    checkpointChain = checkpointChain.then(async () => {
      await mkdir(path.dirname(checkpointPath), { recursive: true });
      const tmp = `${checkpointPath}.tmp-${process.pid}`;
      await writeFile(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
      await rename(tmp, checkpointPath);
    });
    return checkpointChain;
  };
  await writeCheckpoint();

  const processStep = async (step) => {
    const at = now();
    if (step.action === 'add' || step.action === 'refresh') {
      const entry = step.entry;
      const outcome = await pageFetcher(entry.url);
      if (outcome.outcome === 'ok') {
        const record = processPageToRecord({
          entry,
          html: outcome.html,
          finalUrl: outcome.finalUrl || entry.url,
          previousFirstSeenAt: step.record?.first_seen_at ?? null,
          now: at,
          inventoryUrlSet,
        });
        await store.write(record);
        if (!step.record || step.record.status !== 'published') counters.added++;
        else if (step.record.content_hash !== record.content_hash) counters.updated++;
        else counters.unchanged++;
        state.last_document_id = entry.document_id;
      } else if (outcome.outcome === 'removed') {
        const reason = `http_${outcome.status}`;
        if (step.record) {
          await store.write(buildUnavailableRecord({ previous: step.record, reason, httpStatus: outcome.status ?? null, now: at }));
          counters.removed++;
        } else {
          counters.failed++;
          failures.push({
            document_id: entry.document_id, url: entry.url, action: step.action,
            outcome: outcome.outcome, status: outcome.status ?? null, reason,
          });
        }
      } else if (outcome.outcome === 'redirected') {
        if (isPermanentRedirectToInventory(outcome, entry.url)) {
          if (step.record) {
            await store.write(buildUnavailableRecord({ previous: step.record, reason: 'redirected', httpStatus: outcome.status ?? null, now: at }));
            counters.removed++;
          } else {
            // The redirect target is indexed separately by its own inventory entry.
            counters.unchanged++;
            warnings.push({
              document_id: entry.document_id, url: entry.url, action: step.action,
              type: 'redirect_to_inventory', final_url: outcome.finalUrl,
            });
          }
        } else {
          // Temporary redirect or unverified target: never delete/replace valid content.
          if (step.record) {
            counters.kept++;
          } else {
            counters.failed++;
            failures.push({
              document_id: entry.document_id, url: entry.url, action: step.action,
              outcome: outcome.outcome, status: outcome.status ?? null, final_url: outcome.finalUrl ?? null,
              reason: outcome.permanent === true ? 'redirect_target_not_in_inventory' : 'temporary_redirect',
            });
          }
          warnings.push({
            document_id: entry.document_id, url: entry.url, action: step.action,
            type: 'redirect_not_removed',
            permanent: outcome.permanent === true,
            final_url: outcome.finalUrl ?? null,
          });
        }
      } else {
        counters.failed++;
        if (outcome.outcome === 'transient') counters.failed_transient++;
        else counters.failed_blocked++;
        failures.push({
          document_id: entry.document_id, url: entry.url, action: step.action,
          outcome: outcome.outcome, status: outcome.status ?? null, error: outcome.error ?? null,
        });
      }
      return;
    }

    if (step.action === 'verify_removed') {
      const rec = step.record;
      const outcome = await pageFetcher(rec.url);
      if (outcome.outcome === 'removed') {
        await store.write(buildUnavailableRecord({ previous: rec, reason: `http_${outcome.status}`, httpStatus: outcome.status ?? null, now: at }));
        counters.removed++;
      } else if (outcome.outcome === 'redirected' && isPermanentRedirectToInventory(outcome, rec.url)) {
        await store.write(buildUnavailableRecord({ previous: rec, reason: 'redirected', httpStatus: outcome.status ?? null, now: at }));
        counters.removed++;
      } else if (outcome.outcome === 'redirected') {
        // Temporary redirect or unverified target: keep the published record.
        if (outcome.permanent === true) {
          await store.write({ ...rec, last_verified_at: rec.last_verified_at || at.toISOString() });
        } else {
          await store.write({ ...rec, last_verified_at: at.toISOString() });
        }
        counters.kept++;
        warnings.push({
          document_id: rec.document_id, url: rec.url, action: 'verify_removed',
          type: 'redirect_not_removed',
          permanent: outcome.permanent === true,
          final_url: outcome.finalUrl ?? null,
        });
      } else if (outcome.outcome === 'ok') {
        // Still published: sitemap omission is not a deletion signal.
        await store.write({ ...rec, last_verified_at: at.toISOString() });
        counters.kept++;
      } else {
        counters.failed++;
        if (outcome.outcome === 'transient') counters.failed_transient++;
        else counters.failed_blocked++;
        failures.push({
          document_id: rec.document_id, url: rec.url, action: 'verify_removed',
          outcome: outcome.outcome, status: outcome.status ?? null, error: outcome.error ?? null,
        });
      }
      state.last_document_id = rec.document_id;
    }
  };

  let cursor = 0;
  let interrupted = false;
  const worker = async () => {
    for (;;) {
      if (signal?.aborted) {
        interrupted = true;
        return;
      }
      if (cursor >= plan.executed.length) return;
      const step = plan.executed[cursor++];
      try {
        await processStep(step);
      } catch (err) {
        counters.failed++;
        failures.push({
          document_id: step.entry?.document_id ?? step.record?.document_id ?? null,
          url: step.entry?.url ?? step.record?.url ?? null,
          action: step.action,
          outcome: 'error',
          error: String(err?.message || err),
        });
      }
      state.processed++;
      await writeCheckpoint();
      if (onProgress && state.processed % 50 === 0) {
        onProgress({ processed: state.processed, total: state.total_actions, counters: { ...counters } });
      }
    }
  };

  const workerCount = Math.max(1, Math.min(concurrency, plan.executed.length || 1));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  await checkpointChain;

  state.interrupted = interrupted;
  state.completed = !interrupted;
  state.finished_at = now().toISOString();
  await writeCheckpoint();
  return { ...state, failures, warnings };
}
