#!/usr/bin/env node
/**
 * Phase 9 live sync CLI (cron target).
 *   node scripts/index/sync-live.mjs --dry-run
 *   node scripts/index/sync-live.mjs --max-pages 300 --max-duration-ms 300000 --concurrency 2 --rate-ms 350
 * Uses DATA_DIR / MODEL_DIR (or --data-dir / --model-dir). Acquires durable
 * locks, writes structured job reports under DATA_DIR/jobs/ and never logs
 * user queries (this pipeline has none).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runLiveSync } from '../../src/indexer/sync.js';
import { DEFAULT_EMBEDDING_BUDGET } from '../../src/indexer/snapshot-build.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
function num(name, fallback) {
  const raw = arg(name, undefined);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`Invalid number for --${name}: ${raw}`);
  return n;
}
const flag = (name) => process.argv.includes(`--${name}`);

/** Parse --trigger for cron/manual reporting; default manual for direct CLI runs. */
export function parseTriggerArg(argv = process.argv.slice(2)) {
  const i = argv.indexOf('--trigger');
  const raw = i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : 'manual';
  if (raw !== 'cron' && raw !== 'manual') throw new Error(`Invalid --trigger: ${raw} (expected cron|manual)`);
  return raw;
}

async function main() {
  if (flag('help')) {
    console.log('Usage: node scripts/index/sync-live.mjs [--dry-run] [--mode incremental|full] [--trigger cron|manual] [--max-pages 50] [--migration-max-pages 50] [--migration-blocked-stop 5] [--max-duration-ms 300000] [--deadline-reserve-ms 5000] [--concurrency 1] [--rate-ms 500] [--embedding-concurrency 1] [--embedding-batch-size 8] [--embedding-max-documents 50] [--embedding-max-chunks 600] [--embedding-max-tokens 75000] [--embedding-max-duration-ms 120000] [--cron-interval-hours 4] [--reconcile-after-hours 168] [--keep 5] [--data-dir <dir>] [--model-dir <dir>] [--force-rebuild] [--allow-large-removal]');
    return;
  }
  const mode = arg('mode', 'incremental');
  if (!['incremental', 'full'].includes(mode)) throw new Error('Invalid --mode (incremental|full)');
  const result = await runLiveSync({
    env: process.env,
    rootDir: ROOT,
    dataDir: arg('data-dir', null),
    modelDir: arg('model-dir', null),
    mode,
    dryRun: flag('dry-run'),
    maxPages: num('max-pages', 50),
    migrationMaxPages: num('migration-max-pages', 50),
    maxMigrationBlockedFailures: num('migration-blocked-stop', 5),
    maxDurationMs: num('max-duration-ms', 300_000),
    deadlineReserveMs: num('deadline-reserve-ms', 5_000),
    embeddingConcurrency: num('embedding-concurrency', 1),
    concurrency: num('concurrency', 1),
    rateMs: num('rate-ms', 500),
    embeddingBatchSize: num('embedding-batch-size', 8),
    embeddingBudget: {
      ...DEFAULT_EMBEDDING_BUDGET,
      maxDocuments: num('embedding-max-documents', DEFAULT_EMBEDDING_BUDGET.maxDocuments),
      maxChunks: num('embedding-max-chunks', DEFAULT_EMBEDDING_BUDGET.maxChunks),
      maxTokens: num('embedding-max-tokens', DEFAULT_EMBEDDING_BUDGET.maxTokens),
      maxDurationMs: num('embedding-max-duration-ms', DEFAULT_EMBEDDING_BUDGET.maxDurationMs),
    },
    timeoutMs: num('timeout-ms', 25_000),
    retries: num('retries', 2),
    baseDelayMs: num('base-delay-ms', 1_000),
    reconcileAfterHours: num('reconcile-after-hours', 168),
    cronIntervalHours: num('cron-interval-hours', 4),
    unknownLastmodRefreshHours: num('unknown-lastmod-refresh-hours', 24),
    allowLargeRemoval: flag('allow-large-removal'),
    keepSnapshots: num('keep', 5),
    forceRebuild: flag('force-rebuild'),
    trigger: parseTriggerArg(),
  });
  const { report, exitCode } = result;
  const printable = {
    job_id: report.job_id,
    trigger: report.trigger,
    status: report.status,
    error_class: report.error_class,
    dry_run: report.dry_run,
    duration_ms: report.duration_ms,
    plan: report.plan,
    reconcile: report.reconcile,
    migration: report.migration,
    migration_progress: report.migration_progress,
    migration_halted: report.migration_halted,
    embedding_progress: report.embedding_progress,
    expected_progress: report.expected_progress,
    counters: report.counters,
    batch: report.batch,
    pending: report.pending,
    snapshot: {
      needed: report.snapshot.needed,
      built: report.snapshot.built,
      version: report.snapshot.version,
      previous: report.snapshot.previous,
      validated: report.snapshot.validation?.ok ?? null,
      activated: report.snapshot.activated,
      embedded_chunks: report.snapshot.embedded_chunks,
      reused_chunks: report.snapshot.reused_chunks,
      cache_reused_chunks: report.snapshot.cache_reused_chunks,
      active_snapshot_reused_chunks: report.snapshot.active_snapshot_reused_chunks,
      documents: report.snapshot.documents,
      chunks: report.snapshot.chunks,
      bytes: report.snapshot.bytes,
      mb: report.snapshot.mb,
      embedding_policy: report.snapshot.embedding_policy,
      embedding_budget: report.snapshot.embedding_budget,
      embedding_cache: report.snapshot.embedding_cache,
    },
    embedding_budget_exhausted: report.embedding_budget || null,
    retention: report.retention,
    failures_total: report.failures?.length ?? 0,
    warnings_total: report.warnings?.length ?? 0,
    resources: report.resources,
    deadline: report.deadline,
    notes: report.notes,
  };
  console.log(JSON.stringify(printable, null, 2));
  process.exitCode = exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`[sync] failed (${err?.name || 'Error'}): ${err?.message || 'unknown'}`);
    process.exitCode = 1;
  });
}
