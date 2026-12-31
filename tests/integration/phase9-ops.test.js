import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeSnapshot } from '../../src/indexer/snapshot-writer.js';
import { validateSnapshotCandidate } from '../../src/indexer/snapshot-validation.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../../src/model/embedder.js';
import { buildLexicalIndex } from '../../src/search/lexical-index.js';
import { rotateFileIfNeeded, pruneJobReports, pruneSnapshots } from '../../src/indexer/log-rotation.js';
import { computePendingIndexChanges } from '../../src/indexer/pending.js';
import { computeReconcileCapacity } from '../../src/indexer/sync.js';
import { resolveContentPaths, resolveIndexPaths, resolveDataDir, resolveModelDir } from '../../src/config/paths.js';

const execFileAsync = promisify(execFile);
const ROOT = process.cwd();
const BASE = { embedding_model: E5_MODEL_ID, embedding_dtype: 'q8', embedding_dim: E5_DIMENSIONS, embedding_max_tokens: 512 };

function makeDoc(id, overrides = {}) {
  const slug = id.split(':').pop();
  return {
    document_id: id, source_type: id.split(':')[0], source_id: slug, locale: id.split(':')[1],
    translation_group_id: `${id.split(':')[0]}:${slug}`,
    url: `https://dmdwarrior.com/${slug}/`, title: `Title ${slug}`, description: `Description ${slug}.`,
    published_at: null, modified_at: null, nct_ids: [], tags: [], content_hash: `hash-${slug}`, status: 'published',
    index_version: 'v1', exon_numbers: [], alias_groups: [], chunk_start: 0, chunk_count: 1,
    ...overrides,
  };
}

function makeSnapshotInput(ids = ['article:en:a', 'dictionary:tr:b']) {
  const documents = ids.map((id, i) => makeDoc(id, { chunk_start: i }));
  const chunks = ids.map((id, i) => ({
    chunk_id: `${id}#1`, document_id: id, position: 0,
    text: `Source sentence for ${id}.`, text_hash: 'hash', vector_offset: i * E5_DIMENSIONS, embedding_model: `${E5_MODEL_ID}@q8`,
  }));
  const vectors = new Float32Array(ids.length * E5_DIMENSIONS);
  for (let i = 0; i < ids.length; i++) vectors[i * E5_DIMENSIONS] = 1;
  const lexical = buildLexicalIndex({ documents, chunks });
  return { documents, chunks, vectors, lexical };
}

test('paths: DATA_DIR / MODEL_DIR resolution and content/index paths share one contract', () => {
  assert.equal(resolveDataDir({ env: { DATA_DIR: '/srv/data' }, rootDir: '/app' }), path.resolve('/app', '/srv/data'));
  assert.equal(resolveModelDir({ env: { MODEL_DIR: 'models' }, rootDir: '/app' }), path.resolve('/app', 'models'));
  assert.equal(resolveDataDir({ env: {}, rootDir: '/app', override: '/x' }), path.resolve('/app', '/x'));
  const content = resolveContentPaths('/srv/data');
  assert.equal(content.recordsDir, path.resolve('/srv/data/content/records'));
  assert.equal(resolveIndexPaths('/srv/data').lastGoodPath, path.resolve('/srv/data/index/LAST_GOOD.json'));
});

test('reconciliation capacity: 9,030 docs at 4h cron fits a 7-day window with 300 pages/run and new-content headroom', () => {
  const c300 = computeReconcileCapacity({ dueTotal: 9030, maxPages: 300, cronIntervalHours: 4 });
  assert.equal(c300.runs_per_day, 6);
  assert.equal(c300.runs_per_week, 42);
  assert.equal(c300.weekly_capacity, 12_600);
  assert.equal(c300.required_pages_per_run_for_window, 215);
  assert.equal(c300.estimated_runs_for_due, 31);
  assert.equal(c300.estimated_days_for_due, 5.17);
  assert.equal(c300.new_content_headroom_pages_per_week, 3_570);
  assert.equal(c300.fits_window_with_max_pages, true);

  const c50 = computeReconcileCapacity({ dueTotal: 9030, maxPages: 50, cronIntervalHours: 4 });
  assert.equal(c50.weekly_capacity, 2_100);
  assert.equal(c50.estimated_runs_for_due, 181);
  assert.equal(c50.estimated_days_for_due, 30.17);
  assert.equal(c50.fits_window_with_max_pages, false);
  assert.equal(c50.required_pages_per_run_for_window, 215);
});

