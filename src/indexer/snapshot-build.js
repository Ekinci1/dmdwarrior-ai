/**
 * Reusable incremental snapshot builder (Phase 9).
 * Builds a staged snapshot from the durable record store:
 *  - reuses unchanged chunk vectors from the active/previous snapshot
 *  - embeds only new/changed chunks with the local offline E5 model
 *  - builds the compact lexical index
 *  - stages (does not activate) with excerpts sidecar and checksums
 * The caller validates the staged snapshot and controls atomic promotion.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { E5Embedder, E5_DIMENSIONS, E5_MAX_TOKENS, E5_MODEL_ID, l2Norm } from '../model/embedder.js';
import { RecordStore, sha256Hex } from './records.js';
import { loadSnapshot, resolveActiveSnapshot } from './snapshot.js';
import { prepareIndexInputs } from './build.js';
import { buildLexicalIndex } from '../search/lexical-index.js';
import { stageSnapshot, removeStagedSnapshot } from './snapshot-writer.js';
import { collectGarbage } from './gc.js';
import { CURRENT_CHUNKING_VERSION } from './normalize/chunk.js';

export function defaultSnapshotVersion(now = new Date()) {
  return `live-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`;
}

function deadlineError() {
  const err = new Error('deadline_exceeded');
  err.code = 'deadline_exceeded';
  return err;
}

function checkDeadline(deadlineAt) {
  if (deadlineAt !== null && deadlineAt !== undefined && Date.now() >= deadlineAt) throw deadlineError();
}

async function applyReuseVectors({ reuseDir, reuseFrom, dtype, embedInputs, vectors }) {
  let reuseMap;
  let oldVectors;
  let reuseSource = null;
  const chunkCount = vectors.length / E5_DIMENSIONS;
  if (!reuseDir) return { reusedChunks: 0, toEmbed: Array.from({ length: chunkCount }, (_, i) => i), reuseSource };
  try {
    const old = await loadSnapshot(reuseDir, { includeExcerpts: false });
    if (
      old.manifest.embedding_dim !== E5_DIMENSIONS
      || old.manifest.embedding_dtype !== dtype
      || old.manifest.embedding_model !== E5_MODEL_ID
    ) {
      throw new Error('Reuse source snapshot uses a different embedding model/dtype/dimension');
    }
    const oldTitleById = new Map(old.documents.map((d) => [d.document_id, d.title]));
    reuseMap = new Map();
    old.chunks.forEach((c, i) => {
      reuseMap.set(sha256Hex(`${oldTitleById.get(c.document_id)}\n${c.text}`), i);
    });
    oldVectors = old.vectors;
    reuseSource = reuseFrom || path.basename(reuseDir);
  } catch (err) {
    if (reuseFrom) throw err;
    return { reusedChunks: 0, toEmbed: Array.from({ length: chunkCount }, (_, i) => i), reuseSource: null };
  }
  const toEmbed = [];
  let reusedChunks = 0;
  for (let i = 0; i < chunkCount; i++) {
    const key = sha256Hex(embedInputs[i]);
    const oldIdx = reuseMap.get(key);
    if (oldIdx !== undefined) {
      vectors.set(oldVectors.subarray(oldIdx * E5_DIMENSIONS, (oldIdx + 1) * E5_DIMENSIONS), i * E5_DIMENSIONS);
      reusedChunks++;
    } else {
      toEmbed.push(i);
    }
  }
  return { reusedChunks, toEmbed, reuseSource };
}

async function resolveReuseDir(indexRoot, reuseFrom) {
  if (reuseFrom) {
    if (reuseFrom.includes('/') || reuseFrom.includes('\\') || path.isAbsolute(reuseFrom)) return path.resolve(reuseFrom);
    return path.join(indexRoot, 'snapshots', reuseFrom);
  }
  try {
    return (await resolveActiveSnapshot(indexRoot)).dir;
  } catch {
    return null;
  }
}

/**
 * @param {object} params
 * @param {string} params.recordsDir
 * @param {string} params.indexRoot
 * @param {string} params.modelDir
 * @param {string} params.version
 * @param {string|null} [params.reuseFrom]
 * @param {string} [params.dtype]
 * @param {object|null} [params.embedder] injectable embedder for tests
 * @param {number|null} [params.deadlineAt] epoch ms absolute deadline
 * @param {string|null} [params.inventoryPath]
 * @param {number} [params.batchSize]
 */
