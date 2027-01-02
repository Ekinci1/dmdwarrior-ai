import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildIncrementalSnapshotSupervised } from '../../src/indexer/build-supervisor.js';
import { runLiveSync } from '../../src/indexer/sync.js';
import { resolveContentPaths, resolveIndexPaths } from '../../src/config/paths.js';
import { E5_DIMENSIONS } from '../../src/model/embedder.js';
import { makeHtml } from '../helpers/phase2.js';

function sitemapEntry(slug, title) {
  return { loc: `https://dmdwarrior.com/${slug}/`, lastmod: '2027-01-02T00:00:00+00:00', sitemap: 'post-sitemap1.xml', title };
}
function pageHtml(title, body) {
  return makeHtml({ title, description: `Description for ${title}`, body });
}
function fakeEmbedder({ failOn = null } = {}) {
  let calls = 0;
  let texts = 0;
  let lastInputs = 0;
  return {
    isLoaded: true,
    calls: () => calls,
    texts: () => texts,
    lastInputs: () => lastInputs,
    async load() { return 1; },
    async countTokens(inputs) { return inputs.length * 10; },
    async embedPassages(inputs) {
      calls++;
      texts += inputs.length;
      lastInputs = inputs.length;
      if (failOn && calls === failOn) throw new Error('simulated_budget_stop');
      return inputs.map(() => {
        const v = new Float32Array(E5_DIMENSIONS);
        v[0] = 1;
        return v;
      });
    },
  };
}

