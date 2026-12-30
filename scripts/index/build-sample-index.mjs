#!/usr/bin/env node
/**
 * Builds the Phase 1 sample snapshot from local-data/sample-corpus.jsonl:
 *   - chunks passages with E5 local model (offline; quantized ONNX)
 *   - writes documents.json, chunks.json, vectors.f32, manifest.json (checksums)
 *   - stages in a temp dir and swaps into snapshots/<version>; previous versions kept
 *   - updates local-data/index/ACTIVE.json only after a complete valid build
 */
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { E5Embedder, E5_MODEL_ID, E5_DIMENSIONS, E5_MAX_TOKENS, l2Norm } from '../../src/model/embedder.js';
import { detectDrugGroups, extractDocExonNumbers } from '../../src/search/identifiers.js';
import { SNAPSHOT_FILES, sha256Hex } from '../../src/indexer/snapshot.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function argValue(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

async function main() {
  const corpusPath = path.resolve(ROOT, argValue('corpus', 'local-data/sample-corpus.jsonl'));
  const indexRoot = path.resolve(ROOT, argValue('index-root', 'local-data/index'));
  const version = argValue('version', 'phase1-sample-v1');
  const modelDir = path.resolve(ROOT, process.env.MODEL_DIR || 'model-cache');
  const dtype = argValue('dtype', 'q8');

  let docs;
  try {
    docs = (await readFile(corpusPath, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
  } catch (err) {
    if (err?.code === 'ENOENT') {
      throw new Error(
        `Sample corpus not found: ${path.relative(ROOT, corpusPath)}. ` +
        'This is a Phase 1 development/demo tool, NOT a deployment build command and NOT needed for the production API. ' +
        'For deployment use "npm run build" (then "npm run start" with DATA_DIR/MODEL_DIR runtime data). ' +
        'To regenerate this sample locally, first run "npm run fetch:sample".',
        { cause: err },
      );
    }
    throw err;
  }
  if (docs.length === 0) throw new Error('Empty corpus');
  if (!(await stat(path.join(modelDir, 'Xenova', 'multilingual-e5-small', 'onnx', 'model_quantized.onnx')).catch(() => null))) {
    throw new Error('Local E5 model is missing under model-cache/. Run "node scripts/model/download-model.mjs" first (dev-time only).');
  }
  const startedAt = performance.now();
  const embedder = new E5Embedder({ modelDir, dtype });
  const modelLoadMs = await embedder.load();
  const embedStart = performance.now();

  // Flatten chunks deterministically (document order, then position).
  const chunks = [];
  const embedInputs = [];
  const documents = [];
  for (const doc of docs) {
    const chunkTexts = doc.chunks.map((c) => c.text);
    const exonNumbers = extractDocExonNumbers(doc);
    const aliasGroups = detectDrugGroups([doc.source_id, doc.title, doc.description, ...chunkTexts].join(' '));
    const { chunks: docChunks, extraction: _extraction, ...meta } = doc;
    documents.push({ ...meta, exon_numbers: exonNumbers, alias_groups: aliasGroups, chunk_count: docChunks.length });
    for (const c of docChunks) {
      const offset = chunks.length * E5_DIMENSIONS;
      chunks.push({
        chunk_id: c.chunk_id,
        document_id: c.document_id,
        position: c.position,
        text: c.text,
        text_hash: c.text_hash,
        vector_offset: offset,
        embedding_model: `${E5_MODEL_ID}@${dtype}`,
      });
      embedInputs.push(`${doc.title}\n${c.text}`);
    }
  }

  const passageVectors = await embedder.embedPassages(embedInputs, { batchSize: 8 });
  const embedMs = performance.now() - embedStart;
  if (passageVectors.length !== chunks.length) throw new Error('Embedding count mismatch');
  const vectors = new Float32Array(chunks.length * E5_DIMENSIONS);
  let normBad = 0;
  passageVectors.forEach((vec, i) => {
    if (vec.length !== E5_DIMENSIONS) throw new Error('Embedding dimension mismatch');
    if (Math.abs(l2Norm(vec) - 1) > 0.01) normBad++;
    vectors.set(vec, i * E5_DIMENSIONS);
  });
  if (normBad > 0) throw new Error(`${normBad} vectors are not L2-normalized`);

  const stagedDir = path.join(indexRoot, 'snapshots', `${version}.tmp-${process.pid}`);
  await rm(stagedDir, { recursive: true, force: true });
  await mkdir(stagedDir, { recursive: true });

  const documentsBuf = Buffer.from(JSON.stringify(documents) + '\n', 'utf8');
  const chunksBuf = Buffer.from(JSON.stringify(chunks) + '\n', 'utf8');
  const vectorsBuf = Buffer.from(vectors.buffer, vectors.byteOffset, vectors.byteLength);
  const bufs = { 'documents.json': documentsBuf, 'chunks.json': chunksBuf, 'vectors.f32': vectorsBuf };
  const fileMeta = {};
  for (const name of SNAPSHOT_FILES) {
    await writeFile(path.join(stagedDir, name), bufs[name]);
    fileMeta[name] = { sha256: sha256Hex(bufs[name]), bytes: bufs[name].length };
  }

  let sourceManifestSha = null;
  try {
    sourceManifestSha = sha256Hex(await readFile(path.join(modelDir, 'model-manifest.json')));
  } catch { /* optional */ }

  const manifest = {
    snapshot_schema: 1,
    index_version: version,
    created_at: new Date().toISOString(),
    embedding_model: E5_MODEL_ID,
    embedding_dtype: dtype,
    embedding_dim: E5_DIMENSIONS,
    embedding_max_tokens: E5_MAX_TOKENS,
    embedding_prefixes: { query: 'query: ', passage: 'passage: ' },
    pooling: 'attention_mask_weighted_mean_then_l2_normalize',
    doc_count: documents.length,
    chunk_count: chunks.length,
    documents_by_locale: documents.reduce((acc, d) => { acc[d.locale] = (acc[d.locale] || 0) + 1; return acc; }, {}),
    documents_by_type: documents.reduce((acc, d) => { acc[d.source_type] = (acc[d.source_type] || 0) + 1; return acc; }, {}),
    source_corpus: { file: path.basename(corpusPath), sha256: sha256Hex(await readFile(corpusPath)), docs: docs.length },
    model_manifest_sha256: sourceManifestSha,
    build_metrics: {
      model_load_ms: Math.round(modelLoadMs),
      embedding_ms: Math.round(embedMs),
      total_build_ms: Math.round(performance.now() - startedAt),
      chunks_per_second: Math.round((chunks.length / embedMs) * 1000),
    },
    files: fileMeta,
  };
  await writeFile(path.join(stagedDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  // Swap staged snapshot into place, preserving any previous snapshot directory.
  const finalDir = path.join(indexRoot, 'snapshots', version);
  let previousBackup = null;
  try {
    await stat(finalDir);
    previousBackup = `${finalDir}.prev-${Date.now()}`;
    await rename(finalDir, previousBackup);
  } catch { /* no previous */ }
  await rename(stagedDir, finalDir);

  // Atomically (temp + rename) point ACTIVE.json at the validated snapshot.
  const activeTmp = path.join(indexRoot, `ACTIVE.json.tmp-${process.pid}`);
  await writeFile(activeTmp, JSON.stringify({ active: `snapshots/${version}`, index_version: version, updated_at: new Date().toISOString() }, null, 2) + '\n');
  await rename(activeTmp, path.join(indexRoot, 'ACTIVE.json'));

  const snapshotBytes = Object.values(fileMeta).reduce((n, f) => n + f.bytes, 0);
  console.log(JSON.stringify({
    snapshotDir: finalDir,
    previousBackup,
    docCount: documents.length,
    chunkCount: chunks.length,
    vectorBytes: fileMeta['vectors.f32'].bytes,
    snapshotBytes,
    manifest: { index_version: version, embedding_model: manifest.embedding_model, dtype, dim: E5_DIMENSIONS },
    metrics: manifest.build_metrics,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
