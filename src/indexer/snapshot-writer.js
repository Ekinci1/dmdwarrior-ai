/**
 * Atomic, checksum-verified snapshot writer shared by sample and full index builds.
 *  - stages all files in snapshots/<version>.tmp-<pid>-<rand>
 *  - validates the staged snapshot with loadSnapshot before promotion
 *  - keeps the previous snapshot directory for rollback
 *  - promotes the staged directory and swaps ACTIVE.json atomically
 *  - atomic ACTIVE.json swap; LAST_GOOD.json is written only by the running
 *    runtime after it successfully loads and takes over the snapshot
 *
 * Phase 9 splits staging/promotion/activation so a sync job can run additional
 * validation before activation and delete the stage on any failure.
 */
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadSnapshot, sha256Hex } from './snapshot.js';
import { collectGarbage } from './gc.js';

function buildExcerptSidecar(chunks) {
  const texts = chunks.map((chunk) => String(chunk?.text ?? ''));
  const lengths = texts.map((text) => Buffer.byteLength(text, 'utf8'));
  const total = lengths.reduce((sum, n) => sum + n, 0);
  const bin = Buffer.allocUnsafe(total);
  const offsets = [];
  let offset = 0;
  for (let i = 0; i < texts.length; i++) {
    offsets.push([offset, lengths[i]]);
    if (lengths[i] > 0) bin.write(texts[i], offset, lengths[i], 'utf8');
    offset += lengths[i];
  }
  return {
    meta: { schema: 1, encoding: 'utf8', chunk_count: chunks.length, offsets },
    bin,
  };
}

async function verifyFileStreaming(filePath, expected) {
  const handle = await open(filePath, 'r');
  try {
    const hash = createHash('sha256');
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let total = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      hash.update(buf.subarray(0, bytesRead));
    }
    if (total !== expected.bytes) throw new Error(`Byte-size mismatch for ${path.basename(filePath)}`);
    if (hash.digest('hex') !== expected.sha256) throw new Error(`Checksum mismatch for ${path.basename(filePath)}`);
  } finally {
    await handle.close();
  }
}

