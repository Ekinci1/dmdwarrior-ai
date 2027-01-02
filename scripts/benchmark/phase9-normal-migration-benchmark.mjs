#!/usr/bin/env node
/**
 * Local normal-migration benchmark for Phase 9 CPU protection validation.
 * Uses local production snapshot/record copies + local raw HTML cache fixtures.
 * Scenarios: 50/75/100 legacy refresh, new content + legacy, late migration
 * snapshot growth, final full-coverage snapshot size, and hybrid search while
 * a supervised build worker runs concurrently. No production access/load test.
 */
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runLiveSync } from '../../src/indexer/sync.js';
import { buildIncrementalSnapshotSupervised } from '../../src/indexer/build-supervisor.js';
import { loadSnapshot } from '../../src/indexer/snapshot.js';
import { SearchEngine } from '../../src/search/engine.js';
import { E5Embedder, INDEXER_EMBEDDING_POLICY } from '../../src/model/embedder.js';
import { DEFAULT_EMBEDDING_BUDGET } from '../../src/indexer/snapshot-build.js';
import { makeHtml } from '../../tests/helpers/phase2.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORK = 'C:/Users/ekinc/AppData/Local/Temp/opencode/gate9-fix';
const OLD_RECORDS = path.join(WORK, 'current-records');
const OLD_SNAPSHOT = path.join(WORK, 'prod-snapshot');
const FULL_RECORDS = path.join(WORK, 'full-coverage', 'records');
const FULL_SNAPSHOT = path.join(WORK, 'full-coverage', 'index', 'snapshots', 'full-coverage-v1');
const RAW_PAGES = path.join(ROOT, 'local-data', 'raw', 'pages');
const MODEL_DIR = path.join(ROOT, 'model-cache');
const OLD_VERSION = 'live-20270101T081714Z';
const FULL_VERSION = 'full-coverage-v1';
const ARTIFACT = path.join(ROOT, 'docs', 'phases', 'artifacts', 'phase9-normal-migration-benchmark.json');

function normalizeUrl(input) {
  try {
    const u = new URL(input);
    return `${u.origin}${u.pathname.replace(/\/+$/, '') || '/'}`.toLowerCase();
  } catch { return String(input).toLowerCase(); }
}

async function scanJsonFiles(root) {
  const map = new Map();
  async function walk(dir) {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.name.endsWith('.json')) {
        const rec = JSON.parse(await readFile(p, 'utf8'));
        map.set(rec.document_id, { rec, file: p });
      }
    }
  }
  await walk(root);
  return map;
}

async function loadRawPageMap() {
  const files = (await readdir(RAW_PAGES)).filter((f) => f.endsWith('.meta.json'));
  const map = new Map();
  for (const f of files) {
    try {
      const meta = JSON.parse(await readFile(path.join(RAW_PAGES, f), 'utf8'));
      if (meta?.url) map.set(normalizeUrl(meta.url), path.join(RAW_PAGES, f.replace(/\.meta\.json$/, '.body')));
    } catch { /* skip */ }
  }
  return map;
}

function makeSampler() {
  let peakRss = process.memoryUsage().rss;
  const timer = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 100);
  if (typeof timer.unref === 'function') timer.unref();
  return { stop() { clearInterval(timer); return Number((peakRss / 1048576).toFixed(1)); } };
}

async function setupScenario(dir, { baseRecords, activeSnapshotDir, activeVersion, legacyReplaceCount = 0 }) {
  await rm(dir, { recursive: true, force: true });
  const dataDir = dir;
  const recordsDir = path.join(dataDir, 'content', 'records');
  const snapDir = path.join(dataDir, 'index', 'snapshots', activeVersion);
  await mkdir(recordsDir, { recursive: true });
  await cp(baseRecords, recordsDir, { recursive: true });
  await mkdir(path.dirname(snapDir), { recursive: true });
  await cp(activeSnapshotDir, snapDir, { recursive: true });
  if (legacyReplaceCount > 0) {
    const fullMap = await scanJsonFiles(recordsDir);
    const oldMap = await scanJsonFiles(OLD_RECORDS);
    const ids = [...fullMap.keys()].filter((id) => oldMap.has(id)).sort().slice(0, legacyReplaceCount);
    for (const id of ids) {
      const rel = path.relative(recordsDir, fullMap.get(id).file);
      await cp(oldMap.get(id).file, path.join(recordsDir, rel));
    }
  }
  await writeFile(path.join(dataDir, 'index', 'ACTIVE.json'), JSON.stringify({ active: `snapshots/${activeVersion}`, index_version: activeVersion, updated_at: new Date().toISOString() }, null, 2) + '\n', 'utf8');
  return dataDir;
}

