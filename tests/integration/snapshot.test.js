import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadSnapshot, resolveActiveSnapshot, SNAPSHOT_FILES, sha256Hex } from '../../src/indexer/snapshot.js';

async function makeSnapshot(root, name = 'snap-v1') {
  const dir = path.join(root, 'snapshots', name);
  await mkdir(dir, { recursive: true });
  const documents = [{ document_id: 'a', locale: 'en' }, { document_id: 'b', locale: 'tr' }];
  const chunks = [
    { chunk_id: 'c1', document_id: 'a', text: 'hello', vector_offset: 0 },
    { chunk_id: 'c2', document_id: 'b', text: 'merhaba', vector_offset: 2 },
  ];
  const vectors = new Float32Array([1, 0, 0, 1]);
  const bufs = {
    'documents.json': Buffer.from(JSON.stringify(documents)),
    'chunks.json': Buffer.from(JSON.stringify(chunks)),
    'vectors.f32': Buffer.from(vectors.buffer),
  };
  const files = {};
  for (const f of SNAPSHOT_FILES) {
    await writeFile(path.join(dir, f), bufs[f]);
    files[f] = { sha256: sha256Hex(bufs[f]), bytes: bufs[f].length };
  }
  const manifest = { snapshot_schema: 1, index_version: name, embedding_dim: 2, doc_count: 2, chunk_count: 2, files };
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  return { dir, manifest, bufs };
}

test('loadSnapshot verifies checksums and returns typed vectors', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-snap-'));
  try {
    const { dir } = await makeSnapshot(tmp);
    const snap = await loadSnapshot(dir);
    assert.equal(snap.documents.length, 2);
    assert.equal(snap.chunks.length, 2);
    assert.ok(snap.vectors instanceof Float32Array);
    assert.deepEqual([...snap.vectors], [1, 0, 0, 1]);
    assert.equal(snap.manifest.embedding_dim, 2);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('loadSnapshot rejects a tampered snapshot file', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-snap-'));
  try {
    const { dir, bufs } = await makeSnapshot(tmp);
    const tampered = Buffer.from(bufs['vectors.f32']);
    tampered[3] = 0; // changes float 1.0 to 0.0
    await writeFile(path.join(dir, 'vectors.f32'), tampered);
    await assert.rejects(() => loadSnapshot(dir), /Checksum mismatch for vectors\.f32/);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('loadSnapshot rejects vector size mismatches', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-snap-'));
  try {
    const { dir, manifest } = await makeSnapshot(tmp);
    const bad = new Float32Array([1, 0]);
    const buf = Buffer.from(bad.buffer);
    await writeFile(path.join(dir, 'vectors.f32'), buf);
    manifest.files['vectors.f32'] = { sha256: sha256Hex(buf), bytes: buf.length };
    await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
    await assert.rejects(() => loadSnapshot(dir), /vectors\.f32 size/);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('resolveActiveSnapshot reads ACTIVE.json and blocks path traversal', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-snap-'));
  try {
    await makeSnapshot(tmp);
    await writeFile(path.join(tmp, 'ACTIVE.json'), JSON.stringify({ active: 'snapshots/snap-v1', index_version: 'snap-v1' }));
    const { dir, active } = await resolveActiveSnapshot(tmp);
    assert.equal(active.index_version, 'snap-v1');
    assert.equal(dir, path.join(tmp, 'snapshots', 'snap-v1'));

    await writeFile(path.join(tmp, 'ACTIVE.json'), JSON.stringify({ active: '../outside' }));
    await assert.rejects(() => resolveActiveSnapshot(tmp), /outside index root/);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
