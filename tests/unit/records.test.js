import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RecordStore, recordFilename } from '../../src/indexer/records.js';

function sampleRecord(overrides = {}) {
  return {
    document_id: 'article:tr:ornek-yazi',
    source_type: 'article',
    source_id: 'ornek-yazi',
    locale: 'tr',
    url: 'https://dmdwarrior.com/tr/ornek-yazi/',
    status: 'published',
    content_hash: 'abc',
    chunks: [],
    ...overrides,
  };
}

test('recordFilename is safe, deterministic and unique per document_id', () => {
  const a = recordFilename(sampleRecord());
  const b = recordFilename(sampleRecord({ document_id: 'article:tr:ornek-yazi-2' }));
  assert.match(a, /^[a-zA-Z0-9._-]+\.json$/);
  assert.notEqual(a, b);
  const weird = recordFilename(sampleRecord({ document_id: 'tool:zh:a/b:c*?', source_id: 'a/b:c*?' }));
  assert.match(weird, /^[a-zA-Z0-9._-]+\.json$/);
});

test('RecordStore writes atomically and loads records back', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-rec-'));
  try {
    const store = new RecordStore(tmp);
    const rec = sampleRecord();
    const target = await store.write(rec);
    assert.ok(target.startsWith(store.rootDir));
    const loaded = await store.read(rec.document_id);
    assert.deepEqual(loaded, rec);
    const map = await store.loadMap();
    assert.equal(map.size, 1);
    assert.equal(map.get(rec.document_id).url, rec.url);
    // overwrite same doc id replaces the record (no duplicate)
    await store.write({ ...rec, content_hash: 'def' });
    const map2 = await store.loadMap();
    assert.equal(map2.size, 1);
    assert.equal(map2.get(rec.document_id).content_hash, 'def');
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('RecordStore ignores corrupt/partial JSON files', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-rec-'));
  try {
    const store = new RecordStore(tmp);
    const good = sampleRecord();
    await store.write(good);
    const dir = path.dirname(store.pathFor(good));
    await writeFile(path.join(dir, 'broken__0000000000.json'), '{not valid json');
    const map = await store.loadMap();
    assert.equal(map.size, 1);
    assert.ok(map.has(good.document_id));
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('RecordStore loadMap filters by source type and locale', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-rec-'));
  try {
    const store = new RecordStore(tmp);
    await store.write(sampleRecord());
    await store.write(sampleRecord({ document_id: 'article:en:demo', source_id: 'demo', locale: 'en' }));
    await store.write(sampleRecord({ document_id: 'dictionary:tr:exon-skipping', source_type: 'dictionary', source_id: 'exon-skipping' }));
    assert.equal((await store.loadMap()).size, 3);
    assert.equal((await store.loadMap({ locale: 'tr' })).size, 2);
    assert.equal((await store.loadMap({ source_type: 'dictionary' })).size, 1);
    assert.equal((await store.loadMap({ source_type: 'article', locale: 'en' })).size, 1);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