function entriesFromRecords(recordsMap, extraEntries = []) {
  const entries = [];
  for (const { rec } of [...recordsMap.values()].sort((a, b) => a.rec.document_id.localeCompare(b.rec.document_id))) {
    if (rec.status !== 'published') continue;
    entries.push({ loc: rec.url, lastmod: rec.source_lastmod || '2026-12-30T00:00:00+00:00', sitemap: 'post-sitemap1.xml', title: rec.title });
  }
  return entries.concat(extraEntries);
}

async function runNormalScenario(name, {
  batch, budgetBatch = batch, baseRecords = OLD_RECORDS, activeSnapshotDir = OLD_SNAPSHOT, activeVersion = OLD_VERSION,
  legacyReplaceCount = 0, addNewContent = false, rawPageMap, recordsMap,
}) {
  const dir = path.join(WORK, `normal-bench-${name}`);
  await setupScenario(dir, { baseRecords, activeSnapshotDir, activeVersion, legacyReplaceCount });
  const newEntry = addNewContent ? { loc: 'https://dmdwarrior.com/new-content-fixture/', lastmod: '2027-01-02T16:00:00+00:00', sitemap: 'post-sitemap1.xml', title: 'New fixture content' } : null;
  const newHtml = addNewContent ? makeHtml({ title: 'New fixture content', description: 'New fixture content description', body: 'New fixture content about exon 45 skipping in Duchenne muscular dystrophy. '.repeat(8) }) : null;
  const entries = entriesFromRecords(recordsMap, newEntry ? [newEntry] : []);
  const deps = {
    collectSitemapEntries: async () => ({ entries, sitemaps: [{ name: 'post-sitemap1.xml', count: entries.length }] }),
    createPageFetcher: () => async (url) => {
      if (addNewContent && url === newEntry.loc) return { outcome: 'ok', status: 200, finalUrl: url, html: newHtml };
      const body = rawPageMap.get(normalizeUrl(url));
      if (!body) return { outcome: 'removed', status: 404, finalUrl: url };
      return { outcome: 'ok', status: 200, finalUrl: url, html: await readFile(body, 'utf8') };
    },
  };
  const budget = {
    maxDocuments: budgetBatch,
    maxChunks: Math.max(DEFAULT_EMBEDDING_BUDGET.maxChunks, budgetBatch * 12),
    maxTokens: Math.max(DEFAULT_EMBEDDING_BUDGET.maxTokens, budgetBatch * 1500),
    maxDurationMs: 180_000,
  };
  const sampler = makeSampler();
  const cpuStart = process.cpuUsage();
  const t0 = Date.now();
  const result = await runLiveSync({
    env: { DATA_DIR: dir }, rootDir: ROOT, modelDir: MODEL_DIR,
    maxPages: batch, migrationMaxPages: batch, maxDurationMs: 300_000, deadlineReserveMs: 5_000,
    concurrency: 1, rateMs: 0, timeoutMs: 5000, retries: 0,
    embeddingConcurrency: 1, embeddingBatchSize: 8, embeddingBudget: budget,
    allowEmptyRecords: false, trigger: 'cron', deps,
  });
  const wallMs = Date.now() - t0;
  const cpu = process.cpuUsage(cpuStart);
  const peakRss = sampler.stop();
  const r = result.report;
  const out = {
    scenario: name,
    batch_documents: batch,
    embedding_budget: budget,
    status: r.status,
    error_class: r.error_class,
    wall_ms: wallMs,
    cpu_user_ms: Number((cpu.user / 1000).toFixed(1)),
    cpu_system_ms: Number((cpu.system / 1000).toFixed(1)),
    avg_cpu_percent: Number(((((cpu.user + cpu.system) / 1000) / Math.max(1, wallMs)) * 100).toFixed(1)),
    peak_rss_mb: peakRss,
    plan: r.plan ? { add: r.plan.add, refresh: r.plan.refresh, skip: r.plan.skip, deferred: r.plan.deferred, reasons: r.plan.reasons, migration_batch_limit: r.plan.migration_batch_limit } : null,
    counters: r.counters,
    migration: r.migration,
    migration_progress: r.migration_progress ? { migrated: r.migration_progress.migrated_documents, remaining_legacy: r.migration_progress.remaining_legacy_documents, migration_percentage: r.migration_progress.migration_percentage, total_chunks: r.migration_progress.total_chunks, estimated_remaining_runs: r.migration_progress.estimated_remaining_runs, estimated_completion_date: r.migration_progress.estimated_completion_date, coverage_gate_ready: r.migration_progress.coverage_gate_ready } : null,
    snapshot: { built: r.snapshot.built, activated: r.snapshot.activated, version: r.snapshot.version, bytes: r.snapshot.bytes, mb: r.snapshot.mb, documents: r.snapshot.documents, chunks: r.snapshot.chunks, embedded_chunks: r.snapshot.embedded_chunks, reused_chunks: r.snapshot.reused_chunks, cache_reused_chunks: r.snapshot.cache_reused_chunks, active_snapshot_reused_chunks: r.snapshot.active_snapshot_reused_chunks, metrics: r.snapshot.metrics ? { embedding_ms: r.snapshot.metrics.embedding_ms, lexical_build_ms: r.snapshot.metrics.lexical_build_ms, total_build_ms: r.snapshot.metrics.total_build_ms } : null, validation: r.snapshot.validation ? { ok: r.snapshot.validation.ok, checks: r.snapshot.validation.checks, passed: r.snapshot.validation.passed } : null },
    pending_before: r.pending.before?.total ?? null,
    pending_after: r.pending.after?.total ?? null,
    embedding_progress: r.embedding_progress,
    expected_progress: r.expected_progress,
    new_content_present: addNewContent ? (r.snapshot.activated && r.snapshot.documents >= 9041) : null,
    notes: r.notes,
  };
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return out;
}

