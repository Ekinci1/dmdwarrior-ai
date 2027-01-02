import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  appendEmbeddingCache,
  embeddingCacheStats,
  embeddingKey,
  readEmbeddingCache,
} from '../../src/indexer/embedding-cache.js';

function vec(seed, dim = 384) {
  const v = new Float32Array(dim);
  for (let i = 0; i < dim; i++) v[i] = seed === 0 ? 0 : (i === seed % dim ? 1 : 0);
  if (seed === 0) v[0] = 1;
  return v;
}

test('durable embedding cache appends, reloads needed keys, and rejects incompatible model metadata', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-embcache-'));
  try {
    const model = 'model-a';
    const dtype = 'q8';
    const dim = 384;
    const k1 = embeddingKey('input-1');
    const k2 = embeddingKey('input-2');
    const v1 = vec(1);
    const v2 = vec(2);
    const first = await appendEmbeddingCache({
      cacheDir: tmp, model, dtype, dim,
      entries: [{ key: k1, vector: v1 }],
    });
    assert.equal(first.appended, 1);
    await appendEmbeddingCache({
      cacheDir: tmp, model, dtype, dim,
      entries: [{ key: k2, vector: v2 }],
    });
    const read = await readEmbeddingCache({
      cacheDir: tmp, model, dtype, dim,
      neededKeys: new Set([k1, k2]),
    });
    assert.equal(read.compatible, true);
    assert.equal(read.hits.size, 2);
    assert.equal(read.hits.get(k1)[1], v1[1]);
    assert.equal(read.hits.get(k2)[2], v2[2]);

    const only = await readEmbeddingCache({ cacheDir: tmp, model, dtype, dim, neededKeys: new Set([k2]) });
    assert.equal(only.hits.size, 1);
    assert.ok(only.hits.has(k2));

    const incompatible = await readEmbeddingCache({
      cacheDir: tmp, model: 'model-b', dtype, dim,
      neededKeys: new Set([k1]),
    });
    assert.equal(incompatible.compatible, false);
    assert.equal(incompatible.hits.size, 0);
    const resetAppend = await appendEmbeddingCache({
      cacheDir: tmp, model: 'model-b', dtype, dim, entries: [{ key: k1, vector: v1 }],
    });
    assert.equal(resetAppend.reset, true);
    assert.equal(resetAppend.records, 1);
    const afterReset = await readEmbeddingCache({
      cacheDir: tmp, model: 'model-b', dtype, dim,
      neededKeys: new Set([k1]),
    });
    assert.equal(afterReset.compatible, true);
    assert.equal(afterReset.hits.size, 1);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('corrupt meta, tokenizer/preprocessing changes, and max-size cap are safely handled', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-embcache-meta-'));
  try {
    const model = 'model-a';
    const dtype = 'q8';
    const dim = 384;
    const k1 = embeddingKey('one');
    await appendEmbeddingCache({ cacheDir: tmp, model, dtype, dim, entries: [{ key: k1, vector: vec(1) }] });
    // Corrupt meta.json (simulated interrupted metadata write).
    await writeFile(path.join(tmp, 'meta.json'), '{broken json', 'utf8');
    const corruptRead = await readEmbeddingCache({ cacheDir: tmp, model, dtype, dim, neededKeys: new Set([k1]) });
    assert.equal(corruptRead.compatible, false);
    assert.equal(corruptRead.hits.size, 0);
    assert.match(corruptRead.reason, /meta_invalid_json/);
    const reset = await appendEmbeddingCache({ cacheDir: tmp, model, dtype, dim, entries: [{ key: k1, vector: vec(2) }] });
    assert.equal(reset.reset, true);
    assert.equal(reset.records, 1);

    // Tokenizer/preprocessing mismatch is rejected safely and append resets.
    const tokenChanged = await readEmbeddingCache({
      cacheDir: tmp, model, dtype, dim, inputFormat: 'other-format', neededKeys: new Set([k1]),
    });
    assert.equal(tokenChanged.compatible, false);
    const tokenSha = await readEmbeddingCache({
      cacheDir: tmp, model, dtype, dim, tokenizerSha256: 'different-tokenizer', neededKeys: new Set([k1]),
    });
    assert.equal(tokenSha.compatible, false);
    const resetToken = await appendEmbeddingCache({
      cacheDir: tmp, model, dtype, dim, tokenizerSha256: 'different-tokenizer', entries: [{ key: k1, vector: vec(3) }],
    });
    assert.equal(resetToken.reset, true);

    // Explicit max size guard prevents unbounded growth.
    await assert.rejects(
      () => appendEmbeddingCache({ cacheDir: tmp, model, dtype, dim, tokenizerSha256: 'different-tokenizer', entries: [{ key: embeddingKey('big'), vector: vec(4) }], maxBytes: 100 }),
      /embedding_cache_size_limit_exceeded/,
    );
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('durable embedding cache tolerates/truncates an incomplete tail after crash', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-embcache-tail-'));
  try {
    const model = 'model-a';
    const dtype = 'q8';
    const dim = 384;
    const k1 = embeddingKey('one');
    await appendEmbeddingCache({ cacheDir: tmp, model, dtype, dim, entries: [{ key: k1, vector: vec(1) }] });
    const dataPath = path.join(tmp, 'vectors.bin');
    const before = await stat(dataPath);
    await writeFile(dataPath, Buffer.concat([await readFile(dataPath), Buffer.from([1, 2, 3])]));
    const crashed = await stat(dataPath);
    assert.equal(crashed.size, before.size + 3);
    const readCrashed = await readEmbeddingCache({ cacheDir: tmp, model, dtype, dim, neededKeys: new Set([k1]) });
    assert.equal(readCrashed.hits.size, 1, 'valid record before corrupted tail is still readable');

    const k2 = embeddingKey('two');
    await appendEmbeddingCache({ cacheDir: tmp, model, dtype, dim, entries: [{ key: k2, vector: vec(2) }] });
    const after = await stat(dataPath);
    assert.equal(after.size, before.size * 2, 'incomplete tail was truncated before appending');
    const read2 = await readEmbeddingCache({ cacheDir: tmp, model, dtype, dim, neededKeys: new Set([k1, k2]) });
    assert.equal(read2.hits.size, 2);
    const stats = await embeddingCacheStats({ cacheDir: tmp });
    assert.equal(stats.meta.records, 2);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
