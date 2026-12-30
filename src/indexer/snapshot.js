/**
 * Snapshot persistence helpers: versioned, checksum-verified index snapshot.
 *
 * Core files: documents.json, chunks.json, vectors.f32
 * Optional:   lexical.json + lexical.bin (precomputed compact BM25 index, Phase 3+)
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

export const SNAPSHOT_FILES = ['documents.json', 'chunks.json', 'vectors.f32'];
const SAFE_FILE_NAME = /^[a-zA-Z0-9._-]+$/;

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
export async function loadSnapshot(snapshotDir) {
  const manifestPath = path.join(snapshotDir, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (manifest.snapshot_schema !== 1) throw new Error(`Unsupported snapshot schema: ${manifest.snapshot_schema}`);
  const dim = manifest.embedding_dim;
  if (!Number.isInteger(dim) || dim <= 0) throw new Error('Invalid embedding_dim in manifest');
  for (const required of SNAPSHOT_FILES) {
    if (!manifest.files?.[required]) throw new Error(`Manifest has no checksum for ${required}`);
  }

  const files = {};
  const raw = {};
  for (const name of Object.keys(manifest.files)) {
    const buf = await readAndVerifyFile(snapshotDir, name, manifest.files[name]);
    raw[name] = buf;
    files[name] = { sha256: manifest.files[name].sha256, bytes: buf.length };
  }

  const documents = JSON.parse(raw['documents.json'].toString('utf8'));
  const chunks = JSON.parse(raw['chunks.json'].toString('utf8'));
  const vectorBuf = raw['vectors.f32'];
  if (vectorBuf.length !== chunks.length * dim * 4) {
    throw new Error(`vectors.f32 size ${vectorBuf.length} does not match ${chunks.length} chunks x ${dim} dims x 4 bytes`);
  }
  const vectors = alignedFloat32(vectorBuf);
  if (documents.length !== manifest.doc_count) throw new Error('Document count mismatch');
  if (chunks.length !== manifest.chunk_count) throw new Error('Chunk count mismatch');

  let lexical = null;
  if (manifest.files['lexical.json'] && manifest.files['lexical.bin']) {
    lexical = {
      meta: JSON.parse(raw['lexical.json'].toString('utf8')),
      buffer: new Uint8Array(raw['lexical.bin'].buffer, raw['lexical.bin'].byteOffset, raw['lexical.bin'].byteLength),
    };
  }
  return { manifest, documents, chunks, vectors, lexical, files };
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
  const files = {};
  for (const name of Object.keys(manifest.files)) {
    const buf = await readAndVerifyFile(snapshotDir, name, manifest.files[name]);
    files[name] = { sha256: manifest.files[name].sha256, bytes: buf.length };
    if (name === 'documents.json') documents = JSON.parse(buf.toString('utf8'));
    else if (name === 'vectors.f32') vectorBuf = buf;
    else if (name === 'lexical.json') lexicalMeta = JSON.parse(buf.toString('utf8'));
    else if (name === 'lexical.bin') lexicalBuf = buf;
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
  return { manifest, documents, vectors, lexical, files };
}

/** Resolve the active snapshot directory from local-data/index/ACTIVE.json. */
export async function resolveActiveSnapshot(indexRoot) {
  const active = JSON.parse(await readFile(path.join(indexRoot, 'ACTIVE.json'), 'utf8'));
  if (!active?.active || typeof active.active !== 'string') throw new Error('Invalid ACTIVE.json');
  const dir = path.resolve(indexRoot, active.active);
  const rel = path.relative(path.resolve(indexRoot), dir);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('ACTIVE.json points outside index root');
  return { dir, active };
}