async function runConcurrentHybrid() {
  const dir = path.join(WORK, 'normal-bench-concurrent');
  await rm(dir, { recursive: true, force: true });
  const indexRoot = path.join(dir, 'index');
  const cacheDir = path.join(dir, 'embedding-cache');
  await mkdir(indexRoot, { recursive: true });
  const rawQueries = (await readFile(path.join(ROOT, 'tests', 'retrieval', 'phase7-regressions.jsonl'), 'utf8')).trim().split(/\r?\n/).slice(0, 25).map((l) => JSON.parse(l));
  const snapshot = await loadSnapshot(OLD_SNAPSHOT, { includeExcerpts: true });
  const embedder = new E5Embedder({ modelDir: MODEL_DIR });
  await embedder.load();
  const engine = new SearchEngine(snapshot, { embedder });
  const runQueries = async () => {
    const latencies = [];
    let errors = 0;
    for (const q of rawQueries) {
      const t = performance.now();
      try {
        const res = await engine.search(q.query, { locale: q.locale, mode: 'hybrid', limit: 5 });
        if (!res || res.status === 'error') errors++;
      } catch { errors++; }
      latencies.push(performance.now() - t);
    }
    latencies.sort((a, b) => a - b);
    const pct = (p) => Number(latencies[Math.min(latencies.length - 1, Math.floor((latencies.length - 1) * p))].toFixed(2));
    return { queries: latencies.length, errors, p50Ms: pct(0.5), p95Ms: pct(0.95), maxMs: Number(latencies[latencies.length - 1].toFixed(2)) };
  };
  const baseline = await runQueries();
  const buildPromise = buildIncrementalSnapshotSupervised({
    payload: {
      recordsDir: path.join(WORK, 'bench-baseline-records'),
      indexRoot,
      modelDir: MODEL_DIR,
      version: 'concurrent-build-v1',
      reuseFrom: OLD_SNAPSHOT,
      dtype: 'q8',
      deadlineAt: Date.now() + 295_000,
      inventoryPath: null,
      batchSize: 8,
      embeddingCacheDir: cacheDir,
      embeddingPolicy: INDEXER_EMBEDDING_POLICY,
      embeddingBudget: { maxDocuments: 10, maxChunks: 600, maxTokens: 75_000, maxDurationMs: 120_000 },
    },
    indexRoot,
    version: 'concurrent-build-v1',
    deadlineAt: Date.now() + 295_000,
  }).then((r) => ({ ok: true, embedded: r.counts.embeddedChunks, cache_reused: r.counts.embeddingCacheReusedChunks, build_ms: r.metrics.total_build_ms })).catch((err) => ({ ok: false, error: err?.code || err?.name || String(err), message: err?.message || String(err) }));
  const during = await runQueries();
  const buildOutcome = await buildPromise;
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return { baseline_idle: baseline, during_supervised_build: during, build_outcome: buildOutcome, note: 'Parent process serves hybrid search with public-search E5Embedder while supervised build worker runs in a separate child process with indexer CPU policy; local machine only, not production capacity guarantee.' };
}

