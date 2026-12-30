/**
 * Snapshot persistence helpers: versioned, checksum-verified index snapshot.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

export const SNAPSHOT_FILES = ['documents.json', 'chunks.json', 'vectors.f32'];

/**
 * Load and validate an index snapshot directory.
 * @param {string} snapshotDir
 * @returns {Promise<{manifest:object, documents:object[], chunks:object[], vectors:Float32Array, files:Record<string,{sha256:string,bytes:number}>}>}
 */
export async function loadSnapshot(snapshotDir) {
  const manifestPath = path.join(snapshotDir, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (manifest.snapshot_schema !== 1) throw new Error(`Unsupported snapshot schema: ${manifest.snapshot_schema}`);
  const dim = manifest.embedding_dim;
  if (!Number.isInteger(dim) || dim <= 0) throw new Error('Invalid embedding_dim in manifest');

  const files = {};
  const raw = {};
  for (const name of SNAPSHOT_FILES) {
    const buf = await readFile(path.join(snapshotDir, name));
    const sha256 = sha256Hex(buf);
    const expected = manifest.files?.[name];
    if (!expected) throw new Error(`Manifest has no checksum for ${name}`);
    if (expected.sha256 !== sha256) throw new Error(`Checksum mismatch for ${name}`);
    if (expected.bytes !== buf.length) throw new Error(`Byte-size mismatch for ${name}`);
    files[name] = { sha256, bytes: buf.length };
    raw[name] = buf;
  }

  const documents = JSON.parse(raw['documents.json'].toString('utf8'));
  const chunks = JSON.parse(raw['chunks.json'].toString('utf8'));
  const vectorBuf = raw['vectors.f32'];
  if (vectorBuf.length !== chunks.length * dim * 4) {
    throw new Error(`vectors.f32 size ${vectorBuf.length} does not match ${chunks.length} chunks x ${dim} dims x 4 bytes`);
  }
  const vectors = new Float32Array(vectorBuf.buffer, vectorBuf.byteOffset, chunks.length * dim).slice();
  if (documents.length !== manifest.doc_count) throw new Error('Document count mismatch');
  if (chunks.length !== manifest.chunk_count) throw new Error('Chunk count mismatch');
  return { manifest, documents, chunks, vectors, files };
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
