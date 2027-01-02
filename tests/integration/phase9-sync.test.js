import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runLiveSync, readSnapshotDocuments } from '../../src/indexer/sync.js';
import { parseTriggerArg } from '../../scripts/index/sync-live.mjs';
import { resolveContentPaths, resolveIndexPaths } from '../../src/config/paths.js';
import { makeHtml } from '../helpers/phase2.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../../src/model/embedder.js';
import { RecordStore } from '../../src/indexer/records.js';
import { writeSnapshot } from '../../src/indexer/snapshot-writer.js';
import { loadSnapshot } from '../../src/indexer/snapshot.js';
import { SearchEngine } from '../../src/search/engine.js';
import { buildLexicalIndex } from '../../src/search/lexical-index.js';
import { computePendingIndexChanges } from '../../src/indexer/pending.js';

function fakeEmbedder() {
  let calls = 0;
  let texts = 0;
  return {
    isLoaded: true,
    calls: () => calls,
    texts: () => texts,
    async load() { return 1; },
    async embedPassages(inputs) {
      calls++;
      texts += inputs.length;
      return inputs.map(() => {
        const v = new Float32Array(E5_DIMENSIONS);
        v[0] = 1;
        return v;
      });
    },
    async embedQueries(inputs) { return inputs.map(() => { const v = new Float32Array(E5_DIMENSIONS); v[0] = 1; return v; }); },
  };
}

function sitemapEntry(slug, { locale = 'en', lastmod = '2026-12-30T00:00:00+00:00', title } = {}) {
  const url = locale === 'en' ? `https://dmdwarrior.com/${slug}/` : `https://dmdwarrior.com/${locale}/${slug}/`;
  return { loc: url, lastmod, sitemap: 'post-sitemap1.xml', title };
}

function pageHtml(title, body) {
  return makeHtml({ title, description: `Description for ${title}`, body });
}

function makeDeps({ entries, pages, embedder = fakeEmbedder(), now = () => new Date('2026-12-30T10:00:00Z') } = {}) {
  const state = { entries, pages, embedder };
  return {
    state,
    deps: {
      now,
      embedder,
      collectSitemapEntries: async () => ({ entries: state.entries, sitemaps: [{ name: 'post-sitemap1.xml', count: state.entries.length }] }),
      createPageFetcher: () => async (url) => {
        const page = state.pages[url];
        if (!page) return { outcome: 'removed', status: 404, finalUrl: url };
        if (typeof page === 'function') return page(url);
        if (page.outcome) return page;
        return { outcome: 'ok', status: 200, finalUrl: url, html: page };
      },
    },
  };
}

const BASE_OPTIONS = {
  maxPages: 20,
  maxDurationMs: 60_000,
  concurrency: 1,
  rateMs: 0,
  allowEmptyRecords: true,
  timeoutMs: 5000,
  retries: 0,
};

async function tmpDir() {
  return mkdtemp(path.join(os.tmpdir(), 'dmdw-sync-'));
}