test('pending state detects add/update/remove and orphan-active records', () => {
  const records = new Map([
    ['article:en:same', { document_id: 'article:en:same', status: 'published', content_hash: 'h1', url: 'https://dmdwarrior.com/a', title: 'A', locale: 'en', source_type: 'article' }],
    ['article:en:new', { document_id: 'article:en:new', status: 'published', content_hash: 'h2', url: 'https://dmdwarrior.com/new', title: 'New', locale: 'en', source_type: 'article' }],
    ['article:en:changed', { document_id: 'article:en:changed', status: 'published', content_hash: 'new-hash', url: 'https://dmdwarrior.com/changed', title: 'Changed', locale: 'en', source_type: 'article' }],
    ['article:en:removed', { document_id: 'article:en:removed', status: 'unavailable', content_hash: 'old', url: 'https://dmdwarrior.com/removed', title: 'Removed', locale: 'en', source_type: 'article' }],
  ]);
  const active = [
    { document_id: 'article:en:same', content_hash: 'h1', url: 'https://dmdwarrior.com/a', title: 'A', locale: 'en', source_type: 'article' },
    { document_id: 'article:en:changed', content_hash: 'old-hash', url: 'https://dmdwarrior.com/changed', title: 'Changed', locale: 'en', source_type: 'article' },
    { document_id: 'article:en:removed', content_hash: 'old', url: 'https://dmdwarrior.com/removed', title: 'Removed', locale: 'en', source_type: 'article' },
    { document_id: 'article:en:orphan', content_hash: 'x', url: 'https://dmdwarrior.com/orphan', title: 'Orphan', locale: 'en', source_type: 'article' },
  ];
  const pending = computePendingIndexChanges({ records, activeDocuments: active });
  assert.deepEqual(pending.addIds, ['article:en:new']);
  assert.deepEqual(pending.updateIds, ['article:en:changed']);
  assert.deepEqual(pending.removeIds, ['article:en:removed']);
  assert.deepEqual(pending.orphanActiveIds, ['article:en:orphan']);
  assert.equal(pending.total, 3);
});

