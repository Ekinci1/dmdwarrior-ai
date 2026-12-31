import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RecordStore } from '../../src/indexer/records.js';
import { writeSnapshot } from '../../src/indexer/snapshot-writer.js';
import { buildLexicalIndex } from '../../src/search/lexical-index.js';
import { prepareIndexInputs } from '../../src/indexer/build.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../../src/model/embedder.js';
import { extractClinicalTrial } from '../../src/indexer/sources/adapters/clinical-trial.js';
import { mergeTrialCountries } from '../../src/indexer/trial-countries-backfill.js';

const ROOT = process.cwd();
const SCRIPT = path.join(ROOT, 'scripts', 'index', 'backfill-trial-countries.mjs');
const url = 'https://dmdwarrior.com/clinical-trials/demo-trial';

function pageHtml() {
  return `<html><head><script type="application/ld+json">${JSON.stringify({
    '@type': 'MedicalStudy',
    name: 'Demo Public Trial',
    sponsor: { '@type': 'Organization', name: 'Demo Sponsor' },
    status: 'https://schema.org/Recruiting',
    identifier: 'NCT04906460',
    studyLocation: [{ '@type': 'Country', name: 'Türkiye' }],
  })}</script></head></html>`;
}

function record() {
  return {
    record_schema: 1,
    document_id: 'clinical_trial:en:demo-trial',
    source_type: 'clinical_trial',
    source_id: 'demo-trial',
    translation_group_id: 'clinical_trial:demo-trial',
    locale: 'en',
    url,
    status: 'published',
    unavailable_reason: null,
    source_lastmod: '2026-12-17T00:00:00.000Z',
    first_seen_at: '2026-12-30T09:00:00.000Z',
    last_fetched_at: '2026-12-30T09:00:00.000Z',
    last_verified_at: '2026-12-30T09:00:00.000Z',
    http_status: 200,
    final_url: url,
    title: 'Demo Public Trial',
    description: 'Demo trial description from current production record store.',
    published_at: '2026-07-03T00:00:00.000Z',
    modified_at: '2026-12-17',
    nct_ids: ['NCT04906460'],
    tags: [],
    content_hash: 'demo-content-hash',
    chunks: [{
      chunk_id: 'clinical_trial:en:demo-trial#1',
      document_id: 'clinical_trial:en:demo-trial',
      position: 0,
      text: 'Published trial chunk from current production record store.',
      text_hash: 'chunk-hash',
    }],
    app_contract: { adapter: 'clinical_trial', ok: true, issues: [] },
    trial: {
      studyTitle: 'Demo Public Trial',
      sponsor: 'Demo Sponsor',
      status: 'Recruiting',
      statusUrl: 'https://schema.org/Recruiting',
      nctIds: ['NCT04906460'],
    },
  };
}

function runBackfill(args) {
  const out = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120_000 });
  return { status: out.status, stdout: out.stdout, stderr: out.stderr };
}

async function seedCache(cacheDir, html) {
  await mkdir(cacheDir, { recursive: true });
  const key = createHash('sha256').update(url).digest('hex');
  await writeFile(path.join(cacheDir, `${key}.body`), html, 'utf8');
}

async function makeDataDir() {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-backfill-'));
  const store = new RecordStore(path.join(tmp, 'content', 'records'));
  await store.write(record());
  await seedCache(path.join(tmp, 'raw', 'pages'), pageHtml());
  return tmp;
}

