/**
 * Snapshot persistence helpers: versioned, checksum-verified index snapshot.
 *
 * Core files: documents.json, chunks.json, vectors.f32
 * Optional:   lexical.json + lexical.bin (precomputed compact BM25 index, Phase 3+)
 */
import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

export const SNAPSHOT_FILES = ['documents.json', 'chunks.json', 'vectors.f32'];
export const EXCERPT_FILES = ['excerpts.json', 'excerpts.bin'];
const SAFE_FILE_NAME = /^[a-zA-Z0-9._-]+$/;

function parseExcerptOffsets(raw) {
  const meta = JSON.parse(raw.toString('utf8'));
  if (!meta || meta.schema !== 1 || !Array.isArray(meta.offsets)) throw new Error('Invalid excerpts.json');
  for (const item of meta.offsets) {
    if (!Array.isArray(item) || item.length !== 2) throw new Error('Invalid excerpt offset entry');
    const [offset, length] = item;
    if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0) {
      throw new Error('Invalid excerpt offset values');
    }
  }
  return meta;
}

function alignedFloat32(buffer) {
  if (buffer.byteOffset % 4 === 0) {
    return new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4);
  }
  const copy = new Uint8Array(buffer.byteLength);
  copy.set(buffer);
  return new Float32Array(copy.buffer, 0, copy.byteLength / 4);
}

async function readAndVerifyFile(snapshotDir, name, expected) {
  if (!SAFE_FILE_NAME.test(name)) throw new Error(`Unsafe snapshot file name in manifest: ${name}`);
  if (!expected || typeof expected.sha256 !== 'string' || !Number.isInteger(expected.bytes)) {
    throw new Error(`Invalid manifest entry for ${name}`);
  }
  const buf = await readFile(path.join(snapshotDir, name));
  if (buf.length !== expected.bytes) throw new Error(`Byte-size mismatch for ${name}`);
  if (sha256Hex(buf) !== expected.sha256) throw new Error(`Checksum mismatch for ${name}`);
  return buf;
}

/**
 * Full snapshot load (verification, tests, index tooling): verifies every file listed
 * in the manifest and parses documents + chunks (+ optional lexical index).
 * @param {string} snapshotDir
 */