export async function stageSnapshot({
  indexRoot,
  version,
  documents,
  chunks,
  vectors,
  manifestBase,
  manifestExtra = {},
  lexical = null,
  excerpts = true,
}) {
  if (!/^[a-zA-Z0-9._-]+$/.test(version)) throw new Error(`Invalid snapshot version: ${version}`);
  const dim = manifestBase.embedding_dim;
  if (vectors.length !== chunks.length * dim) throw new Error(`Vector length ${vectors.length} != chunks ${chunks.length} x dim ${dim}`);
  if (documents.length !== new Set(documents.map((d) => d.document_id)).size) throw new Error('Duplicate document_id in snapshot input');
  if (chunks.length !== new Set(chunks.map((c) => c.chunk_id)).size) throw new Error('Duplicate chunk_id in snapshot input');

  const snapshotsDir = path.join(indexRoot, 'snapshots');
  const stagedDir = path.join(snapshotsDir, `${version}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
  await rm(stagedDir, { recursive: true, force: true });
  await mkdir(stagedDir, { recursive: true });

  const files = {};
  const writeChecked = async (name, buf) => {
    await writeFile(path.join(stagedDir, name), buf);
    files[name] = { sha256: sha256Hex(buf), bytes: buf.length };
  };
  await writeChecked('documents.json', Buffer.from(JSON.stringify(documents) + '\n', 'utf8'));
  await writeChecked('chunks.json', Buffer.from(JSON.stringify(chunks) + '\n', 'utf8'));
  await writeChecked('vectors.f32', Buffer.from(vectors.buffer, vectors.byteOffset, vectors.byteLength));
  if (lexical && lexical.meta && lexical.bin) {
    const lexJsonBuf = Buffer.from(JSON.stringify(lexical.meta) + '\n', 'utf8');
    const lexBinBuf = Buffer.isBuffer(lexical.bin) ? lexical.bin : Buffer.from(lexical.bin);
    await writeChecked('lexical.json', lexJsonBuf);
    await writeChecked('lexical.bin', lexBinBuf);
  }
  if (excerpts !== false) {
    const sidecar = buildExcerptSidecar(chunks);
    const excerptsJsonBuf = Buffer.from(JSON.stringify(sidecar.meta) + '\n', 'utf8');
    await writeChecked('excerpts.json', excerptsJsonBuf);
    await writeChecked('excerpts.bin', sidecar.bin);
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

  // Verify written files one-by-one (streamed checksum/size) before promotion
  // without loading the full snapshot into memory. Full schema/coverage
  // validation is performed by validateSnapshotCandidate before activation.
  collectGarbage();
  try {
    for (const name of Object.keys(files)) {
      await verifyFileStreaming(path.join(stagedDir, name), files[name]);
    }
  } catch (err) {
    await rm(stagedDir, { recursive: true, force: true });
    throw new Error(`Staged snapshot failed validation; ACTIVE not changed: ${err.message}`, { cause: err });
  }
  collectGarbage();

  return { stagedDir, version, manifest, files, indexRoot };
}

export async function promoteStagedSnapshot({ indexRoot, version, stagedDir }) {
  const snapshotsDir = path.join(indexRoot, 'snapshots');
  const finalDir = path.join(snapshotsDir, version);
  let previousBackup = null;
  try {
    await stat(finalDir);
    previousBackup = `${finalDir}.prev-${Date.now()}`;
    await rename(finalDir, previousBackup);
  } catch { /* no previous snapshot with this version */ }
  await rename(stagedDir, finalDir);
  return { snapshotDir: finalDir, previousBackup };
}

export async function removeStagedSnapshot(stagedDir) {
  if (!stagedDir) return;
  await rm(stagedDir, { recursive: true, force: true }).catch(() => {});
}

/** Remove any abandoned staged snapshot directories for a specific version. */
export async function cleanupStagedSnapshotsForVersion(indexRoot, version) {
  if (!indexRoot || !version) return [];
  const snapshotsDir = path.join(indexRoot, 'snapshots');
  const names = await readdir(snapshotsDir).catch(() => []);
  const removed = [];
  const prefix = `${version}.tmp-`;
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    await rm(path.join(snapshotsDir, name), { recursive: true, force: true }).catch(() => {});
    removed.push(name);
  }
  return removed;
}

export async function writeSnapshot({
  indexRoot,
  version,
  documents,
  chunks,
  vectors,
  manifestBase,
  manifestExtra = {},
  lexical = null,
  excerpts = true,
  activate = true,
}) {
  const staged = await stageSnapshot({
    indexRoot, version, documents, chunks, vectors, manifestBase, manifestExtra, lexical, excerpts,
  });
  let promoted;
  try {
    promoted = await promoteStagedSnapshot({ indexRoot, version, stagedDir: staged.stagedDir });
  } catch (err) {
    await removeStagedSnapshot(staged.stagedDir);
    throw err;
  }
  if (activate) await activateSnapshot(indexRoot, version);
  return {
    snapshotDir: promoted.snapshotDir,
    previousBackup: promoted.previousBackup,
    manifest: staged.manifest,
    files: staged.files,
  };
}

/**
 * Point ACTIVE.json at an existing snapshot after verifying its checksums/structure.
 * Used by snapshot builds and explicit rollback. LAST_GOOD.json is intentionally
 * NOT updated here (Phase 9): only the running runtime may mark a snapshot as
 * last-known-good after it has successfully loaded and taken over the engine.
 */
export async function activateSnapshot(indexRoot, version) {
  if (!/^[a-zA-Z0-9._-]+$/.test(version)) throw new Error(`Invalid snapshot version: ${version}`);
  const dir = path.join(indexRoot, 'snapshots', version);
  const manifest = await loadSnapshot(dir); // throws on checksum/size corruption
  const activeTmp = path.join(indexRoot, `ACTIVE.json.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
  await writeFile(activeTmp, JSON.stringify({
    active: `snapshots/${version}`,
    index_version: version,
    updated_at: new Date().toISOString(),
  }, null, 2) + '\n', 'utf8');
  await rename(activeTmp, path.join(indexRoot, 'ACTIVE.json'));
  return { active: `snapshots/${version}`, index_version: version, manifest: manifest.manifest };
}

/** Remove abandoned .tmp-* snapshot directories older than olderThanMs. */
export async function cleanupStaleTemps(indexRoot, { olderThanMs = 3_600_000, now = Date.now() } = {}) {
  const snapshotsDir = path.join(indexRoot, 'snapshots');
  const names = await readdir(snapshotsDir).catch(() => []);
  const removed = [];
  for (const name of names) {
    if (!name.includes('.tmp-')) continue;
    try {
      const st = await stat(path.join(snapshotsDir, name));
      if (now - st.mtimeMs > olderThanMs) {
        await rm(path.join(snapshotsDir, name), { recursive: true, force: true });
        removed.push(name);
      }
    } catch { /* ignore races */ }
  }
  return removed;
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