test('backfill dry-run is read-only; apply respects locks, backs up only changed records and preserves other fields', async () => {
  const tmp = await makeDataDir();
  try {
    const store = new RecordStore(path.join(tmp, 'content', 'records'));
    const before = await store.loadAll();

    // Dry-run: no writes, no locks.
    const dryReportPath = path.join(tmp, 'dry.json');
    const dry = runBackfill(['--data-dir', tmp, '--dry-run', '--report', dryReportPath]);
    assert.equal(dry.status, 0, dry.stderr || dry.stdout);
    const dryReport = JSON.parse(await readFile(dryReportPath, 'utf8'));
    assert.equal(dryReport.status, 'success');
    assert.equal(dryReport.records_changed, 1);
    assert.equal(dryReport.groups_fetched, 1);
    assert.equal(dryReport.failures.length, 0);
    const afterDry = await store.loadAll();
    assert.equal(JSON.stringify(afterDry), JSON.stringify(before));
    await assert.rejects(() => readFile(path.join(tmp, 'content', 'sync.lock'), 'utf8'));

    // Existing sync lock blocks apply with exit code 2 and leaves records untouched.
    await writeFile(path.join(tmp, 'content', 'sync.lock'), '{"pid":1}\n', 'utf8');
    const locked = runBackfill(['--data-dir', tmp, '--apply', '--report', path.join(tmp, 'locked.json')]);
    assert.equal(locked.status, 2, locked.stderr || locked.stdout);
    const lockedReport = JSON.parse(await readFile(path.join(tmp, 'locked.json'), 'utf8'));
    assert.equal(lockedReport.status, 'failed');
    assert.match(lockedReport.error, /sync lock/i);
    assert.equal(JSON.stringify(await store.loadAll()), JSON.stringify(before));
    await assert.rejects(() => readFile(path.join(tmp, 'index', 'ops.lock'), 'utf8'));

    // Apply: updates only trial.countries, creates backup, releases locks.
    await rm(path.join(tmp, 'content', 'sync.lock'), { force: true });
    const applyReportPath = path.join(tmp, 'apply.json');
    const applied = runBackfill(['--data-dir', tmp, '--apply', '--report', applyReportPath]);
    assert.equal(applied.status, 0, applied.stderr || applied.stdout);
    const applyReport = JSON.parse(await readFile(applyReportPath, 'utf8'));
    assert.equal(applyReport.status, 'success');
    assert.equal(applyReport.records_changed, 1);
    assert.ok(applyReport.backup_dir);
    const after = (await store.loadAll())[0];
    assert.deepEqual(after.trial.countries, ['TR']);
    const expected = mergeTrialCountries(before[0], ['TR']).record;
    assert.deepEqual(after, expected);
    assert.equal(after.description, before[0].description);
    assert.deepEqual(after.chunks, before[0].chunks);
    assert.equal(after.modified_at, before[0].modified_at);
    const manifest = JSON.parse(await readFile(path.join(applyReport.backup_dir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.record_count, 1);
    assert.equal(manifest.records[0].document_id, 'clinical_trial:en:demo-trial');
    const backupRecord = JSON.parse(await readFile(path.join(applyReport.backup_dir, 'content', 'records', manifest.records[0].file), 'utf8'));
    assert.equal('countries' in backupRecord.trial, false);
    assert.equal(await readFile(path.join(applyReport.backup_dir, 'content', 'records', manifest.records[0].file), 'utf8').then((s) => s.includes('countries')), false);
    await assert.rejects(() => readFile(path.join(tmp, 'content', 'sync.lock'), 'utf8'));
    await assert.rejects(() => readFile(path.join(tmp, 'index', 'ops.lock'), 'utf8'));

    // Idempotent second dry-run reports no changes.
    const dry2Path = path.join(tmp, 'dry2.json');
    const dry2 = runBackfill(['--data-dir', tmp, '--dry-run', '--report', dry2Path]);
    assert.equal(dry2.status, 0, dry2.stderr || dry2.stdout);
    const r2 = JSON.parse(await readFile(dry2Path, 'utf8'));
    assert.equal(r2.records_changed, 0);
    assert.equal(r2.records_unchanged, 1);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('backfill fails closed when cached public source is missing and writes nothing', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-backfill-missing-'));
  try {
    const store = new RecordStore(path.join(tmp, 'content', 'records'));
    await store.write(record());
    await mkdir(path.join(tmp, 'raw', 'pages'), { recursive: true });
    const before = await store.loadAll();
    const res = runBackfill(['--data-dir', tmp, '--apply', '--report', path.join(tmp, 'report.json')]);
    assert.equal(res.status, 3, res.stderr || res.stdout);
    const report = JSON.parse(await readFile(path.join(tmp, 'report.json'), 'utf8'));
    assert.equal(report.status, 'failed');
    assert.equal(report.failures[0].outcome, 'cache_missing');
    assert.equal(JSON.stringify(await store.loadAll()), JSON.stringify(before));
    await assert.rejects(() => readFile(path.join(tmp, 'content', 'sync.lock'), 'utf8'));
    await assert.rejects(() => readFile(path.join(tmp, 'index', 'ops.lock'), 'utf8'));
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('backfill --apply --build-snapshot builds from current records with vector reuse, validates, activates and keeps the previous snapshot', async () => {
  const tmp = await makeDataDir();
  try {
    const rec = record();
    const inputs = prepareIndexInputs({ records: [rec], version: 'phase4-full-v1' });
    const chunks = inputs.chunks;
    const vectors = new Float32Array(chunks.length * E5_DIMENSIONS);
    for (let i = 0; i < chunks.length; i++) vectors[i * E5_DIMENSIONS] = 1;
    const lexical = buildLexicalIndex({ documents: inputs.documents, chunks });
    await writeSnapshot({
      indexRoot: path.join(tmp, 'index'),
      version: 'phase4-full-v1',
      documents: inputs.documents,
      chunks,
      vectors,
      lexical,
      excerpts: false,
      manifestBase: { embedding_model: E5_MODEL_ID, embedding_dtype: 'q8', embedding_dim: E5_DIMENSIONS, embedding_max_tokens: 512 },
    });
    await mkdir(path.join(tmp, 'inventory'), { recursive: true });
    await writeFile(path.join(tmp, 'inventory', 'inventory.json'), JSON.stringify({ generatedAt: new Date().toISOString(), entries: [] }) + '\n', 'utf8');
    const reportPath = path.join(tmp, 'migrate.json');
    const res = runBackfill(['--data-dir', tmp, '--model-dir', path.join(ROOT, 'model-cache'), '--apply', '--build-snapshot', '--report', reportPath]);
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(report.status, 'success');
    assert.equal(report.snapshot.activated, true);
    assert.equal(report.snapshot.validation_ok, true);
    assert.equal(report.snapshot.documents, 1);
    assert.equal(report.snapshot.chunks, 1);
    assert.equal(report.snapshot.embedded_chunks, 0);
    assert.equal(report.snapshot.reused_chunks, 1);
    const active = JSON.parse(await readFile(path.join(tmp, 'index', 'ACTIVE.json'), 'utf8'));
    assert.equal(active.index_version, report.snapshot.version);
    const docs = JSON.parse(await readFile(path.join(tmp, 'index', 'snapshots', active.index_version, 'documents.json'), 'utf8'));
    assert.deepEqual(docs[0].trial.countries, ['TR']);
    const snapshots = await readFile(path.join(tmp, 'index', 'snapshots', 'phase4-full-v1', 'manifest.json'), 'utf8');
    assert.ok(snapshots.includes('phase4-full-v1'), 'previous snapshot remains available for rollback');
    assert.equal(extractClinicalTrial(pageHtml()).trial.countries[0], 'TR');
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