test('snapshot validation accepts a valid candidate and rejects duplicates, bad vectors, invalid URLs, missing excerpts, large drops and embedding mismatch', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-val-'));
  try {
    const valid = await writeSnapshot({ indexRoot: tmp, version: 'v1', ...makeSnapshotInput(), manifestBase: BASE });
    const ok = await validateSnapshotCandidate({ snapshotDir: valid.snapshotDir, requireExcerpts: true, expectedEmbedding: { model: E5_MODEL_ID, dtype: 'q8', dim: E5_DIMENSIONS } });
    assert.equal(ok.ok, true, JSON.stringify(ok.failed));

    // Duplicate URL across documents
    const dupUrl = makeSnapshotInput(['article:en:a', 'article:tr:b']);
    dupUrl.documents[1].url = dupUrl.documents[0].url;
    const rDup = await writeSnapshot({ indexRoot: tmp, version: 'dup-url', ...dupUrl, manifestBase: BASE, activate: false });
    const vDup = await validateSnapshotCandidate({ snapshotDir: rDup.snapshotDir });
    assert.ok(vDup.failed.includes('document_urls_unique'));

    // Vector not normalized
    const badVec = makeSnapshotInput(['article:en:a']);
    badVec.vectors[0] = 2;
    const rVec = await writeSnapshot({ indexRoot: tmp, version: 'bad-vec', ...badVec, manifestBase: BASE, activate: false });
    const vVec = await validateSnapshotCandidate({ snapshotDir: rVec.snapshotDir });
    assert.ok(vVec.failed.includes('vectors_normalized'));

    // Invalid URL host
    const badUrl = makeSnapshotInput(['article:en:a']);
    badUrl.documents[0].url = 'https://evil.example/a';
    const rUrl = await writeSnapshot({ indexRoot: tmp, version: 'bad-url', ...badUrl, manifestBase: BASE, activate: false });
    const vUrl = await validateSnapshotCandidate({ snapshotDir: rUrl.snapshotDir });
    assert.ok(vUrl.failed.includes('document_urls_valid'));

    // Missing excerpts when required
    const noEx = await writeSnapshot({ indexRoot: tmp, version: 'no-excerpts', ...makeSnapshotInput(), manifestBase: BASE, excerpts: false, activate: false });
    const vNoEx = await validateSnapshotCandidate({ snapshotDir: noEx.snapshotDir, requireExcerpts: true });
    assert.ok(vNoEx.failed.includes('excerpts_present'));

    // Large drop vs previous snapshot (3 docs -> 1 doc exceeds max 25 docs? maxDropCount 25 allows; use maxDropCount 0/ratio)
    const three = await writeSnapshot({ indexRoot: tmp, version: 'three', ...makeSnapshotInput(['article:en:a', 'article:en:b', 'article:en:c']), manifestBase: BASE, activate: false });
    const one = await writeSnapshot({ indexRoot: tmp, version: 'one', ...makeSnapshotInput(['article:en:a']), manifestBase: BASE, activate: false });
    const drop = await validateSnapshotCandidate({ snapshotDir: one.snapshotDir, previousSnapshotDir: three.snapshotDir, maxDropCount: 0, maxDropRatio: 0 });
    assert.ok(drop.failed.includes('no_unexpected_large_drop'));
    const dropAllowed = await validateSnapshotCandidate({ snapshotDir: one.snapshotDir, previousSnapshotDir: three.snapshotDir, maxDropCount: 0, maxDropRatio: 0, allowLargeRemoval: true });
    assert.equal(dropAllowed.ok, true);

    // Embedding model mismatch vs previous or expected
    const mismatch = await validateSnapshotCandidate({ snapshotDir: valid.snapshotDir, expectedEmbedding: { model: 'other-model', dtype: 'q8', dim: 384 } });
    assert.ok(mismatch.failed.includes('embedding_model_match'));

    // Internal verified trial country metadata is accepted; malformed country ids rejected.
    const withCountries = makeSnapshotInput(['clinical_trial:en:a']);
    withCountries.documents[0].trial = {
      studyTitle: 'Trial A', sponsor: 'Demo', status: 'Recruiting', statusUrl: 'https://schema.org/Recruiting',
      nctIds: ['NCT04906460'], countries: ['TR', 'US'],
    };
    const rCountries = await writeSnapshot({ indexRoot: tmp, version: 'trial-countries', ...withCountries, manifestBase: BASE, activate: false });
    const vCountries = await validateSnapshotCandidate({ snapshotDir: rCountries.snapshotDir });
    assert.equal(vCountries.ok, true, JSON.stringify(vCountries.failed));

    const badCountries = makeSnapshotInput(['clinical_trial:en:a']);
    badCountries.documents[0].trial = {
      studyTitle: 'Trial A', sponsor: 'Demo', status: 'Recruiting', statusUrl: 'https://schema.org/Recruiting',
      nctIds: ['NCT04906460'], countries: ['TURKEY'],
    };
    const rBadCountries = await writeSnapshot({ indexRoot: tmp, version: 'trial-bad-countries', ...badCountries, manifestBase: BASE, activate: false });
    const vBadCountries = await validateSnapshotCandidate({ snapshotDir: rBadCountries.snapshotDir });
    assert.ok(vBadCountries.failed.includes('document_fields_valid'));
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('log rotation rotates in place keeping tail and backups; job report retention prunes oldest', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-rot-'));
  try {
    const log = path.join(tmp, 'cron.log');
    await writeFile(log, 'A'.repeat(600) + 'TAIL-CONTENT');
    const res = await rotateFileIfNeeded(log, { maxBytes: 100, backups: 2, keepTailBytes: 50 });
    assert.equal(res.rotated, true);
    const after = await readFile(log, 'utf8');
    assert.equal(after.length, 50);
    assert.ok(after.endsWith('TAIL-CONTENT'));
    assert.equal((await readFile(`${log}.1`, 'utf8')).length, 562);
    assert.ok((await stat(`${log}.1`)).isFile());

    const jobs = path.join(tmp, 'jobs');
    await mkdir(jobs, { recursive: true });
    const now = Date.now();
    for (let i = 0; i < 6; i++) {
      const f = path.join(jobs, `job-${i}.json`);
      await writeFile(f, '{}');
      const old = new Date(now - (i + 1) * 86_400_000);
      await utimes(f, old, old);
    }
    await writeFile(path.join(jobs, 'latest.json'), '{}');
    const pruned = await pruneJobReports(jobs, { maxFiles: 2, maxAgeDays: 3, now });
    assert.equal(pruned.removed.length, 4);
    assert.ok((await stat(path.join(jobs, 'latest.json'))).isFile());
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('snapshot retention keeps protected/base snapshots and last N live snapshots; removes stale tmp dirs', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-ret-'));
  try {
    const snaps = path.join(tmp, 'snapshots');
    await mkdir(snaps, { recursive: true });
    const mk = async (name, ageDays) => {
      await mkdir(path.join(snaps, name), { recursive: true });
      await writeFile(path.join(snaps, name, 'manifest.json'), JSON.stringify({ index_version: name }));
      const t = new Date(Date.now() - ageDays * 86_400_000);
      await utimes(path.join(snaps, name, 'manifest.json'), t, t);
      await utimes(path.join(snaps, name), t, t);
    };
    await mk('phase4-full-v1', 30);
    await mk('live-1', 10);
    await mk('live-2', 8);
    await mk('live-3', 6);
    await mk('live-4', 4);
    await mk('active-live', 2);
    await mk('stale.tmp-1', 3);
    const res = await pruneSnapshots({ indexRoot: tmp, keep: 1, activeName: 'active-live', lastGoodName: 'live-4', removeStaleTempsMs: 3_600_000 });
    const remaining = (await (await import('node:fs/promises')).readdir(snaps)).sort();
    assert.ok(remaining.includes('phase4-full-v1'), 'base snapshot protected');
    assert.ok(remaining.includes('active-live'), 'active protected');
    assert.ok(remaining.includes('live-4'), 'last good protected');
    assert.ok(remaining.includes('live-3'), 'newest non-protected kept');
    assert.ok(!remaining.includes('live-1') && !remaining.includes('live-2'));
    assert.ok(!remaining.includes('stale.tmp-1'));
    assert.ok(res.removed.length >= 3);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('seed package + import is non-destructive: copies missing, skips identical, preserves conflicting live files unless explicit', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-seed-'));
  try {
    const source = path.join(tmp, 'source-data');
    const p = resolveContentPaths(source);
    await mkdir(path.join(p.recordsDir, 'article', 'en'), { recursive: true });
    const recordFile = path.join(p.recordsDir, 'article', 'en', 'rec__hash.json');
    await writeFile(recordFile, JSON.stringify({ document_id: 'article:en:rec', title: 'Source record' }));
    await mkdir(p.inventoryDir, { recursive: true });
    await writeFile(p.inventoryPath, JSON.stringify({ generatedAt: '2026-12-30T00:00:00Z', entries: [] }));
    const seedOut = path.join(tmp, 'seed');
    await execFileAsync(process.execPath, ['scripts/deploy/package-seed.mjs', '--data-dir', source, '--out', seedOut, '--skip-active-check'], { cwd: ROOT });
    const manifest = JSON.parse(await readFile(path.join(seedOut, 'SEED-MANIFEST.json'), 'utf8'));
    assert.equal(manifest.schema, 1);
    assert.ok(manifest.files.some((f) => f.path === 'content/records/article/en/rec__hash.json'));
    assert.ok(manifest.files.some((f) => f.path === 'inventory/inventory.json'));

    // Target has a newer/modified live record at the same path + existing active snapshot pointer.
    const target = path.join(tmp, 'target-data');
    const tp = resolveContentPaths(target);
    const idx = resolveIndexPaths(target);
    await mkdir(path.dirname(path.join(tp.recordsDir, 'article', 'en', 'rec__hash.json')), { recursive: true });
    await writeFile(path.join(tp.recordsDir, 'article', 'en', 'rec__hash.json'), JSON.stringify({ document_id: 'article:en:rec', title: 'Live newer record' }));
    await mkdir(path.join(idx.indexRoot, 'snapshots', 'live-x'), { recursive: true });
    await writeFile(path.join(idx.indexRoot, 'ACTIVE.json'), JSON.stringify({ active: 'snapshots/live-x', index_version: 'live-x' }));
    await mkdir(path.join(tp.recordsDir, 'dictionary', 'tr'), { recursive: true });
    const missingRel = 'content/records/dictionary/tr/missing__hash.json';
    // add missing file to manifest/source package after packaging for the import test
    await mkdir(path.join(seedOut, 'content', 'records', 'dictionary', 'tr'), { recursive: true });
    await writeFile(path.join(seedOut, 'content', 'records', 'dictionary', 'tr', 'missing__hash.json'), JSON.stringify({ document_id: 'dictionary:tr:missing' }));
    const manifestMod = JSON.parse(await readFile(path.join(seedOut, 'SEED-MANIFEST.json'), 'utf8'));
    const crypto = await import('node:crypto');
    const buf = await readFile(path.join(seedOut, missingRel.split('/').join(path.sep)));
    manifestMod.files.push({ path: missingRel, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') });
    await writeFile(path.join(seedOut, 'SEED-MANIFEST.json'), JSON.stringify(manifestMod, null, 2));

    const r1 = await execFileAsync(process.execPath, ['scripts/index/import-seed.mjs', '--seed', seedOut, '--data-dir', target], { cwd: ROOT });
    const s1 = JSON.parse(r1.stdout);
    assert.equal(s1.conflicts_preserved, 1, 'existing live record preserved');
    assert.ok(s1.copied >= 2, 'missing record + inventory copied');
    assert.equal(JSON.parse(await readFile(path.join(tp.recordsDir, 'article', 'en', 'rec__hash.json'), 'utf8')).title, 'Live newer record');
    assert.equal(JSON.parse(await readFile(path.join(tp.recordsDir, 'dictionary', 'tr', 'missing__hash.json'), 'utf8')).document_id, 'dictionary:tr:missing');
    assert.equal(JSON.parse(await readFile(path.join(idx.indexRoot, 'ACTIVE.json'), 'utf8')).index_version, 'live-x', 'ACTIVE untouched by seed');
    // Re-run skips identical
    const r2 = await execFileAsync(process.execPath, ['scripts/index/import-seed.mjs', '--seed', seedOut, '--data-dir', target], { cwd: ROOT });
    const s2 = JSON.parse(r2.stdout);
    assert.equal(s2.copied, 0);
    assert.ok(s2.skipped_identical >= 2);
    assert.equal(s2.conflicts_preserved, 1);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