test('supervisor hard-kills a hung worker at deadline and removes staged temps', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-supervisor-'));
  try {
    const worker = path.join(tmp, 'hang-worker.mjs');
    await writeFile(worker, "process.on('message', () => { setInterval(() => {}, 1000); });\n", 'utf8');
    const indexRoot = path.join(tmp, 'index');
    const version = 'live-hang-v1';
    const tempStage = path.join(indexRoot, 'snapshots', `${version}.tmp-123-abc`);
    await mkdir(tempStage, { recursive: true });
    await writeFile(path.join(tempStage, 'partial'), 'x');
    const started = Date.now();
    await assert.rejects(
      () => buildIncrementalSnapshotSupervised({
        payload: {},
        indexRoot,
        version,
        deadlineAt: Date.now() + 150,
        workerPath: worker,
        exitWaitMs: 1000,
      }),
      (err) => err.code === 'deadline_exceeded',
    );
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 2500, `supervisor should enforce deadline promptly (took ${elapsed}ms)`);
    await assert.rejects(() => readFile(path.join(tempStage, 'partial')), /ENOENT/);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('whole-job deadline with supervised worker kill leaves no partial snapshot, stale lock, or pending loss and writes report', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-supervisor-job-'));
  const pidFile = path.join(tmp, 'worker.pid');
  try {
    const worker = path.join(tmp, 'hang-worker.mjs');
    await writeFile(worker, `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nprocess.on('message', () => { setInterval(() => {}, 1000); });\n`, 'utf8');
    const seed = sitemapEntry('supervisor-seed', 'Supervisor Seed');
    const next = sitemapEntry('supervisor-next', 'Supervisor Next');
    const pages = {
      [seed.loc]: pageHtml('Supervisor Seed', 'Supervisor seed content about exon skipping.'),
      [next.loc]: pageHtml('Supervisor Next', 'Supervisor next content about exon 44 deletion.'),
    };
    const state = { entries: [seed], pages };
    const fake = fakeEmbedder();
    const deps = {
      now: () => new Date('2027-01-02T15:00:00Z'),
      embedder: fake,
      collectSitemapEntries: async () => ({ entries: state.entries, sitemaps: [{ name: 'post-sitemap1.xml', count: state.entries.length }] }),
      createPageFetcher: () => async (url) => {
        const html = state.pages[url];
        return html ? { outcome: 'ok', status: 200, finalUrl: url, html } : { outcome: 'removed', status: 404, finalUrl: url };
      },
    };
    const base = { maxPages: 50, maxDurationMs: 60_000, concurrency: 1, rateMs: 0, timeoutMs: 5000, retries: 0 };
    const first = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...base, allowEmptyRecords: true, deps });
    assert.equal(first.report.status, 'success');
    const indexPaths = resolveIndexPaths(tmp);
    const contentPaths = resolveContentPaths(tmp);
    const activeBefore = await readFile(path.join(indexPaths.indexRoot, 'ACTIVE.json'), 'utf8');

    state.entries = [seed, next];
    delete deps.embedder;
    deps.buildWorkerPath = worker;
    const started = Date.now();
    const res = await runLiveSync({
      env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...base,
      maxDurationMs: 5000, deadlineReserveMs: 2500, allowEmptyRecords: false, deps,
    });
    const elapsed = Date.now() - started;
    assert.equal(res.report.status, 'interrupted');
    assert.equal(res.report.error_class, 'deadline_exceeded');
    assert.equal(res.report.deadline.exceeded, true);
    assert.equal(res.report.deadline.exceeded_phase, 'build');
    assert.equal(res.report.snapshot.activated, false);
    assert.ok(elapsed <= 5000, `supervised job including worker kill/cleanup/report should stay within hard deadline (took ${elapsed}ms)`);
    assert.ok(res.report.duration_ms <= 5000, `job report duration must stay within max_duration_ms (${res.report.duration_ms}ms)`);
    assert.equal(await readFile(path.join(indexPaths.indexRoot, 'ACTIVE.json'), 'utf8'), activeBefore);
    const pending = JSON.parse(await readFile(contentPaths.pendingPath, 'utf8'));
    assert.ok(pending.pending >= 1, 'pending changes preserved');
    await assert.rejects(() => readFile(contentPaths.syncLockPath, 'utf8'), /ENOENT/);
    const { readdir } = await import('node:fs/promises');
    const snaps = await readdir(indexPaths.snapshotsDir);
    assert.equal(snaps.some((n) => n.includes('.tmp-')), false, 'no half-written staged snapshot');
    const reportFiles = (await readdir(contentPaths.jobsDir)).filter((n) => n.startsWith('sync-') && n.endsWith('.json'));
    assert.ok(reportFiles.length >= 2, 'final job report written');
    const pid = Number(await readFile(pidFile, 'utf8'));
    assert.ok(pid > 0);
    await new Promise((r) => setTimeout(r, 150));
    let alive = true;
    try { process.kill(pid, 0); } catch { alive = false; }
    assert.equal(alive, false, 'supervisor killed only its own worker process');
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('embedding budget with zero progress is reported as a real failure, not expected progress', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-budget-zero-'));
  try {
    const seed = sitemapEntry('zero-seed', 'Zero Seed');
    const next = sitemapEntry('zero-next', 'Zero Next');
    const pages = {
      [seed.loc]: pageHtml('Zero Seed', 'Zero seed content about exon skipping.'),
      [next.loc]: pageHtml('Zero Next', 'Zero next content about exon 44 deletion.'),
    };
    const state = { entries: [seed], pages };
    const deps = {
      now: () => new Date('2027-01-02T15:00:00Z'),
      embedder: fakeEmbedder(),
      collectSitemapEntries: async () => ({ entries: state.entries, sitemaps: [{ name: 'post-sitemap1.xml', count: state.entries.length }] }),
      createPageFetcher: () => async (url) => {
        const html = state.pages[url];
        return html ? { outcome: 'ok', status: 200, finalUrl: url, html } : { outcome: 'removed', status: 404, finalUrl: url };
      },
    };
    const base = { maxPages: 50, maxDurationMs: 60_000, concurrency: 1, rateMs: 0, timeoutMs: 5000, retries: 0 };
    const first = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...base, allowEmptyRecords: true, deps });
    assert.equal(first.report.status, 'success');
    state.entries = [seed, next];
    const res = await runLiveSync({
      env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...base,
      allowEmptyRecords: false, deps,
      embeddingBudget: { maxDocuments: 50, maxChunks: 600, maxTokens: 1, maxDurationMs: 60000 },
    });
    assert.equal(res.report.status, 'failed');
    assert.equal(res.report.error_class, 'embedding_budget_no_progress');
    assert.equal(res.report.expected_progress, false);
    assert.equal(res.report.embedding_progress.expected_progress, false);
    assert.equal(res.report.embedding_progress.newly_embedded_chunks, 0);
    assert.ok(res.report.embedding_progress.remaining_embedding_chunks > 0);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('embedding budget persists computed vectors to durable cache and resumes without recomputing on next run', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-budget-'));
  try {
    const seed = sitemapEntry('budget-seed', 'Budget Seed');
    const a = sitemapEntry('budget-a', 'Budget A');
    const b = sitemapEntry('budget-b', 'Budget B');
    const pages = {
      [seed.loc]: pageHtml('Budget Seed', 'Budget Seed covers exon 44 deletion and dystrophin.'),
      [a.loc]: pageHtml('Budget A', 'Budget A covers exon 44 deletion and dystrophin.'),
      [b.loc]: pageHtml('Budget B', 'Budget B covers exon 51 skipping and dystrophin.'),
    };
    const embedder = fakeEmbedder();
    const state = { entries: [seed], pages };
    const deps = {
      now: () => new Date('2027-01-02T15:00:00Z'),
      embedder,
      collectSitemapEntries: async () => ({ entries: state.entries, sitemaps: [{ name: 'post-sitemap1.xml', count: state.entries.length }] }),
      createPageFetcher: () => async (url) => {
        const html = state.pages[url];
        return html ? { outcome: 'ok', status: 200, finalUrl: url, html } : { outcome: 'removed', status: 404, finalUrl: url };
      },
    };
    const base = {
      maxPages: 50, maxDurationMs: 60_000, concurrency: 1, rateMs: 0,
      timeoutMs: 5000, retries: 0,
    };
    // Seed an active snapshot with one doc, then add two new docs with a budget of 1 doc/run.
    const first = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...base, allowEmptyRecords: true, deps });
    assert.equal(first.report.status, 'success');
    // Replace seed with two new documents so both are pending in one build.
    state.entries = [a, b];
    const beforeCalls = embedder.calls();
    const budgetRun = await runLiveSync({
      env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...base,
      allowEmptyRecords: false, deps,
      embeddingBudget: { maxDocuments: 1, maxChunks: 100, maxTokens: 10000, maxDurationMs: 60000 },
    });
    assert.equal(budgetRun.report.status, 'interrupted');
    assert.equal(budgetRun.report.error_class, 'embedding_budget_exhausted');
    assert.equal(budgetRun.report.snapshot.activated, false);
    assert.ok(budgetRun.report.pending.after.total >= 1);
    assert.ok(embedder.calls() > beforeCalls, 'embedding work was attempted');
    const contentPaths = resolveContentPaths(tmp);
    const { stat } = await import('node:fs/promises');
    const cacheSize = (await stat(path.join(contentPaths.embeddingCacheDir, 'vectors.bin'))).size;
    assert.ok(cacheSize > 0, 'computed embeddings were persisted to durable cache');
    const callsAfterFirst = embedder.calls();
    const textsAfterFirst = embedder.texts();

    const resumeRun = await runLiveSync({
      env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...base,
      allowEmptyRecords: false, deps,
      embeddingBudget: { maxDocuments: 10, maxChunks: 100, maxTokens: 10000, maxDurationMs: 60000 },
    });
    assert.equal(resumeRun.report.status, 'success');
    assert.equal(resumeRun.report.snapshot.activated, true);
    assert.equal(resumeRun.report.pending.after.total, 0);
    assert.ok(resumeRun.report.snapshot.cache_reused_chunks > 0, 'cache reuse is reported');
    assert.ok(embedder.calls() > callsAfterFirst, 'remaining documents embedded');
    assert.ok(embedder.texts() - textsAfterFirst < textsAfterFirst, 'previously cached chunks were not recomputed wholesale');
    assert.equal(resumeRun.report.embedding_progress.snapshot_activated, true);
    assert.equal(resumeRun.report.embedding_progress.remaining_embedding_chunks, 0);
    assert.ok(resumeRun.report.embedding_progress.newly_embedded_chunks > 0 || resumeRun.report.embedding_progress.cache_reused_chunks > 0);
    const active = JSON.parse(await readFile(path.join(resolveIndexPaths(tmp).indexRoot, 'ACTIVE.json'), 'utf8'));
    assert.match(active.index_version, /^live-/);
    const cacheStats = await readFile(path.join(resolveIndexPaths(tmp).indexRoot, '..', 'content', 'embedding-cache', 'meta.json'), 'utf8').then(JSON.parse).catch(() => null);
    if (cacheStats) assert.equal(cacheStats.records, 0, 'cache compacted after activation (no pending records)');
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
