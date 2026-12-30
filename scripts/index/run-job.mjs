#!/usr/bin/env node
/**
 * Phase 2 index job runner (fetch + normalize + record store + checkpoint).
 *
 * Usage examples:
 *   node scripts/index/run-job.mjs --mode incremental --dry-run
 *   node scripts/index/run-job.mjs --mode full --concurrency 3 --rate-ms 250
 *   node scripts/index/run-job.mjs --mode incremental
 *
 * Safe defaults: fresh sitemaps (read-only), no raw page cache reads, 350 ms rate
 * spacing, retries with backoff, existing records are never deleted on transient
 * or access errors. A checkpoint file is updated after every processed page.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectSitemapEntries } from '../../src/indexer/sources/sitemaps.js';
import { buildInventory, summarizeInventory } from '../../src/indexer/sources/inventory.js';
import { fetchPageOutcome } from '../../src/indexer/sources/fetch-page.js';
import { createRateLimiter } from '../../src/indexer/sources/http.js';
import { RecordStore, sha256Hex } from '../../src/indexer/records.js';
import { runIndexJob } from '../../src/indexer/job.js';
import { acquireLock } from '../../src/indexer/lock.js';
import { resolveDataDir, resolveContentPaths } from '../../src/config/paths.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
function num(name, fallback) {
  const v = arg(name, undefined);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`Invalid number for --${name}: ${v}`);
  return n;
}
const flag = (name) => process.argv.includes(`--${name}`);

async function main() {
  const mode = arg('mode', 'incremental');
  if (!['full', 'incremental'].includes(mode)) throw new Error(`Invalid mode: ${mode}`);
  const dryRun = flag('dry-run');
  const limitRaw = arg('limit', null);
  const limit = limitRaw === null ? null : Number(limitRaw);
  if (limit !== null && (!Number.isFinite(limit) || limit < 0)) throw new Error(`Invalid limit: ${limitRaw}`);
  const concurrency = Math.max(1, Math.trunc(num('concurrency', 1)));
  const rateMs = Math.max(0, num('rate-ms', 350));
  const timeoutMs = num('timeout-ms', 25_000);
  const retries = Math.trunc(num('retries', 2));
  const baseDelayMs = num('base-delay-ms', 1000);
  const reconcileAfterHours = num('reconcile-after-hours', 168);
  const usePageCache = flag('use-page-cache');
  const cachedSitemaps = flag('cached-sitemaps');
  const dataDir = resolveDataDir({ env: process.env, rootDir: ROOT, override: arg('data-dir', null) });
  const contentPaths = resolveContentPaths(dataDir);
  const resolveLegacyOrData = (explicit, dataPath) => (explicit !== null ? path.resolve(ROOT, explicit) : dataPath);
  const checkpointPath = resolveLegacyOrData(arg('checkpoint', null), contentPaths.checkpointPath);
  const recordsDir = resolveLegacyOrData(arg('records-dir', null), contentPaths.recordsDir);
  const inventoryDir = resolveLegacyOrData(arg('inventory-dir', null), contentPaths.inventoryDir);
  const jobsDir = contentPaths.jobsDir;
  const cacheDir = path.join(contentPaths.rawDir, 'pages');
  const sitemapCacheDir = path.join(contentPaths.rawDir, 'sitemaps');
  const lockPath = resolveLegacyOrData(arg('lock-file', null), contentPaths.syncLockPath);

  // Prevent overlapping jobs (cron overlap protection). Dry-runs never take the lock.
  let lock = { acquired: true, release: async () => {} };
  if (!dryRun) {
    lock = await acquireLock(lockPath);
    if (!lock.acquired) {
      console.error(`[job] another job holds the lock (${lockPath}); refusing to start a second concurrent run.`);
      process.exitCode = 2;
      return;
    }
  }
  const controller = new AbortController();
  const onSignal = () => { console.error('[job] stop signal received; finishing in-flight pages and writing checkpoint...'); controller.abort(); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    await runJobBody();
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    await lock.release();
  }

  async function runJobBody() {
  const started = performance.now();
  console.log(`[job] mode=${mode} dryRun=${dryRun} limit=${limit ?? 'none'} concurrency=${concurrency} rateMs=${rateMs} freshSitemaps=${!cachedSitemaps}`);

  // 1) Fresh (or cached) public sitemaps -> inventory
  const { entries: rawEntries, sitemaps } = await collectSitemapEntries({
    cacheDir: sitemapCacheDir,
    useCache: cachedSitemaps,
    minIntervalMs: 250,
  });
  const inventory = buildInventory(rawEntries);
  const inventorySummary = summarizeInventory(inventory);
  await mkdir(inventoryDir, { recursive: true });
  const inventoryJson = JSON.stringify({
    generatedAt: new Date().toISOString(),
    source: 'public sitemaps (read-only)',
    summary: inventorySummary,
    entries: inventory.entries,
    sitemaps: sitemaps.map((s) => ({ name: s.name, count: s.count })),
  });
  await writeFile(path.join(inventoryDir, 'inventory.json'), inventoryJson + '\n');
  await writeFile(path.join(inventoryDir, 'entries.jsonl'), inventory.entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const inventorySha = sha256Hex(inventoryJson);
  console.log(`[job] inventory: ${inventory.entries.length} content URLs (${inventorySummary.byType.article} article, ${inventorySummary.byType.page} page, ${inventorySummary.byType.clinical_trial} clinical_trial, ${inventorySummary.byType.dictionary} dictionary, ${inventorySummary.byType.tool} tool)`);

  // 2) Record store + rate-limited retrying page fetcher
  const store = new RecordStore(recordsDir);
  const limiter = createRateLimiter({ minIntervalMs: rateMs });
  const pageFetcher = (url) => fetchPageOutcome(url, {
    cacheDir,
    useCache: usePageCache,
    saveCache: true,
    limiter,
    timeoutMs,
    maxBytes: 4_000_000,
    retries,
    baseDelayMs,
  });

  // 3) Execute (or dry-run) the job
  const result = await runIndexJob({
    inventory,
    store,
    pageFetcher,
    mode,
    limit,
    dryRun,
    checkpointPath: dryRun ? null : checkpointPath,
    concurrency,
    signal: controller.signal,
    reconcileAfterHours,
    onProgress: (p) => console.log(`[job] progress ${p.processed}/${p.total} | ${JSON.stringify(p.counters)}`),
  });
  if (result.interrupted) process.exitCode = 130;
  result.inventory_summary = inventorySummary;
  result.inventory_sha256 = inventorySha;
  result.durationMs = Math.round(performance.now() - started);

  await mkdir(jobsDir, { recursive: true });
  const outFile = path.join(jobsDir, dryRun ? `dry-run-${result.job_id}.json` : `${result.job_id}.json`);
  await writeFile(outFile, JSON.stringify(result, null, 2) + '\n');
  if (!dryRun && result.failures.length > 0) {
    await writeFile(path.join(jobsDir, `${result.job_id}-failures.jsonl`), result.failures.map((f) => JSON.stringify(f)).join('\n') + '\n');
  }

  const printable = { ...result, failures: result.failures ? result.failures.slice(0, 20) : undefined, failures_total: result.failures?.length ?? 0, inventory_summary: undefined, result_file: path.relative(ROOT, outFile).replaceAll('\\', '/') };
  console.log(JSON.stringify(printable, null, 2));
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