test('live sync: initial build activates snapshot with excerpts; unchanged rerun is no-op', async () => {
  const tmp = await tmpDir();
  try {
    const entry = sitemapEntry('exon-skipping', { title: 'Exon skipping' });
    const pages = { [entry.loc]: pageHtml('Exon skipping', 'Exon skipping is a strategy in Duchenne muscular dystrophy. It restores the reading frame.') };
    const { deps, state } = makeDeps({ entries: [entry], pages });
    const first = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, deps });
    assert.equal(first.exitCode, 0);
    assert.equal(first.report.status, 'success');
    assert.equal(first.report.snapshot.activated, true);
    assert.equal(first.report.snapshot.validation.ok, true);
    assert.equal(first.report.pending.after.total, 0);
    const indexPaths = resolveIndexPaths(tmp);
    const active = JSON.parse(await readFile(path.join(indexPaths.indexRoot, 'ACTIVE.json'), 'utf8'));
    assert.match(active.index_version, /^live-/);
    const snap = await loadSnapshot(path.join(indexPaths.indexRoot, 'snapshots', active.index_version));
    assert.equal(snap.documents.length, 1);
    assert.ok(snap.excerpts && snap.excerpts.offsets.length === 1);
    // LAST_GOOD is only written by a running runtime after it loads the snapshot;
    // pure snapshot activation must not mark an un-loaded candidate as last-known-good.
    await assert.rejects(() => readFile(path.join(indexPaths.indexRoot, 'LAST_GOOD.json'), 'utf8'));

    // Second run: same sitemap, unchanged record -> no snapshot build/no new version.
    const second = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, allowEmptyRecords: false, deps });
    assert.equal(second.exitCode, 0);
    assert.equal(second.report.status, 'success');
    assert.equal(second.report.snapshot.built, false);
    assert.equal(second.report.snapshot.activated, false);
    const active2 = JSON.parse(await readFile(path.join(indexPaths.indexRoot, 'ACTIVE.json'), 'utf8'));
    assert.equal(active2.index_version, active.index_version);
    assert.equal(state.embedder.calls(), 1);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('live sync: old chunking version is detected and refreshed even when sitemap lastmod is unchanged', async () => {
  const tmp = await tmpDir();
  try {
    const entry = sitemapEntry('migration-page', { title: 'Migration page' });
    const body = Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1} about exon skipping in Duchenne muscular dystrophy.`).join(' ') + ' TAIL_MIGRATION_MARKER';
    const pages = { [entry.loc]: pageHtml('Migration page', body) };
    const { deps, state } = makeDeps({ entries: [entry], pages });
    let fetchCalls = 0;
    const baseFactory = deps.createPageFetcher;
    deps.createPageFetcher = (limiter) => {
      const fetcher = baseFactory(limiter);
      return (url) => { fetchCalls++; return fetcher(url); };
    };
    const first = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, deps });
    assert.equal(first.report.status, 'success');
    assert.equal(fetchCalls, 1);
    const contentPaths = resolveContentPaths(tmp);
    const store = new RecordStore(contentPaths.recordsDir);
    const current = await store.read('article:en:migration-page');
    assert.ok(current.chunking_version);
    // Simulate a legacy record written before adaptive-full-v1 (old truncated chunks).
    const legacy = {
      ...current,
      chunking_version: undefined,
      chunk_manifest_hash: undefined,
      chunk_truncated: true,
      coverage_percentage: 40,
      main_text_chars: 400,
      chunks: current.chunks.slice(0, 1),
      chunk_count: 1,
    };
    delete legacy.chunking_version;
    delete legacy.chunk_manifest_hash;
    await store.write(legacy);
    state.entries = [entry]; // same lastmod, unchanged sitemap
    const second = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, allowEmptyRecords: false, deps });
    assert.equal(second.report.status, 'success');
    assert.equal(second.report.plan.reasons['refresh:chunking_version_upgrade'], 1);
    assert.equal(second.report.migration.planned_upgrades, 1);
    assert.equal(second.report.migration.batch_limit, 300);
    assert.equal(second.report.migration_progress.total_documents, 1);
    assert.equal(second.report.migration_progress.migrated_documents, 1);
    assert.equal(second.report.migration_progress.remaining_legacy_documents, 0);
    assert.equal(second.report.migration_progress.coverage_percentage, 100);
    assert.equal(second.report.migration_progress.new_content_chunking_current, true);
    assert.equal(fetchCalls, 2, 'legacy chunking record is re-fetched once even with unchanged lastmod');
    const refreshed = await store.read('article:en:migration-page');
    assert.notEqual(refreshed.chunking_version, undefined);
    assert.equal(refreshed.chunk_truncated, false);
    assert.equal(refreshed.coverage_percentage, 100);
    // Once refreshed, the next unchanged run does not re-fetch or migrate again.
    const third = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, allowEmptyRecords: false, deps });
    assert.equal(third.report.status, 'success');
    assert.equal(third.report.plan.reasons['refresh:chunking_version_upgrade'] || 0, 0);
    assert.equal(fetchCalls, 2);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('repeated blocked legacy page fetches halt migration safely without data loss or snapshot activation', async () => {
  const tmp = await tmpDir();
  try {
    const a = sitemapEntry('blocked-a', { title: 'Blocked A' });
    const b = sitemapEntry('blocked-b', { title: 'Blocked B' });
    const pages = {
      [a.loc]: { outcome: 'blocked', status: 403, finalUrl: a.loc },
      [b.loc]: { outcome: 'blocked', status: 403, finalUrl: b.loc },
    };
    const contentPaths = resolveContentPaths(tmp);
    const store = new RecordStore(contentPaths.recordsDir);
    const legacyRecords = [
      ['blocked-a', a],
      ['blocked-b', b],
    ];
    for (const [slug, entry] of legacyRecords) {
      await store.write({
        record_schema: 1, document_id: `article:en:${slug}`, source_type: 'article', source_id: slug,
        translation_group_id: `article:${slug}`, locale: 'en', url: entry.loc,
        status: 'published', title: entry.title, description: 'Legacy record.', source_lastmod: a.lastmod,
        first_seen_at: '2026-12-01T00:00:00.000Z', last_fetched_at: '2026-12-01T00:00:00.000Z',
        last_verified_at: '2026-12-01T00:00:00.000Z', content_hash: 'legacy-hash', chunks: [{ text: 'Legacy chunk.' }],
      });
    }
    const { deps } = makeDeps({ entries: [a, b], pages });
    const result = await runLiveSync({
      env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS,
      allowEmptyRecords: false, migrationMaxPages: 300, maxMigrationBlockedFailures: 2, deps,
    });
    assert.equal(result.report.status, 'failed');
    assert.equal(result.report.error_class, 'migration_halted_repeated_blocked');
    assert.equal(result.report.migration_halted?.reason, 'repeated_blocked_fetches');
    assert.equal(result.report.counters.failed_blocked, 2);
    assert.equal(result.report.snapshot.built, false, 'no partial snapshot activated after halt');
    const after = await store.loadMap();
    assert.equal(after.get('article:en:blocked-a')?.status, 'published');
    assert.equal(after.get('article:en:blocked-b')?.status, 'published');
    assert.equal(after.get('article:en:blocked-a')?.chunking_version, undefined, 'legacy records retained for safe retry');
    assert.ok(result.report.migration_progress.remaining_legacy_documents >= 1);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('live sync trigger reporting: default manual, explicit cron/manual, CLI parser forwards --trigger', async () => {
  assert.equal(parseTriggerArg([]), 'manual');
  assert.equal(parseTriggerArg(['--trigger', 'cron']), 'cron');
  assert.equal(parseTriggerArg(['--trigger', 'manual']), 'manual');
  assert.throws(() => parseTriggerArg(['--trigger', 'automatic']), /Invalid --trigger/);
  const tmp = await tmpDir();
  try {
    const entry = sitemapEntry('trigger-page', { title: 'Trigger page' });
    const pages = { [entry.loc]: pageHtml('Trigger page', 'Trigger page about exon skipping in Duchenne muscular dystrophy.') };
    const { deps, state } = makeDeps({ entries: [entry], pages });
    const indexPaths = resolveIndexPaths(tmp);
    const contentPaths = resolveContentPaths(tmp);

    const first = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, deps });
    assert.equal(first.report.status, 'success');
    assert.equal(first.report.trigger, 'manual', 'default trigger is manual');
    assert.equal(JSON.parse(await readFile(path.join(contentPaths.jobsDir, 'latest.json'), 'utf8')).trigger, 'manual');

    const cronRun = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, allowEmptyRecords: false, trigger: 'cron', deps });
    assert.equal(cronRun.report.status, 'success');
    assert.equal(cronRun.report.trigger, 'cron');
    assert.equal(JSON.parse(await readFile(path.join(contentPaths.jobsDir, 'latest.json'), 'utf8')).trigger, 'cron');
    assert.equal(JSON.parse(await readFile(path.join(contentPaths.jobsDir, 'last-success.json'), 'utf8')).trigger, 'cron');

    state.entries = [entry, sitemapEntry('trigger-page-2', { title: 'Trigger2' })];
    state.pages['https://dmdwarrior.com/trigger-page-2/'] = pageHtml('Trigger2', 'Trigger2 about new gene therapy.');
    const manualRun = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, allowEmptyRecords: false, trigger: 'manual', deps });
    assert.equal(manualRun.report.status, 'success');
    assert.equal(manualRun.report.trigger, 'manual');
    assert.equal(JSON.parse(await readFile(path.join(contentPaths.jobsDir, 'latest.json'), 'utf8')).trigger, 'manual');
    assert.ok(JSON.parse(await readFile(path.join(indexPaths.indexRoot, 'ACTIVE.json'), 'utf8')).index_version);

    await assert.rejects(
      () => runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, allowEmptyRecords: false, trigger: 'automatic', deps }),
      /Invalid trigger/,
    );
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('live sync dry-run passes saveCache:false and writes no runtime files', async () => {
  const tmp = await tmpDir();
  try {
    const entry = sitemapEntry('dry-run-page', { title: 'Dry run page' });
    const pages = { [entry.loc]: pageHtml('Dry run page', 'Exon skipping is a strategy in Duchenne muscular dystrophy.') };
    const base = makeDeps({ entries: [entry], pages });
    let captured = null;
    const deps = {
      ...base.deps,
      collectSitemapEntries: async (opts) => {
        captured = opts;
        return base.deps.collectSitemapEntries(opts);
      },
    };
    const res = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, dryRun: true, allowEmptyRecords: true, deps });
    assert.equal(res.report.status, 'dry_run');
    assert.equal(res.report.dry_run, true);
    assert.equal(captured.useCache, false);
    assert.equal(captured.saveCache, false, 'dry-run must not write sitemap cache metadata into DATA_DIR');
    assert.equal(captured.retries, BASE_OPTIONS.retries);
    assert.equal(captured.baseDelayMs, 1000);
    assert.equal(typeof captured.deadlineAt, 'number');
    const contentPaths = resolveContentPaths(tmp);
    await assert.rejects(() => stat(contentPaths.rawDir), 'dry-run must not create DATA_DIR/raw');
    await assert.rejects(() => stat(contentPaths.jobsDir), 'dry-run must not create DATA_DIR/jobs');
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('live sync: new content detected, snapshot incrementally built, only new chunks embedded, searchable; old snapshot retained', async () => {
  const tmp = await tmpDir();
  try {
    const a = sitemapEntry('exon-skipping', { title: 'Exon skipping' });
    const b = sitemapEntry('new-gene-therapy', { title: 'New gene therapy' });
    const pages = {
      [a.loc]: pageHtml('Exon skipping', 'Exon skipping is a strategy in Duchenne muscular dystrophy.'),
      [b.loc]: pageHtml('New gene therapy', 'New gene therapy results were published for Duchenne muscular dystrophy.'),
    };
    const { deps, state } = makeDeps({ entries: [a], pages });
    const first = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, deps });
    assert.equal(first.report.status, 'success');
    assert.equal(state.embedder.texts(), 1);
    const indexPaths = resolveIndexPaths(tmp);
    const v1 = JSON.parse(await readFile(path.join(indexPaths.indexRoot, 'ACTIVE.json'), 'utf8')).index_version;

    // New page appears in sitemap with newer lastmod.
    state.entries = [a, b];
    const second = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, allowEmptyRecords: false, deps });
    assert.equal(second.exitCode, 0);
    assert.equal(second.report.status, 'success');
    assert.equal(second.report.counters.added, 1);
    assert.equal(second.report.snapshot.built, true);
    assert.equal(second.report.snapshot.activated, true);
    assert.equal(second.report.snapshot.embedded_chunks, 1, 'only the new chunk is embedded');
    assert.equal(second.report.snapshot.reused_chunks, 1, 'unchanged chunk vector is reused');
    assert.equal(second.report.pending.after.total, 0);
    const v2 = JSON.parse(await readFile(path.join(indexPaths.indexRoot, 'ACTIVE.json'), 'utf8')).index_version;
    assert.notEqual(v2, v1);
    // old snapshot retained for rollback
    assert.ok((await stat(path.join(indexPaths.indexRoot, 'snapshots', v1, 'manifest.json'))).isFile());

    const snap = await loadSnapshot(path.join(indexPaths.indexRoot, 'snapshots', v2));
    const engine = new SearchEngine(snap, { embedder: null, options: { semanticMinByLocale: {}, lexicalMin: 0.1, lexicalMinTerms: 1, relativeGap: 0.1 } });
    const res = await engine.search('new gene therapy', { locale: 'en', mode: 'lexical' });
    assert.equal(res.status, 'ok');
    assert.ok(res.results.some((r) => r.id === 'article:en:new-gene-therapy'));
    assert.equal(res.results[0].excerpt, undefined, 'legacy lexical path may fall back; excerpt requires semantic best chunk');
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('sitemap failure is reported accurately and preserves ACTIVE, LAST_GOOD and durable records', async () => {
  const tmp = await tmpDir();
  try {
    const entry = sitemapEntry('keep-page', { title: 'Keep page' });
    const pages = { [entry.loc]: pageHtml('Keep page', 'Keep page about exon skipping in Duchenne muscular dystrophy.') };
    const { deps } = makeDeps({ entries: [entry], pages });
    const first = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, deps });
    assert.equal(first.report.status, 'success');
    const indexPaths = resolveIndexPaths(tmp);
    const contentPaths = resolveContentPaths(tmp);
    const { buildRuntime } = await import('../../src/server/runtime.js');
    const runtime = await buildRuntime({ env: { DATA_DIR: tmp, MODEL_ENABLED: 'false', INDEX_WATCH_ENABLED: 'false' }, rootDir: process.cwd() });
    runtime.indexHolder.stopWatching();
    const activeBefore = await readFile(path.join(indexPaths.indexRoot, 'ACTIVE.json'), 'utf8');
    const lastGoodBefore = await readFile(path.join(indexPaths.indexRoot, 'LAST_GOOD.json'), 'utf8');
    const store = new RecordStore(contentPaths.recordsDir);
    const recordsBefore = await store.loadMap();

    const failing = {
      ...deps,
      collectSitemapEntries: async () => {
        throw Object.assign(new Error('fetch failed'), { kind: 'network_error', attempts: 3 });
      },
    };
    const res = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, allowEmptyRecords: false, trigger: 'cron', deps: failing });
    assert.equal(res.exitCode, 1);
    assert.equal(res.report.status, 'failed');
    assert.equal(res.report.trigger, 'cron');
    assert.equal(res.report.error_class, 'sitemap_fetch_failed');
    assert.deepEqual(res.report.sitemap_fetch, {
      error_kind: 'network_error',
      http_status: null,
      attempts: 3,
      retry_limit: BASE_OPTIONS.retries,
    });
    assert.ok(res.report.notes.some((n) => n.includes('network_error') && n.includes('attempts 3')));
    assert.equal(res.report.snapshot.activated, false);
    assert.equal(await readFile(path.join(indexPaths.indexRoot, 'ACTIVE.json'), 'utf8'), activeBefore);
    assert.equal(await readFile(path.join(indexPaths.indexRoot, 'LAST_GOOD.json'), 'utf8'), lastGoodBefore);
    const recordsAfter = await store.loadMap();
    assert.equal(recordsAfter.size, recordsBefore.size);
    assert.equal(recordsAfter.get('article:en:keep-page').content_hash, recordsBefore.get('article:en:keep-page').content_hash);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('durable pending state: build failure keeps records pending; next run with no sitemap change replays them and activates', async () => {
  const tmp = await tmpDir();
  try {
    const a = sitemapEntry('exon-skipping', { title: 'Exon skipping' });
    const b = sitemapEntry('pending-article', { title: 'Pending article' });
    const pages = {
      [a.loc]: pageHtml('Exon skipping', 'Exon skipping is a strategy in Duchenne muscular dystrophy.'),
      [b.loc]: pageHtml('Pending article', 'Pending article about exon 44 deletion in Duchenne.'),
    };
    const { deps, state } = makeDeps({ entries: [a], pages });
    const first = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, deps });
    assert.equal(first.report.status, 'success');
    const indexPaths = resolveIndexPaths(tmp);
    const contentPaths = resolveContentPaths(tmp);
    const v1 = JSON.parse(await readFile(path.join(indexPaths.indexRoot, 'ACTIVE.json'), 'utf8')).index_version;

    // New page fetched and stored, but embedding fails after record store update.
    state.entries = [a, b];
    const failingEmbedder = {
      isLoaded: true,
      async load() { return 1; },
      async embedPassages() { throw new Error('embedding_failed'); },
    };
    deps.embedder = failingEmbedder;
    const failed = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, allowEmptyRecords: false, deps });
    assert.equal(failed.exitCode, 1);
    assert.equal(failed.report.status, 'failed');
    assert.equal(failed.report.error_class, 'Error');
    assert.equal(failed.report.snapshot.activated, false);
    assert.ok(failed.report.pending.after.total >= 1, 'changed record remains pending');
    // ACTIVE still points to v1; record store has the new published record.
    assert.equal(JSON.parse(await readFile(path.join(indexPaths.indexRoot, 'ACTIVE.json'), 'utf8')).index_version, v1);
    const store = new RecordStore(contentPaths.recordsDir);
    const records = await store.loadMap();
    assert.equal(records.get('article:en:pending-article').status, 'published');
    const pendingState = JSON.parse(await readFile(contentPaths.pendingPath, 'utf8'));
    assert.ok(pendingState.pending >= 1);
    const activeInfo = await readSnapshotDocuments(indexPaths.indexRoot);
    assert.equal(computePendingIndexChanges({ records, activeDocuments: activeInfo.documents }).total, 1);

    // Next run: sitemap has no further change; pending record must still be built and activated.
    const workingEmbedder = fakeEmbedder();
    deps.embedder = workingEmbedder;
    const recovered = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, allowEmptyRecords: false, deps });
    assert.equal(recovered.exitCode, 0);
    assert.equal(recovered.report.status, 'success');
    assert.equal(recovered.report.pending.before.total, 1);
    assert.equal(recovered.report.snapshot.built, true);
    assert.equal(recovered.report.snapshot.activated, true);
    assert.equal(recovered.report.pending.after.total, 0);
    const v2 = JSON.parse(await readFile(path.join(indexPaths.indexRoot, 'ACTIVE.json'), 'utf8')).index_version;
    assert.notEqual(v2, v1);
    const snap = await loadSnapshot(path.join(indexPaths.indexRoot, 'snapshots', v2));
    assert.ok(snap.documents.some((d) => d.document_id === 'article:en:pending-article'));
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('periodic reconciliation re-verifies stale content even with unchanged lastmod; priorities favor new content; reports due/age', async () => {
  const tmp = await tmpDir();
  try {
    const a = sitemapEntry('old-a', { title: 'Old A' });
    const b = sitemapEntry('old-b', { title: 'Old B' });
    const pages = {
      [a.loc]: pageHtml('Old A', 'Old A about exon skipping.'),
      [b.loc]: pageHtml('Old B', 'Old B about exon 44 deletion.'),
    };
    const { deps, state } = makeDeps({ entries: [a, b], pages, now: () => new Date('2026-12-30T10:00:00Z') });
    await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, deps });
    const contentPaths = resolveContentPaths(tmp);
    const store = new RecordStore(contentPaths.recordsDir);
    const before = await store.loadMap();
    assert.equal(before.get('article:en:old-a').last_verified_at, '2026-12-30T10:00:00.000Z');

    // 10 days later, lastmod unchanged; reconciliation window 168h -> both due.
    const later = new Date('2027-01-09T10:00:00Z');
    deps.now = () => later;
    state.entries = [a, b, sitemapEntry('fresh-c', { title: 'Fresh C', lastmod: '2027-01-09T00:00:00+00:00' })];
    state.pages['https://dmdwarrior.com/fresh-c/'] = pageHtml('Fresh C', 'Fresh C about new therapy.');
    const res = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, allowEmptyRecords: false, maxPages: 1, deps });
    assert.equal(res.report.status, 'success');
    assert.equal(res.report.reconcile.window_hours, 168);
    assert.ok(res.report.reconcile.due_total >= 2);
    assert.ok(res.report.reconcile.oldest_verification_age_hours >= 240);
    // Priority: fresh article processed before reconciliation even with limit=1.
    assert.ok(res.report.counters.added === 1 || res.report.snapshot.built === true);
    const after = await store.loadMap();
    assert.equal(after.get('article:en:fresh-c').status, 'published');
    // old records were deferred this batch and keep old verification time
    assert.equal(after.get('article:en:old-a').last_verified_at, '2026-12-30T10:00:00.000Z');
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('deadline budget covers snapshot build/validation; interrupted run leaves ACTIVE unchanged and pending durable', async () => {
  const tmp = await tmpDir();
  try {
    const entry = sitemapEntry('slow-article', { title: 'Slow article' });
    const pages = { [entry.loc]: pageHtml('Slow article', 'Slow article about exon skipping.') };
    const slowEmbedder = {
      isLoaded: true,
      async load() { return 1; },
      async embedPassages(inputs) {
        await new Promise((r) => setTimeout(r, 60));
        return inputs.map(() => { const v = new Float32Array(E5_DIMENSIONS); v[0] = 1; return v; });
      },
    };
    const { deps } = makeDeps({ entries: [entry], pages, embedder: slowEmbedder });
    const res = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, maxDurationMs: 25, deps });
    assert.equal(res.report.status, 'interrupted');
    assert.equal(res.report.deadline.exceeded, true);
    assert.equal(res.report.snapshot.activated, false);
    const indexPaths = resolveIndexPaths(tmp);
    await assert.rejects(() => readFile(path.join(indexPaths.indexRoot, 'ACTIVE.json'), 'utf8'));
    const contentPaths = resolveContentPaths(tmp);
    const pending = JSON.parse(await readFile(contentPaths.pendingPath, 'utf8'));
    assert.ok(pending.pending >= 1);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('safe removal: transient/blocked/404/410/temporary redirect do not remove valid content; permanent redirect to inventory does', async () => {
  const tmp = await tmpDir();
  try {
    const a = sitemapEntry('keep-a', { title: 'Keep A' });
    const b = sitemapEntry('remove-404', { title: 'Remove 404' });
    const c = sitemapEntry('temp-redirect', { title: 'Temp redirect' });
    const pages = {
      [a.loc]: pageHtml('Keep A', 'Keep A about exon skipping.'),
      [b.loc]: pageHtml('Remove 404', 'Remove 404 about exon 44.'),
      [c.loc]: pageHtml('Temp redirect', 'Temp redirect about exon 51.'),
    };
    const { deps, state } = makeDeps({ entries: [a, b, c], pages });
    await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, deps });
    const contentPaths = resolveContentPaths(tmp);
    const store = new RecordStore(contentPaths.recordsDir);

    // All three disappear from sitemap: a=403 blocked, b=404 removed, c=302 temporary redirect.
    state.entries = [];
    state.pages[a.loc] = { outcome: 'blocked', status: 403, finalUrl: a.loc };
    state.pages[b.loc] = { outcome: 'removed', status: 404, finalUrl: b.loc };
    state.pages[c.loc] = { outcome: 'redirected', status: 200, finalUrl: 'https://dmdwarrior.com/keep-a/', permanent: false };
    const res = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, allowEmptyRecords: false, deps });
    // Empty sitemap is treated as invalid and must never trigger removals.
    assert.equal(res.report.status, 'failed');
    assert.equal(res.report.error_class, 'sitemap_empty_or_invalid');
    let after = await store.loadMap();
    assert.equal(after.get('article:en:keep-a').status, 'published');
    assert.equal(after.get('article:en:remove-404').status, 'published');

    // Non-empty sitemap with only a new entry; old pages missing -> verify_removed fetch outcomes.
    state.entries = [sitemapEntry('new-z', { title: 'New Z' })];
    state.pages['https://dmdwarrior.com/new-z/'] = pageHtml('New Z', 'New Z about care.');
    const res2 = await runLiveSync({ env: { DATA_DIR: tmp }, rootDir: process.cwd(), ...BASE_OPTIONS, allowEmptyRecords: false, deps });
    assert.equal(res2.report.status, 'success');
    after = await store.loadMap();
    assert.equal(after.get('article:en:keep-a').status, 'published', '403 blocked keeps record');
    assert.equal(after.get('article:en:temp-redirect').status, 'published', 'temporary redirect keeps record');
    assert.equal(after.get('article:en:remove-404').status, 'unavailable', '404 verified removal');
    assert.equal(after.get('article:en:new-z').status, 'published');
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('last known good recovery: corrupt ACTIVE falls back to LAST_GOOD at startup and repairs ACTIVE', async () => {
  const tmp = await tmpDir();
  try {
    const indexRoot = path.join(tmp, 'index');
    const docs = [{
      document_id: 'dictionary:en:exon-skipping', source_type: 'dictionary', source_id: 'exon-skipping', locale: 'en',
      translation_group_id: 'dictionary:exon-skipping', url: 'https://dmdwarrior.com/duchenne-dictionary/exon-skipping',
      title: 'Exon Skipping', description: 'Exon skipping restores the reading frame.', published_at: null, modified_at: null,
      nct_ids: [], tags: [], content_hash: 'h1', status: 'published', index_version: 'v1', exon_numbers: [], alias_groups: [],
      chunk_start: 0, chunk_count: 1,
    }];
    const chunks = [{ chunk_id: 'dictionary:en:exon-skipping#1', document_id: 'dictionary:en:exon-skipping', position: 0, text: 'Exon skipping restores the reading frame.', text_hash: 't', vector_offset: 0, embedding_model: `${E5_MODEL_ID}@q8` }];
    const vectors = new Float32Array(E5_DIMENSIONS); vectors[0] = 1;
    const lexical = buildLexicalIndex({ documents: docs, chunks });
    await writeSnapshot({
      indexRoot, version: 'v1', documents: docs, chunks, vectors, lexical,
      manifestBase: { embedding_model: E5_MODEL_ID, embedding_dtype: 'q8', embedding_dim: E5_DIMENSIONS, embedding_max_tokens: 512 },
    });
    const { buildRuntime } = await import('../../src/server/runtime.js');
    // A real runtime start loads v1 successfully and only then writes LAST_GOOD.
    const initialRuntime = await buildRuntime({ env: { DATA_DIR: tmp, MODEL_ENABLED: 'false', INDEX_WATCH_ENABLED: 'false' }, rootDir: process.cwd() });
    initialRuntime.indexHolder.stopWatching();
    assert.equal(JSON.parse(await readFile(path.join(indexRoot, 'LAST_GOOD.json'), 'utf8')).index_version, 'v1');
    const docsV2 = docs.map((d) => ({ ...d, index_version: 'v2', title: 'Exon Skipping V2' }));
    await writeSnapshot({
      indexRoot, version: 'v2', documents: docsV2, chunks, vectors, lexical,
      manifestBase: { embedding_model: E5_MODEL_ID, embedding_dtype: 'q8', embedding_dim: E5_DIMENSIONS, embedding_max_tokens: 512 },
      activate: false,
    });
    // Corrupt ACTIVE to point at a non-existent/corrupt snapshot; LAST_GOOD stays v1.
    await writeFile(path.join(indexRoot, 'ACTIVE.json'), JSON.stringify({ active: 'snapshots/missing', index_version: 'missing' }));
    const runtime = await buildRuntime({ env: { DATA_DIR: tmp, MODEL_ENABLED: 'false', INDEX_WATCH_ENABLED: 'false' }, rootDir: process.cwd() });
    try {
      assert.equal(runtime.snapshot.index_version, 'v1');
      assert.equal(runtime.indexHolder.current.recoveredFromLastGood, true);
      const repaired = JSON.parse(await readFile(path.join(indexRoot, 'ACTIVE.json'), 'utf8'));
      assert.equal(repaired.index_version, 'v1');
    } finally {
      runtime.indexHolder.stopWatching();
    }
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('hot reload: ACTIVE swap loads new snapshot without restart; corrupt candidate keeps old engine', async () => {
  const tmp = await tmpDir();
  try {
    const indexRoot = path.join(tmp, 'index');
    const mk = (version, title) => {
      const documents = [{
        document_id: `clinical_trial:en:${version}`, source_type: 'clinical_trial', source_id: version, locale: 'en',
        translation_group_id: `clinical_trial:${version}`, url: `https://dmdwarrior.com/clinical-trials/${version}`,
        title: `${title} NCT04906460`, description: `${title} restores the reading frame for NCT04906460.`, published_at: null, modified_at: null,
        nct_ids: ['NCT04906460'], tags: [], content_hash: `h-${version}`, status: 'published', index_version: version, exon_numbers: [], alias_groups: [],
        chunk_start: 0, chunk_count: 1,
        trial: { studyTitle: title, sponsor: 'Test', status: 'Recruiting', statusUrl: 'https://schema.org/Recruiting', nctIds: ['NCT04906460'] },
      }];
      const chunks = [{ chunk_id: `clinical_trial:en:${version}#1`, document_id: `clinical_trial:en:${version}`, position: 0, text: `${title} restores the reading frame for NCT04906460.`, text_hash: 't', vector_offset: 0, embedding_model: `${E5_MODEL_ID}@q8` }];
      const vectors = new Float32Array(E5_DIMENSIONS); vectors[0] = 1;
      const lexical = buildLexicalIndex({ documents, chunks });
      return { documents, chunks, vectors, lexical };
    };
    const base = { embedding_model: E5_MODEL_ID, embedding_dtype: 'q8', embedding_dim: E5_DIMENSIONS, embedding_max_tokens: 512 };
    const v1 = mk('v1', 'Exon Skipping V1');
    await writeSnapshot({ indexRoot, version: 'v1', ...v1, manifestBase: base });
    const { buildRuntime } = await import('../../src/server/runtime.js');
    const runtime = await buildRuntime({
      env: { DATA_DIR: tmp, MODEL_ENABLED: 'false', INDEX_WATCH_ENABLED: 'false' },
      rootDir: process.cwd(),
    });
    try {
      assert.equal(JSON.parse(await readFile(path.join(indexRoot, 'LAST_GOOD.json'), 'utf8')).index_version, 'v1');
      const search = (q) => runtime.engine.search(q, { locale: 'en', mode: 'hybrid' });
      const r1 = await search('NCT04906460');
      assert.equal(r1.results[0].id, 'clinical_trial:en:v1');

      const v2 = mk('v2', 'Exon Skipping V2');
      await writeSnapshot({ indexRoot, version: 'v2', ...v2, manifestBase: base });
      // Activation alone must not update LAST_GOOD; only runtime reload does.
      assert.equal(JSON.parse(await readFile(path.join(indexRoot, 'LAST_GOOD.json'), 'utf8')).index_version, 'v1');
      const reload = await runtime.indexHolder.checkNow();
      assert.equal(reload.reloaded, true);
      assert.equal(runtime.healthInfo().index_version, 'v2');
      assert.equal(JSON.parse(await readFile(path.join(indexRoot, 'LAST_GOOD.json'), 'utf8')).index_version, 'v2');
      const r2 = await runtime.engine.search('NCT04906460', { locale: 'en', mode: 'hybrid' });
      assert.equal(r2.results[0].id, 'clinical_trial:en:v2');

      // Corrupt candidate via ACTIVE.json pointing to a tampered snapshot.
      const badDir = path.join(indexRoot, 'snapshots', 'bad');
      const vBad = mk('bad', 'Bad');
      await writeSnapshot({ indexRoot, version: 'bad', ...vBad, manifestBase: base, activate: false });
      const vecPath = path.join(badDir, 'vectors.f32');
      const buf = await readFile(vecPath); buf[0] = buf[0] ^ 0xff; await writeFile(vecPath, buf);
      await writeFile(path.join(indexRoot, 'ACTIVE.json'), JSON.stringify({ active: 'snapshots/bad', index_version: 'bad' }));
      const rejected = await runtime.indexHolder.checkNow();
      assert.equal(rejected.rejected, true);
      assert.equal(runtime.healthInfo().index_version, 'v2', 'current engine remains active');
      assert.equal(JSON.parse(await readFile(path.join(indexRoot, 'LAST_GOOD.json'), 'utf8')).index_version, 'v2', 'failed hot reload must not update LAST_GOOD');
      const r3 = await runtime.engine.search('NCT04906460', { locale: 'en', mode: 'hybrid' });
      assert.equal(r3.results[0].id, 'clinical_trial:en:v2');

      // Application restart with corrupt ACTIVE recovers LAST_GOOD (v2) and repairs ACTIVE.
      runtime.indexHolder.stopWatching();
      const restarted = await buildRuntime({ env: { DATA_DIR: tmp, MODEL_ENABLED: 'false', INDEX_WATCH_ENABLED: 'false' }, rootDir: process.cwd() });
      try {
        assert.equal(restarted.snapshot.index_version, 'v2');
        assert.equal(restarted.indexHolder.current.recoveredFromLastGood, true);
        assert.equal(JSON.parse(await readFile(path.join(indexRoot, 'ACTIVE.json'), 'utf8')).index_version, 'v2');
        assert.equal(JSON.parse(await readFile(path.join(indexRoot, 'LAST_GOOD.json'), 'utf8')).index_version, 'v2');
      } finally {
        restarted.indexHolder.stopWatching();
      }
    } finally {
      runtime.indexHolder.stopWatching();
    }
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('snapshot written with excerpts sidecar can serve safe excerpt text without loading chunks into engine', async () => {
  const tmp = await tmpDir();
  try {
    const indexRoot = path.join(tmp, 'index');
    const text = 'Exon skipping restores the reading frame. It is studied in Duchenne muscular dystrophy.';
    const docs = [{
      document_id: 'dictionary:en:exon-skipping', source_type: 'dictionary', source_id: 'exon-skipping', locale: 'en',
      translation_group_id: 'dictionary:exon-skipping', url: 'https://dmdwarrior.com/duchenne-dictionary/exon-skipping',
      title: 'Exon Skipping', description: 'Short description.', published_at: null, modified_at: null,
      nct_ids: [], tags: [], content_hash: 'h1', status: 'published', index_version: 'v1', exon_numbers: [], alias_groups: [],
      chunk_start: 0, chunk_count: 1,
    }];
    const chunks = [{ chunk_id: 'dictionary:en:exon-skipping#1', document_id: 'dictionary:en:exon-skipping', position: 0, text, text_hash: 't', vector_offset: 0, embedding_model: `${E5_MODEL_ID}@q8` }];
    const vectors = new Float32Array(E5_DIMENSIONS); vectors[0] = 1;
    await writeSnapshot({ indexRoot, version: 'v1', documents: docs, chunks, vectors, manifestBase: { embedding_model: E5_MODEL_ID, embedding_dtype: 'q8', embedding_dim: E5_DIMENSIONS, embedding_max_tokens: 512 } });
    const snap = await loadSnapshot(path.join(indexRoot, 'snapshots', 'v1'));
    assert.ok(snap.excerpts.buffer.length > 0);
    assert.equal(snap.excerpts.buffer.subarray(...snap.excerpts.offsets[0]).toString('utf8'), text);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