export async function buildIncrementalSnapshot({
  recordsDir,
  indexRoot,
  modelDir,
  version,
  reuseFrom = null,
  dtype = 'q8',
  embedder = null,
  deadlineAt = null,
  inventoryPath = null,
  batchSize = 8,
}) {
  const started = Date.now();
  const phaseTimings = {};
  const phaseRssMb = {};
  const rssNow = () => Math.round(process.memoryUsage().rss / 1048576);
  const mark = (name, from) => { phaseTimings[name] = Date.now() - from; phaseRssMb[name] = rssNow(); };
  checkDeadline(deadlineAt);
  const store = new RecordStore(recordsDir);
  let t = Date.now();
  const records = await store.loadAll();
  mark('records_load_ms', t);
  checkDeadline(deadlineAt);
  t = Date.now();
  const { documents, chunks, embedInputs: initialEmbedInputs, counts } = prepareIndexInputs({ records, version, dtype });
  mark('prepare_inputs_ms', t);
  records.length = 0;
  collectGarbage();
  if (documents.length === 0) throw new Error('No published records to index');

  t = Date.now();
  const reuseDir = await resolveReuseDir(indexRoot, reuseFrom);
  const vectors = new Float32Array(chunks.length * E5_DIMENSIONS);
  const { reusedChunks, toEmbed, reuseSource } = await applyReuseVectors({
    reuseDir, reuseFrom, dtype, embedInputs: initialEmbedInputs, vectors,
  });
  mark('reuse_load_map_copy_ms', t);
  const toEmbedInputs = toEmbed.map((i) => initialEmbedInputs[i]);
  // release the full embed input array; only changed chunks need text from here on
  initialEmbedInputs.length = 0;
  collectGarbage();
  checkDeadline(deadlineAt);

  const activeEmbedder = toEmbed.length > 0
    ? (embedder || new E5Embedder({ modelDir, dtype }))
    : null;
  let modelLoadMs = 0;
  if (activeEmbedder) {
    if (typeof activeEmbedder.load === 'function' && !activeEmbedder.isLoaded) modelLoadMs = await activeEmbedder.load();
    checkDeadline(deadlineAt);
  }
  const embedStart = Date.now();
  const blockSize = 1000;
  for (let start = 0; start < toEmbed.length; start += blockSize) {
    checkDeadline(deadlineAt);
    const slice = toEmbed.slice(start, start + blockSize);
    const sliceTexts = toEmbedInputs.slice(start, start + blockSize);
    const vecs = await activeEmbedder.embedPassages(sliceTexts, { batchSize });
    if (vecs.length !== slice.length) throw new Error('Embedding count mismatch');
    for (let j = 0; j < vecs.length; j++) {
      const v = vecs[j];
      if (!v || v.length !== E5_DIMENSIONS) throw new Error('Embedding dimension mismatch');
      if (Math.abs(l2Norm(v) - 1) > 0.01) throw new Error('Non-normalized embedding');
      vectors.set(v, slice[j] * E5_DIMENSIONS);
    }
  }
  const embedMs = Date.now() - embedStart;
  toEmbedInputs.length = 0;
  checkDeadline(deadlineAt);

  const lexStart = Date.now();
  const lexical = buildLexicalIndex({ documents, chunks, onLocaleComplete: collectGarbage });
  const lexicalBuildMs = Date.now() - lexStart;
  phaseTimings.lexical_build_ms = lexicalBuildMs;
  phaseRssMb.after_lexical = rssNow();
  collectGarbage();
  checkDeadline(deadlineAt);

  let inventorySha = null;
  let inventoryGeneratedAt = null;
  if (inventoryPath) {
    try {
      const raw = await readFile(inventoryPath);
      inventorySha = sha256Hex(raw);
      inventoryGeneratedAt = JSON.parse(raw.toString('utf8')).generatedAt ?? null;
    } catch { /* inventory artifact optional */ }
  }
  let modelManifestSha = null;
  try { modelManifestSha = sha256Hex(await readFile(path.join(modelDir, 'model-manifest.json'))); } catch { /* optional */ }

  const manifestBase = {
    embedding_model: E5_MODEL_ID,
    embedding_dtype: dtype,
    embedding_dim: E5_DIMENSIONS,
    embedding_max_tokens: E5_MAX_TOKENS,
    embedding_prefixes: { query: 'query: ', passage: 'passage: ' },
    pooling: 'attention_mask_weighted_mean_then_l2_normalize',
    lexical_index: {
      schema: lexical.meta.schema,
      totalPostings: lexical.meta.totalPostings,
      totalVocab: lexical.meta.totalVocab,
      binBytes: lexical.meta.binBytes,
    },
  };

  const stageStart = Date.now();
  const staged = await stageSnapshot({
    indexRoot,
    version,
    documents,
    chunks,
    vectors,
    lexical,
    manifestBase,
    manifestExtra: {
      build_metrics: {
        model_load_ms: Math.round(modelLoadMs),
        embedding_ms: embedMs,
        lexical_build_ms: lexicalBuildMs,
        stage_verify_ms: 0,
        total_build_ms: 0,
        phase_timings_ms: phaseTimings,
        phase_rss_mb: phaseRssMb,
        ...counts,
        reused_chunks: reusedChunks,
        embedded_chunks: toEmbed.length,
        reuse_source: reuseSource,
      },
      chunking_version: CURRENT_CHUNKING_VERSION,
      source_inventory: { file: inventoryPath || null, sha256: inventorySha, generated_at: inventoryGeneratedAt },
      model_manifest_sha256: modelManifestSha,
    },
  }).catch(async (err) => { throw err; });
  const stageMs = Date.now() - stageStart;
  phaseTimings.stage_write_verify_ms = stageMs;
  phaseRssMb.after_stage = rssNow();
  staged.manifest.build_metrics.stage_verify_ms = stageMs;
  staged.manifest.build_metrics.total_build_ms = Date.now() - started;
  await writeFile(path.join(staged.stagedDir, 'manifest.json'), JSON.stringify(staged.manifest, null, 2) + '\n', 'utf8');

  try {
    checkDeadline(deadlineAt);
  } catch (err) {
    await removeStagedSnapshot(staged.stagedDir);
    throw err;
  }

  return {
    ...staged,
    counts: { ...counts, reusedChunks, embeddedChunks: toEmbed.length },
    documentsCount: documents.length,
    chunksCount: chunks.length,
    metrics: {
      model_load_ms: Math.round(modelLoadMs),
      embedding_ms: embedMs,
      lexical_build_ms: lexicalBuildMs,
      total_build_ms: Date.now() - started,
      phase_timings_ms: phaseTimings,
      phase_rss_mb: phaseRssMb,
    },
    lexical: { totalPostings: lexical.meta.totalPostings, totalVocab: lexical.meta.totalVocab, binBytes: lexical.meta.binBytes },
  };
}
