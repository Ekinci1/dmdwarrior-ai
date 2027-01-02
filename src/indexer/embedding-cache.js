/**
 * Durable append-only embedding cache for background indexer/snapshot builds.
 *
 * Layout under cacheDir:
 *   meta.json    - model/dtype/dim + tokenizer/preprocessing fingerprint + record count
 *   vectors.bin  - repeated records: 32-byte SHA-256 key + dim little-endian float32 vector
 *
 * Embeddings are written per successful micro-batch and fsynced so a hard
 * deadline/supervisor kill cannot lose already-computed vectors. Partial
 * trailing records are ignored on read and truncated before the next append.
 * Corrupt/incompatible cache metadata is safely rejected; the next append
 * resets the cache instead of failing the sync job. Cache size is bounded and
 * compacted after snapshot activation.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const EMBEDDING_CACHE_SCHEMA = 1;
export const EMBEDDING_CACHE_MAX_BYTES = 128 * 1024 * 1024;
export const EMBEDDING_INPUT_FORMAT = 'e5-passage-title-newline-v1';

export function embeddingKey(input) {
  return createHash('sha256').update(input).digest('hex');
}

function metaPath(cacheDir) {
  return path.join(cacheDir, 'meta.json');
}

function dataPath(cacheDir) {
  return path.join(cacheDir, 'vectors.bin');
}

function recordBytesFor(dim) {
  return 32 + dim * 4;
}

function isCompatibleMeta(meta, { model, dtype, dim, inputFormat, tokenizerSha256 }) {
  return Boolean(meta)
    && meta.schema === EMBEDDING_CACHE_SCHEMA
    && meta.model === model
    && meta.dtype === dtype
    && meta.dim === dim
    && meta.input_format === inputFormat
    && meta.tokenizer_sha256 === tokenizerSha256
    && meta.record_bytes === recordBytesFor(dim);
}

async function readMetaState(cacheDir) {
  let raw;
  try {
    raw = await readFile(metaPath(cacheDir), 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return { exists: false, valid: false, meta: null, error: null };
    return { exists: true, valid: false, meta: null, error: String(err?.message || err) };
  }
  try {
    const meta = JSON.parse(raw);
    if (!meta || typeof meta !== 'object') return { exists: true, valid: false, meta: null, error: 'meta_not_object' };
    return { exists: true, valid: true, meta, error: null };
  } catch (err) {
    return { exists: true, valid: false, meta: null, error: `meta_invalid_json:${err?.message || err}` };
  }
}

/**
 * Load cached vectors only for the requested chunk keys.
 * Missing/corrupt/incompatible cache directories safely yield no hits.
 */
