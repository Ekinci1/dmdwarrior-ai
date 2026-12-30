/**
 * Atomic, checksum-verified snapshot writer shared by sample and full index builds.
 *  - stages all files in snapshots/<version>.tmp-<pid>
 *  - validates the staged snapshot with loadSnapshot before activation
 *  - keeps the previous snapshot directory for rollback
 *  - swaps ACTIVE.json only after full validation
 */
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SNAPSHOT_FILES, loadSnapshot, sha256Hex } from './snapshot.js';

/**
 * @param {object} params
 * @param {string} params.indexRoot
 * @param {string} params.version
 * @param {object[]} params.documents
 * @param {object[]} params.chunks
 * @param {Float32Array} params.vectors
 * @param {object} params.manifestBase embedding_model, embedding_dtype, embedding_dim, embedding_max_tokens, embedding_prefixes, pooling, ...
 * @param {object} [params.manifestExtra]
 * @param {{meta:object, bin:Buffer}|null} [params.lexical] optional precomputed compact BM25 index
 */
export async function writeSnapshot({ indexRoot, version, documents, chunks, vectors, manifestBase, manifestExtra = {}, lexical = null }) {
  if (!/^[a-zA-Z0-9._-]+$/.test(version)) throw new Error(`Invalid snapshot version: ${version}`);
  const dim = manifestBase.embedding_dim;
  if (vectors.length !== chunks.length * dim) throw new Error(`Vector length ${vectors.length} != chunks ${chunks.length} x dim ${dim}`);
  if (documents.length !== new Set(documents.map((d) => d.document_id)).size) throw new Error('Duplicate document_id in snapshot input');
  if (chunks.length !== new Set(chunks.map((c) => c.chunk_id)).size) throw new Error('Duplicate chunk_id in snapshot input');

  const snapshotsDir = path.join(indexRoot, 'snapshots');
  const stagedDir = path.join(snapshotsDir, `${version}.tmp-${process.pid}`);
  await rm(stagedDir, { recursive: true, force: true });
  await mkdir(stagedDir, { recursive: true });

  const documentsBuf = Buffer.from(JSON.stringify(documents) + '\n', 'utf8');
  const chunksBuf = Buffer.from(JSON.stringify(chunks) + '\n', 'utf8');
  const vectorsBuf = Buffer.from(vectors.buffer, vectors.byteOffset, vectors.byteLength);
  const bufs = { 'documents.json': documentsBuf, 'chunks.json': chunksBuf, 'vectors.f32': vectorsBuf };
  const files = {};
  for (const name of SNAPSHOT_FILES) {
    await writeFile(path.join(stagedDir, name), bufs[name]);
    files[name] = { sha256: sha256Hex(bufs[name]), bytes: bufs[name].length };
  }
  if (lexical && lexical.meta && lexical.bin) {
    const lexJsonBuf = Buffer.from(JSON.stringify(lexical.meta) + '\n', 'utf8');
    const lexBinBuf = Buffer.isBuffer(lexical.bin) ? lexical.bin : Buffer.from(lexical.bin);
    await writeFile(path.join(stagedDir, 'lexical.json'), lexJsonBuf);
    await writeFile(path.join(stagedDir, 'lexical.bin'), lexBinBuf);
    files['lexical.json'] = { sha256: sha256Hex(lexJsonBuf), bytes: lexJsonBuf.length };
    files['lexical.bin'] = { sha256: sha256Hex(lexBinBuf), bytes: lexBinBuf.length };
  }

  const manifest = {
    snapshot_schema: 1,
    index_version: version,
    created_at: new Date().toISOString(),
    ...manifestBase,
    doc_count: documents.length,
    chunk_count: chunks.length,
    documents_by_locale: documents.reduce((acc, d) => { acc[d.locale] = (acc[d.locale] || 0) + 1; return acc; }, {}),
    documents_by_type: documents.reduce((acc, d) => { acc[d.source_type] = (acc[d.source_type] || 0) + 1; return acc; }, {}),
    ...manifestExtra,
    files,
  };
  await writeFile(path.join(stagedDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  // Validate before activation: checksum mismatch / size mismatch aborts the swap.
  try {
    await loadSnapshot(stagedDir);
  } catch (err) {
    await rm(stagedDir, { recursive: true, force: true });
    throw new Error(`Staged snapshot failed validation; ACTIVE not changed: ${err.message}`, { cause: err });
  }

  const finalDir = path.join(snapshotsDir, version);
  let previousBackup = null;
  try {
    await stat(finalDir);
    previousBackup = `${finalDir}.prev-${Date.now()}`;
    await rename(finalDir, previousBackup);
  } catch { /* no previous snapshot with this version */ }

  await rename(stagedDir, finalDir);
  await activateSnapshot(indexRoot, version);

  return { snapshotDir: finalDir, previousBackup, manifest, files };
}

/**
 * Point ACTIVE.json at an existing snapshot after verifying its checksums/structure.
 * Used by both snapshot builds and explicit rollback.
 */
export async function activateSnapshot(indexRoot, version) {
  if (!/^[a-zA-Z0-9._-]+$/.test(version)) throw new Error(`Invalid snapshot version: ${version}`);
  const dir = path.join(indexRoot, 'snapshots', version);
  const manifest = await loadSnapshot(dir); // throws on checksum/size corruption
  const activeTmp = path.join(indexRoot, `ACTIVE.json.tmp-${process.pid}`);
  await writeFile(activeTmp, JSON.stringify({
    active: `snapshots/${version}`,
    index_version: version,
    updated_at: new Date().toISOString(),
  }, null, 2) + '\n', 'utf8');
  await rename(activeTmp, path.join(indexRoot, 'ACTIVE.json'));
  return { active: `snapshots/${version}`, index_version: version, manifest: manifest.manifest };
}

/** List snapshot directories available for rollback (newest first, backups included). */
export async function listSnapshots(indexRoot) {
  const snapshotsDir = path.join(indexRoot, 'snapshots');
  const names = (await readdir(snapshotsDir).catch(() => [])).filter((n) => !n.includes('.tmp-')).sort();
  const out = [];
  for (const name of names) {
    try {
      const st = await stat(path.join(snapshotsDir, name, 'manifest.json'));
      const manifest = JSON.parse(await readFile(path.join(snapshotsDir, name, 'manifest.json'), 'utf8'));
      out.push({ name, index_version: manifest.index_version, created_at: manifest.created_at, doc_count: manifest.doc_count, chunk_count: manifest.chunk_count, mtime: st.mtimeMs, is_backup: name.includes('.prev-') });
    } catch { /* ignore non-snapshot dirs */ }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}