export async function loadSnapshot(snapshotDir, { includeExcerpts = true } = {}) {
  const manifestPath = path.join(snapshotDir, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (manifest.snapshot_schema !== 1) throw new Error(`Unsupported snapshot schema: ${manifest.snapshot_schema}`);
  const dim = manifest.embedding_dim;
  if (!Number.isInteger(dim) || dim <= 0) throw new Error('Invalid embedding_dim in manifest');
  for (const required of SNAPSHOT_FILES) {
    if (!manifest.files?.[required]) throw new Error(`Manifest has no checksum for ${required}`);
  }

  const files = {};
  let documents = null;
  let chunks = null;
  let vectorBuf = null;
  let lexicalMeta = null;
  let lexicalBuf = null;
  let excerptsMeta = null;
  let excerptsBuf = null;
  // Stream each file through checksum verification into its final typed form
  // instead of retaining every raw buffer at once (keeps full-scale peak RSS down).
  for (const name of Object.keys(manifest.files)) {
    const buf = await readAndVerifyFile(snapshotDir, name, manifest.files[name]);
    files[name] = { sha256: manifest.files[name].sha256, bytes: buf.length };
    if (name === 'documents.json') documents = JSON.parse(buf.toString('utf8'));
    else if (name === 'chunks.json') chunks = JSON.parse(buf.toString('utf8'));
    else if (name === 'vectors.f32') vectorBuf = buf;
    else if (name === 'lexical.json') lexicalMeta = JSON.parse(buf.toString('utf8'));
    else if (name === 'lexical.bin') lexicalBuf = buf;
    else if (name === 'excerpts.json') { if (includeExcerpts) excerptsMeta = parseExcerptOffsets(buf); }
    else if (name === 'excerpts.bin') { if (includeExcerpts) excerptsBuf = buf; }
  }
  if (!Array.isArray(documents)) throw new Error('Snapshot is missing documents.json');
  if (!Array.isArray(chunks)) throw new Error('Snapshot is missing chunks.json');
  if (!vectorBuf) throw new Error('Snapshot is missing vectors.f32');
  if (vectorBuf.length !== chunks.length * dim * 4) {
    throw new Error(`vectors.f32 size ${vectorBuf.length} does not match ${chunks.length} chunks x ${dim} dims x 4 bytes`);
  }
  const vectors = alignedFloat32(vectorBuf);
  if (documents.length !== manifest.doc_count) throw new Error('Document count mismatch');
  if (chunks.length !== manifest.chunk_count) throw new Error('Chunk count mismatch');

  let lexical = null;
  if (lexicalMeta && lexicalBuf) {
    lexical = {
      meta: lexicalMeta,
      buffer: new Uint8Array(lexicalBuf.buffer, lexicalBuf.byteOffset, lexicalBuf.byteLength),
    };
  }
  let excerpts = null;
  if (includeExcerpts && (manifest.files['excerpts.json'] || manifest.files['excerpts.bin'])) {
    if (!manifest.files['excerpts.json'] || !manifest.files['excerpts.bin'] || !excerptsBuf) throw new Error('Incomplete excerpts sidecar in manifest');
    if (!excerptsMeta) throw new Error('Invalid excerpts.json');
    if (excerptsMeta.offsets.length !== chunks.length) throw new Error('Excerpt offsets count mismatch');
    for (const [offset, length] of excerptsMeta.offsets) {
      if (offset + length > excerptsBuf.length) throw new Error('Excerpt offset exceeds excerpts.bin');
    }
    excerpts = { offsets: excerptsMeta.offsets, buffer: excerptsBuf };
  }
  return { manifest, documents, chunks, vectors, lexical, excerpts, files };
}

/**
 * Runtime snapshot load for the API server: verifies checksums of every file in the
 * manifest, but only keeps in memory what search needs (documents, vectors, compact
 * lexical index). chunks.json is verified then discarded instead of being parsed.
 */
export async function loadRuntimeSnapshot(snapshotDir) {
  const manifestPath = path.join(snapshotDir, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (manifest.snapshot_schema !== 1) throw new Error(`Unsupported snapshot schema: ${manifest.snapshot_schema}`);
  const dim = manifest.embedding_dim;
  if (!Number.isInteger(dim) || dim <= 0) throw new Error('Invalid embedding_dim in manifest');
  for (const required of SNAPSHOT_FILES) {
    if (!manifest.files?.[required]) throw new Error(`Manifest has no checksum for ${required}`);
  }

  let documents = null;
  let vectorBuf = null;
  let lexicalMeta = null;
  let lexicalBuf = null;
  let excerptsMeta = null;
  let excerptsBinBytes = null;
  const files = {};
  for (const name of Object.keys(manifest.files)) {
    const buf = await readAndVerifyFile(snapshotDir, name, manifest.files[name]);
    files[name] = { sha256: manifest.files[name].sha256, bytes: buf.length };
    if (name === 'documents.json') documents = JSON.parse(buf.toString('utf8'));
    else if (name === 'vectors.f32') vectorBuf = buf;
    else if (name === 'lexical.json') lexicalMeta = JSON.parse(buf.toString('utf8'));
    else if (name === 'lexical.bin') lexicalBuf = buf;
    else if (name === 'excerpts.json') excerptsMeta = parseExcerptOffsets(buf);
    else if (name === 'excerpts.bin') excerptsBinBytes = buf.length;
    // chunks.json is checksum-verified above and intentionally not parsed/kept at runtime.
  }
  if (!documents || !vectorBuf) throw new Error('Snapshot is missing documents.json or vectors.f32');
  if (documents.length !== manifest.doc_count) throw new Error('Document count mismatch');
  if (!Number.isInteger(manifest.chunk_count)) throw new Error('Invalid chunk_count in manifest');
  if (vectorBuf.length !== manifest.chunk_count * dim * 4) {
    throw new Error(`vectors.f32 size ${vectorBuf.length} does not match ${manifest.chunk_count} chunks x ${dim} dims x 4 bytes`);
  }
  const vectors = alignedFloat32(vectorBuf);
  let lexical = null;
  if (lexicalMeta && lexicalBuf) {
    lexical = {
      meta: lexicalMeta,
      buffer: new Uint8Array(lexicalBuf.buffer, lexicalBuf.byteOffset, lexicalBuf.byteLength),
    };
  }
  let excerpts = null;
  if (manifest.files['excerpts.json'] || manifest.files['excerpts.bin']) {
    if (!excerptsMeta || excerptsBinBytes === null) throw new Error('Incomplete excerpts sidecar in snapshot');
    if (excerptsMeta.offsets.length !== manifest.chunk_count) throw new Error('Excerpt offsets count mismatch');
    for (const [offset, length] of excerptsMeta.offsets) {
      if (offset + length > excerptsBinBytes) throw new Error('Excerpt offset exceeds excerpts.bin');
    }
    excerpts = {
      offsets: excerptsMeta.offsets,
      binPath: path.join(snapshotDir, 'excerpts.bin'),
    };
  }
  return { manifest, documents, vectors, lexical, excerpts, files };
}

/** Resolve an ACTIVE-style relative snapshot path safely under indexRoot. */
export function resolveSnapshotDir(indexRoot, active) {
  if (!active || typeof active !== 'string') throw new Error('Invalid snapshot path');
  const root = path.resolve(indexRoot);
  const dir = path.resolve(root, active);
  const rel = path.relative(root, dir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('ACTIVE.json points outside index root');
  return dir;
}

/** Resolve the active snapshot directory from local-data/index/ACTIVE.json. */
export async function resolveActiveSnapshot(indexRoot) {
  const active = JSON.parse(await readFile(path.join(indexRoot, 'ACTIVE.json'), 'utf8'));
  if (!active?.active || typeof active.active !== 'string') throw new Error('Invalid ACTIVE.json');
  const dir = resolveSnapshotDir(indexRoot, active.active);
  return { dir, active };
}

export function lastGoodPath(indexRoot) {
  return path.join(indexRoot, 'LAST_GOOD.json');
}

/** Atomically persist the last verified/loaded snapshot pointer. */
export async function writeLastGood(indexRoot, { active, index_version, verified_at = new Date().toISOString() } = {}) {
  if (!active || !index_version) throw new Error('writeLastGood requires active and index_version');
  resolveSnapshotDir(indexRoot, active);
  const target = lastGoodPath(indexRoot);
  const tmp = `${target}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  await writeFile(tmp, JSON.stringify({ schema: 1, active, index_version, verified_at }, null, 2) + '\n', 'utf8');
  await rename(tmp, target);
  return { active, index_version, verified_at };
}

export async function readLastGood(indexRoot) {
  try {
    const raw = JSON.parse(await readFile(lastGoodPath(indexRoot), 'utf8'));
    if (!raw || raw.schema !== 1 || typeof raw.active !== 'string' || typeof raw.index_version !== 'string') return null;
    resolveSnapshotDir(indexRoot, raw.active);
    return raw;
  } catch {
    return null;
  }
}

async function writeActiveJson(indexRoot, active, indexVersion) {
  const tmp = path.join(indexRoot, `ACTIVE.json.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
  await writeFile(tmp, JSON.stringify({
    active,
    index_version: indexVersion,
    updated_at: new Date().toISOString(),
  }, null, 2) + '\n', 'utf8');
  await rename(tmp, path.join(indexRoot, 'ACTIVE.json'));
}

/**
 * Load the active runtime snapshot. If ACTIVE.json is missing/corrupt or its
 * snapshot fails verification, fall back to LAST_GOOD.json, repair ACTIVE.json
 * atomically and report the recovery. Throws only if neither is loadable.
 */
export async function loadRuntimeSnapshotWithFallback(indexRoot, { onRecovery = null } = {}) {
  let primaryError;
  try {
    const { dir, active } = await resolveActiveSnapshot(indexRoot);
    const snapshot = await loadRuntimeSnapshot(dir);
    return { dir, active, snapshot, recoveredFromLastGood: false };
  } catch (err) {
    primaryError = err;
  }
  const lastGood = await readLastGood(indexRoot);
  if (lastGood) {
    try {
      const dir = resolveSnapshotDir(indexRoot, lastGood.active);
      const snapshot = await loadRuntimeSnapshot(dir);
      await writeActiveJson(indexRoot, lastGood.active, lastGood.index_version);
      if (onRecovery) onRecovery({ lastGood, primaryError });
      return {
        dir,
        active: { active: lastGood.active, index_version: lastGood.index_version },
        snapshot,
        recoveredFromLastGood: true,
      };
    } catch {
      // Fall through to the original error; never mask both failures.
    }
  }
  throw primaryError || new Error('No active snapshot available');
}