async function main() {
  const rawPageMap = await loadRawPageMap();
  const oldRecordsMap = await scanJsonFiles(OLD_RECORDS);
  const results = {};
  results['50_legacy_refresh'] = await runNormalScenario('50-legacy', { batch: 50, rawPageMap, recordsMap: oldRecordsMap });
  results['new_content_plus_legacy'] = await runNormalScenario('new-content-legacy', { batch: 50, addNewContent: true, rawPageMap, recordsMap: oldRecordsMap });
  results['75_legacy_refresh'] = await runNormalScenario('75-legacy', { batch: 75, rawPageMap, recordsMap: oldRecordsMap });
  results['100_legacy_refresh'] = await runNormalScenario('100-legacy', { batch: 100, rawPageMap, recordsMap: oldRecordsMap });
  const fullRecordsMap = await scanJsonFiles(FULL_RECORDS);
  results['late_stage_snapshot_growth'] = await runNormalScenario('late-stage', {
    batch: 50, baseRecords: FULL_RECORDS, activeSnapshotDir: FULL_SNAPSHOT, activeVersion: FULL_VERSION,
    legacyReplaceCount: 50, rawPageMap, recordsMap: fullRecordsMap,
  });
  const fullManifest = JSON.parse(await readFile(path.join(FULL_SNAPSHOT, 'manifest.json'), 'utf8'));
  const fullBytes = Object.values(fullManifest.files || {}).reduce((s, f) => s + (Number(f?.bytes) || 0), 0);
  results.final_full_coverage_snapshot = {
    version: FULL_VERSION,
    documents: fullManifest.doc_count,
    chunks: fullManifest.chunk_count,
    bytes: fullBytes,
    mb: Number((fullBytes / 1048576).toFixed(2)),
    files: Object.fromEntries(Object.entries(fullManifest.files || {}).map(([k, v]) => [k, v.bytes])),
    note: 'Existing verified local full-coverage-v1 manifest; final expected full-migration snapshot size.',
  };
  results.concurrent_hybrid_search_during_build = await runConcurrentHybrid();
  const artifact = {
    generatedAt: new Date().toISOString(),
    scope: 'Local normal migration benchmark with production snapshot/record copies and local raw HTML cache fixtures; no production access/load test',
    approvedStartConfig: { maxPages: 50, migrationMaxPages: 50, concurrency: 1, embeddingConcurrency: 1, rateMs: 500, embeddingBatchSize: 8, deadlineMs: 300_000, embeddingBudget: DEFAULT_EMBEDDING_BUDGET },
    scenarios: results,
  };
  await writeFile(ARTIFACT, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ out: ARTIFACT, scenarios: Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v.wall_ms ? { status: v.status, wall_ms: v.wall_ms, avg_cpu: v.avg_cpu_percent, peak_rss: v.peak_rss_mb, embedded: v.snapshot?.embedded_chunks, cache_reused: v.snapshot?.cache_reused_chunks, mb: v.snapshot?.mb, chunks: v.snapshot?.chunks, new_content_present: v.new_content_present } : v])) }, null, 2));
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