export async function readEmbeddingCache({
  cacheDir,
  model,
  dtype,
  dim,
  inputFormat = EMBEDDING_INPUT_FORMAT,
  tokenizerSha256 = null,
  neededKeys = new Set(),
}) {
  const result = {
    hits: new Map(),
    scannedRecords: 0,
    loadedRecords: 0,
    compatible: false,
    reason: null,
    cacheDir: cacheDir || null,
  };
  if (!cacheDir || !neededKeys || neededKeys.size === 0) return result;
  const state = await readMetaState(cacheDir);
  if (!state.exists) {
    result.reason = 'meta_missing';
    return result;
  }
  if (!state.valid) {
    result.reason = state.error || 'meta_invalid';
    return result;
  }
  if (!isCompatibleMeta(state.meta, { model, dtype, dim, inputFormat, tokenizerSha256 })) {
    result.reason = 'model_dtype_dim_or_preprocessing_incompatible';
    return result;
  }
  result.compatible = true;
  const recordBytes = recordBytesFor(dim);
  let carry = Buffer.alloc(0);
  try {
    const stream = createReadStream(dataPath(cacheDir), { highWaterMark: 256 * 1024 });
    for await (const chunk of stream) {
      const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      let offset = 0;
      while (offset + recordBytes <= buf.length) {
        const key = buf.toString('hex', offset, offset + 32);
        result.scannedRecords++;
        if (neededKeys.has(key) && !result.hits.has(key)) {
          const vec = new Float32Array(dim);
          let vectorOffset = offset + 32;
          for (let d = 0; d < dim; d++) {
            vec[d] = buf.readFloatLE(vectorOffset);
            vectorOffset += 4;
          }
          result.hits.set(key, vec);
          result.loadedRecords++;
        }
        offset += recordBytes;
      }
      carry = offset < buf.length ? Buffer.from(buf.subarray(offset)) : Buffer.alloc(0);
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') result.reason = `data_unreadable:${err?.message || err}`;
  }
  return result;
}

function encodeRecord(keyHex, vector, dim) {
  if (!/^[0-9a-f]{64}$/i.test(keyHex)) throw new Error('Invalid embedding cache key');
  if (!vector || vector.length !== dim) throw new Error(`Invalid embedding cache vector length: expected ${dim}`);
  const record = Buffer.allocUnsafe(recordBytesFor(dim));
  Buffer.from(keyHex, 'hex').copy(record, 0, 0, 32);
  let offset = 32;
  for (let d = 0; d < dim; d++) {
    record.writeFloatLE(vector[d], offset);
    offset += 4;
  }
  return record;
}

async function writeMeta(cacheDir, meta) {
  const target = metaPath(cacheDir);
  const tmp = `${target}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  await writeFile(tmp, JSON.stringify(meta, null, 2) + '\n', 'utf8');
  await rename(tmp, target);
}

async function resetDataFile(file, buffer) {
  const handle = await open(file, 'w+');
  try {
    await handle.write(buffer, 0, buffer.length, 0);
    await handle.truncate(buffer.length);
    await handle.sync();
  } finally {
    await handle.close().catch(() => {});
  }
}

/**
 * Append successfully computed vectors durably (fsync per batch).
 * If metadata is corrupt or incompatible, the cache is safely reset and the
 * new batch is written as the first record instead of failing the job.
 */
export async function appendEmbeddingCache({
  cacheDir,
  model,
  dtype,
  dim,
  inputFormat = EMBEDDING_INPUT_FORMAT,
  tokenizerSha256 = null,
  entries,
  maxBytes = EMBEDDING_CACHE_MAX_BYTES,
}) {
  if (!cacheDir || !Array.isArray(entries) || entries.length === 0) {
    return { appended: 0, records: null, bytes: 0, cacheDir: cacheDir || null, reset: false, reason: null };
  }
  await mkdir(cacheDir, { recursive: true });
  const recordBytes = recordBytesFor(dim);
  const encoded = entries.map((entry) => encodeRecord(entry.key, entry.vector, dim));
  const buffer = Buffer.concat(encoded);
  if (buffer.length > maxBytes) throw new Error('embedding_cache_size_limit_exceeded');
  const file = dataPath(cacheDir);
  const state = await readMetaState(cacheDir);
  const compatible = state.valid && isCompatibleMeta(state.meta, { model, dtype, dim, inputFormat, tokenizerSha256 });
  let reset = false;
  let reason = null;
  if (!compatible) {
    reset = true;
    reason = !state.exists ? 'meta_missing_reset' : (!state.valid ? (state.error || 'meta_invalid_reset') : 'incompatible_cache_reset');
    await resetDataFile(file, buffer);
    await writeMeta(cacheDir, {
      schema: EMBEDDING_CACHE_SCHEMA,
      model,
      dtype,
      dim,
      input_format: inputFormat,
      tokenizer_sha256: tokenizerSha256,
      record_bytes: recordBytes,
      records: entries.length,
      bytes: buffer.length,
      updated_at: new Date().toISOString(),
    });
    return { appended: entries.length, records: entries.length, bytes: buffer.length, cacheDir, reset, reason };
  }

  let handle;
  try {
    handle = await open(file, 'r+');
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
    handle = await open(file, 'w+');
  }
  try {
    const st = await handle.stat();
    const alignedBytes = Math.floor(st.size / recordBytes) * recordBytes;
    if (alignedBytes + buffer.length > maxBytes) throw new Error('embedding_cache_size_limit_exceeded');
    if (alignedBytes !== st.size) await handle.truncate(alignedBytes);
    await handle.write(buffer, 0, buffer.length, alignedBytes);
    await handle.sync();
    const records = Math.floor((alignedBytes + buffer.length) / recordBytes);
    await writeMeta(cacheDir, {
      ...state.meta,
      records,
      bytes: alignedBytes + buffer.length,
      updated_at: new Date().toISOString(),
    });
    return { appended: entries.length, records, bytes: alignedBytes + buffer.length, cacheDir, reset, reason };
  } finally {
    await handle.close().catch(() => {});
  }
}

/**
 * Keep only the requested embedding keys after snapshot activation (or clear
 * the cache when keepKeys is empty). Bounds disk usage and removes obsolete
 * chunks; writes data atomically then updates metadata.
 */
export async function compactEmbeddingCache({ cacheDir, model, dtype, dim, inputFormat = EMBEDDING_INPUT_FORMAT, tokenizerSha256 = null, keepKeys = new Set() }) {
  if (!cacheDir) return { compacted: false, kept: 0, removed: 0, reason: 'no_cache_dir' };
  const state = await readMetaState(cacheDir);
  if (!state.valid || !isCompatibleMeta(state.meta, { model, dtype, dim, inputFormat, tokenizerSha256 })) {
    return { compacted: false, kept: 0, removed: 0, reason: !state.exists ? 'meta_missing' : (!state.valid ? (state.error || 'meta_invalid') : 'incompatible') };
  }
  const recordBytes = recordBytesFor(dim);
  const keptRecords = [];
  let scanned = 0;
  let carry = Buffer.alloc(0);
  try {
    const stream = createReadStream(dataPath(cacheDir), { highWaterMark: 256 * 1024 });
    for await (const chunk of stream) {
      const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      let offset = 0;
      while (offset + recordBytes <= buf.length) {
        const key = buf.toString('hex', offset, offset + 32);
        scanned++;
        if (keepKeys.has(key)) keptRecords.push(Buffer.from(buf.subarray(offset, offset + recordBytes)));
        offset += recordBytes;
      }
      carry = offset < buf.length ? Buffer.from(buf.subarray(offset)) : Buffer.alloc(0);
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') return { compacted: false, kept: 0, removed: 0, reason: `data_unreadable:${err?.message || err}` };
  }
  const data = Buffer.concat(keptRecords);
  const file = dataPath(cacheDir);
  const tmpFile = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  const handle = await open(tmpFile, 'w+');
  try {
    if (data.length > 0) await handle.write(data, 0, data.length, 0);
    await handle.sync();
  } finally {
    await handle.close().catch(() => {});
  }
  await rename(tmpFile, file);
  const records = keptRecords.length;
  await writeMeta(cacheDir, {
    ...state.meta,
    records,
    bytes: data.length,
    updated_at: new Date().toISOString(),
  });
  return { compacted: true, kept: records, removed: scanned - records, bytes: data.length };
}

/** Read just cache stats (used by reports/tests). */
export async function embeddingCacheStats({ cacheDir }) {
  if (!cacheDir) return { exists: false };
  const state = await readMetaState(cacheDir);
  let size = 0;
  try {
    size = (await stat(dataPath(cacheDir))).size;
  } catch { /* missing */ }
  return { exists: state.exists, meta: state.meta, metaValid: state.valid, metaError: state.error, bytes: size };
}
