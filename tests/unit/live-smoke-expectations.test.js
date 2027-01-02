import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadActiveSnapshotExpectations } from '../../scripts/verify/active-snapshot-expectations.mjs';

test('live smoke expectations load dynamically from active snapshot manifest', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-smoke-expect-'));
  try {
    const snapDir = path.join(tmp, 'index', 'snapshots', 'live-test');
    await mkdir(snapDir, { recursive: true });
    await writeFile(path.join(snapDir, 'manifest.json'), JSON.stringify({ index_version: 'live-test', doc_count: 9040, chunk_count: 40785, created_at: '2027-01-02T00:00:00.000Z' }));
    await writeFile(path.join(tmp, 'index', 'ACTIVE.json'), JSON.stringify({ active: 'snapshots/live-test', index_version: 'live-test' }));
    const fromDataDir = await loadActiveSnapshotExpectations({ rootDir: tmp, dataDir: tmp });
    assert.equal(fromDataDir.index_version, 'live-test');
    assert.equal(fromDataDir.documents, 9040);
    assert.equal(fromDataDir.chunks, 40785);
    const fromManifest = await loadActiveSnapshotExpectations({ rootDir: tmp, manifestPath: path.join(snapDir, 'manifest.json'), dataDir: path.join(tmp, 'missing') });
    assert.equal(fromManifest.index_version, 'live-test');
    assert.equal(fromManifest.manifestPath, path.join(snapDir, 'manifest.json'));
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('live smoke expectations fail closed on missing or invalid manifest', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-smoke-expect-bad-'));
  try {
    await assert.rejects(() => loadActiveSnapshotExpectations({ rootDir: tmp, dataDir: tmp, manifestPath: null }), /Cannot read active snapshot pointer/);
    const badManifest = path.join(tmp, 'manifest.json');
    await writeFile(badManifest, JSON.stringify({ index_version: 'x', doc_count: 0, chunk_count: 1 }));
    await assert.rejects(() => loadActiveSnapshotExpectations({ rootDir: tmp, manifestPath: badManifest }), /Invalid active snapshot manifest/);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
