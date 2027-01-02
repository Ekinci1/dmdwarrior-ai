/**
 * Reusable incremental snapshot builder (Phase 9).
 * Builds a staged snapshot from the durable record store:
 *  - reuses unchanged chunk vectors from the active/previous snapshot
 *  - reuses previously computed embeddings from a durable incremental cache
 *  - embeds only remaining new/changed chunks with the local offline E5 model
 *  - enforces embedding budgets and deadline checks between small micro-batches
 *  - builds the compact lexical index
 *  - stages (does not activate) with excerpts sidecar and checksums
 * The caller validates the staged snapshot and controls atomic promotion.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  E5_DIMENSIONS,
  E5_MAX_TOKENS,
  E5_MODEL_ID,
  INDEXER_EMBEDDING_POLICY,
  createIndexerEmbedder,
  l2Norm,
} from '../model/embedder.js';
import { RecordStore, sha256Hex } from './records.js';
import { loadSnapshot, resolveActiveSnapshot } from './snapshot.js';
import { prepareIndexInputs } from './build.js';
import { buildLexicalIndex } from '../search/lexical-index.js';
import { removeStagedSnapshot, stageSnapshot } from './snapshot-writer.js';
import { collectGarbage } from './gc.js';
import { CURRENT_CHUNKING_VERSION } from './normalize/chunk.js';
import { appendEmbeddingCache, embeddingKey, readEmbeddingCache, EMBEDDING_INPUT_FORMAT } from './embedding-cache.js';

export const DEFAULT_EMBEDDING_BUDGET = Object.freeze({
  maxDocuments: 50,
  maxChunks: 600,
  maxTokens: 75_000,
  maxDurationMs: 120_000,
});

export function defaultSnapshotVersion(now = new Date()) {
  return `live-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`;
}

function deadlineError() {
  const err = new Error('deadline_exceeded');
  err.code = 'deadline_exceeded';
  return err;
}

function budgetError(reason, details) {
  const err = new Error(`embedding_budget_exhausted:${reason}`);
  err.code = 'embedding_budget_exhausted';
  err.details = { reason, ...details };
  return err;
}

function checkDeadline(deadlineAt) {
  if (deadlineAt !== null && deadlineAt !== undefined && Date.now() >= deadlineAt) throw deadlineError();
}

function positiveLimit(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

async function computeTokenizerFingerprint(modelDir) {
  if (!modelDir) return null;
  const root = path.join(path.resolve(modelDir), E5_MODEL_ID);
  const files = ['tokenizer.json', 'tokenizer_config.json', 'sentencepiece.bpe.model', 'special_tokens_map.json'];
  const parts = [];
  for (const file of files) {
    try {
      const buf = await readFile(path.join(root, file));
      parts.push(`${file}:${sha256Hex(buf)}`);
    } catch { /* optional tokenizer file */ }
  }
  return parts.length > 0 ? sha256Hex(parts.join('\n')) : null;
}

function estimateTokensFallback(texts) {
  // Only used for injected test embedders without countTokens; approximates
  // upper-bound tokens for Latin/CJK text conservatively.
  return texts.reduce((sum, text) => sum + Math.ceil(Array.from(String(text)).length / 2), 0);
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
 * @param {string|null} [params.embeddingCacheDir] durable incremental embedding cache directory
 * @param {object} [params.embeddingPolicy] CPU-protection policy (threads/concurrency/micro-batch)
 * @param {object|null} [params.embeddingBudget] maxDocuments/maxChunks/maxTokens/maxDurationMs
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
  embeddingCacheDir = null,
  embeddingPolicy = INDEXER_EMBEDDING_POLICY,
  embeddingBudget = DEFAULT_EMBEDDING_BUDGET,
  onPhase = null,
}) {
  const started = Date.now();
  const phaseNotify = (name, extra = null) => {
    if (typeof onPhase !== 'function') return;
    try { onPhase(name, extra); } catch { /* profiling hook must never fail the build */ }
  };
  phaseNotify('start');
  const phaseTimings = {};
  const phaseRssMb = {};
  const rssNow = () => Math.round(process.memoryUsage().rss / 1048576);
  const mark = (name, from) => { phaseTimings[name] = Date.now() - from; phaseRssMb[name] = rssNow(); };
  const policy = { ...INDEXER_EMBEDDING_POLICY, ...(embeddingPolicy || {}) };
  const budget = embeddingBudget === null ? null : { ...DEFAULT_EMBEDDING_BUDGET, ...(embeddingBudget || {}) };
  checkDeadline(deadlineAt);
  const store = new RecordStore(recordsDir);
  let t = Date.now();
  const records = await store.loadAll();
  mark('records_load_ms', t);
  phaseNotify('records_loaded', { records: records.length, ms: phaseTimings.records_load_ms });
  checkDeadline(deadlineAt);
  t = Date.now();
  const { documents, chunks, embedInputs: initialEmbedInputs, counts } = prepareIndexInputs({ records, version, dtype });
  mark('prepare_inputs_ms', t);
  phaseNotify('inputs_prepared', { documents: documents.length, chunks: chunks.length, ms: phaseTimings.prepare_inputs_ms });
  records.length = 0;
  collectGarbage();
  if (documents.length === 0) throw new Error('No published records to index');

  t = Date.now();
  const reuseDir = await resolveReuseDir(indexRoot, reuseFrom);
  const vectors = new Float32Array(chunks.length * E5_DIMENSIONS);
  const { reusedChunks: activeSnapshotReusedChunks, toEmbed, reuseSource } = await applyReuseVectors({
    reuseDir, reuseFrom, dtype, embedInputs: initialEmbedInputs, vectors,
  });
  mark('reuse_load_map_copy_ms', t);
  phaseNotify('reuse_done', { reused: activeSnapshotReusedChunks, toEmbed: toEmbed.length, ms: phaseTimings.reuse_load_map_copy_ms });
  const toEmbedInputs = toEmbed.map((i) => initialEmbedInputs[i]);
  // release the full embed input array; only changed chunks need text from here on
  initialEmbedInputs.length = 0;
  collectGarbage();
  checkDeadline(deadlineAt);

  // ---- Durable embedding cache lookup (avoids recomputing embeddings after timeout/crash) ----
  let cacheReusedChunks = 0;
  let cacheLookup = null;
  const tokenizerSha256 = await computeTokenizerFingerprint(modelDir);
  const pendingEntries = [];
  if (toEmbed.length > 0) {
    const toEmbedKeys = toEmbedInputs.map((input) => embeddingKey(input));
    let hits = new Map();
    if (embeddingCacheDir) {
      const neededKeys = new Set(toEmbedKeys);
      cacheLookup = await readEmbeddingCache({
        cacheDir: embeddingCacheDir,
        model: E5_MODEL_ID,
        dtype,
        dim: E5_DIMENSIONS,
        inputFormat: EMBEDDING_INPUT_FORMAT,
        tokenizerSha256,
        neededKeys,
      });
      hits = cacheLookup.hits;
    }
    for (let j = 0; j < toEmbed.length; j++) {
      const index = toEmbed[j];
      const key = toEmbedKeys[j];
      const hit = hits.get(key);
      if (hit) {
        vectors.set(hit, index * E5_DIMENSIONS);
        cacheReusedChunks++;
      } else {
        pendingEntries.push({
          index,
          key,
          input: toEmbedInputs[j],
          document_id: chunks[index].document_id,
        });
      }
    }
  }
  toEmbedInputs.length = 0;
  collectGarbage();
  phaseNotify('cache_lookup_done', { cacheReusedChunks, pending: pendingEntries.length, lookup: cacheLookup ? { compatible: cacheLookup.compatible, reason: cacheLookup.reason, scanned: cacheLookup.scannedRecords } : null });
  checkDeadline(deadlineAt);

  // ---- Embedding with budget + micro-batch deadline checks + durable cache append ----
  let embeddedChunks = 0;
  let embeddedTokens = 0;
  let embeddedDocuments = 0;
  let modelLoadMs = 0;
  let embedMs = 0;
  let embeddingBudgetExhausted = null;
  let embedderRuntimePolicy = null;
  if (pendingEntries.length > 0) {
    const activeEmbedder = embedder || createIndexerEmbedder({
      modelDir,
      dtype,
      batchSize: positiveLimit(policy.batchSize, batchSize),
    });
    embedderRuntimePolicy = typeof activeEmbedder.runtimePolicy === 'function' ? activeEmbedder.runtimePolicy() : null;
    if (activeEmbedder && typeof activeEmbedder.load === 'function' && !activeEmbedder.isLoaded) {
      phaseNotify('model_load_start');
      modelLoadMs = await activeEmbedder.load();
      phaseNotify('model_loaded', { model_load_ms: Math.round(modelLoadMs), runtime: embedderRuntimePolicy });
      checkDeadline(deadlineAt);
    }
    const embedStart = Date.now();
    const policyBatchSize = Math.max(1, Math.trunc(Number(policy.batchSize ?? batchSize) || 8));
    const maxDocuments = positiveLimit(budget?.maxDocuments, Number.MAX_SAFE_INTEGER);
    const maxChunks = positiveLimit(budget?.maxChunks, Number.MAX_SAFE_INTEGER);
    const maxTokens = positiveLimit(budget?.maxTokens, Number.MAX_SAFE_INTEGER);
    const maxDurationMs = positiveLimit(budget?.maxDurationMs, null);
    const budgetDeadlineAt = maxDurationMs !== null ? embedStart + maxDurationMs : null;
    const processedDocs = new Set();
    let pos = 0;
    const progressDetails = (reason) => ({
      reason,
      total_chunks_to_embed: pendingEntries.length,
      embedded_chunks_this_run: embeddedChunks,
      remaining_chunks_this_run: pendingEntries.length - pos,
      embedded_tokens_this_run: embeddedTokens,
      embedded_documents_this_run: embeddedDocuments,
      model_load_ms: Math.round(modelLoadMs),
      embedding_ms: Date.now() - embedStart,
      cache_reused_chunks: cacheReusedChunks,
      budget: budget ? { ...budget } : null,
    });
    try {
      while (pos < pendingEntries.length) {
        checkDeadline(deadlineAt);
        const now = Date.now();
        if (budgetDeadlineAt !== null && now >= budgetDeadlineAt) {
          throw budgetError('max_duration_ms', progressDetails('max_duration_ms'));
        }
        // Build one small micro-batch, respecting document budget.
        const batchEntries = [];
        const batchNewDocs = new Set();
        let idx = pos;
        while (idx < pendingEntries.length && batchEntries.length < policyBatchSize) {
          const entry = pendingEntries[idx];
          const isNewDoc = !processedDocs.has(entry.document_id) && !batchNewDocs.has(entry.document_id);
          if (isNewDoc && processedDocs.size + batchNewDocs.size >= maxDocuments) break;
          batchEntries.push(entry);
          if (isNewDoc) batchNewDocs.add(entry.document_id);
          idx++;
        }
        if (batchEntries.length === 0) throw budgetError('max_documents', progressDetails('max_documents'));
        if (embeddedChunks + batchEntries.length > maxChunks) {
          throw budgetError('max_chunks', progressDetails('max_chunks'));
        }
        const inputs = batchEntries.map((entry) => entry.input);
        const tokenCount = typeof activeEmbedder.countTokens === 'function'
          ? await activeEmbedder.countTokens(inputs)
          : estimateTokensFallback(inputs);
        if (embeddedTokens + tokenCount > maxTokens) {
          throw budgetError('max_tokens', progressDetails('max_tokens'));
        }
        checkDeadline(deadlineAt);
        if (budgetDeadlineAt !== null && Date.now() >= budgetDeadlineAt) {
          throw budgetError('max_duration_ms', progressDetails('max_duration_ms'));
        }
        const vecs = await activeEmbedder.embedPassages(inputs, {
          batchSize: batchEntries.length,
          deadlineAt,
        });
        if (!Array.isArray(vecs) || vecs.length !== batchEntries.length) {
          throw new Error('Embedding count mismatch');
        }
        for (let j = 0; j < vecs.length; j++) {
          const v = vecs[j];
          if (!v || v.length !== E5_DIMENSIONS) throw new Error('Embedding dimension mismatch');
          if (Math.abs(l2Norm(v) - 1) > 0.01) throw new Error('Non-normalized embedding');
          vectors.set(v, batchEntries[j].index * E5_DIMENSIONS);
        }
        if (embeddingCacheDir) {
          await appendEmbeddingCache({
            cacheDir: embeddingCacheDir,
            model: E5_MODEL_ID,
            dtype,
            dim: E5_DIMENSIONS,
            inputFormat: EMBEDDING_INPUT_FORMAT,
            tokenizerSha256,
            entries: batchEntries.map((entry, j) => ({ key: entry.key, vector: vecs[j] })),
          });
        }
        for (const entry of batchEntries) processedDocs.add(entry.document_id);
        embeddedChunks += batchEntries.length;
        embeddedTokens += tokenCount;
        embeddedDocuments = processedDocs.size;
        pos = idx;
        checkDeadline(deadlineAt);
      }
    } catch (err) {
      if (err?.code === 'embedding_budget_exhausted') {
        embeddingBudgetExhausted = err.details || progressDetails(err.message);
        embeddingBudgetExhausted.embedded_chunks_total = embeddedChunks;
        embeddingBudgetExhausted.embedded_tokens_total = embeddedTokens;
        embeddingBudgetExhausted.embedded_documents_total = embeddedDocuments;
        throw err;
      }
      throw err;
    } finally {
      embedMs = Date.now() - embedStart;
    }
    if (embeddingBudgetExhausted) {
      // unreachable: budget errors throw above and are reported by caller
    }
  }
  if (pendingEntries.length > 0 && embeddedChunks !== pendingEntries.length) {
    // Defensive: all pending chunks must be embedded before staging a snapshot.
    throw budgetError('incomplete_embedding', {
      total_chunks_to_embed: pendingEntries.length,
      embedded_chunks_this_run: embeddedChunks,
      remaining_chunks_this_run: pendingEntries.length - embeddedChunks,
    });
  }
  toEmbedInputs.length = 0;
  collectGarbage();
  phaseNotify('embedding_done', { embeddedChunks, embeddedTokens, cacheReusedChunks, embed_ms: embedMs });
  checkDeadline(deadlineAt);

  phaseNotify('lexical_start');
  const lexStart = Date.now();
  const lexical = buildLexicalIndex({ documents, chunks, onLocaleComplete: collectGarbage });
  const lexicalBuildMs = Date.now() - lexStart;
  phaseNotify('lexical_done', { ms: lexicalBuildMs });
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
      schema: 1,
      totalPostings: lexical.meta.totalPostings,
      totalVocab: lexical.meta.totalVocab,
      binBytes: lexical.meta.binBytes,
    },
  };
  const reusedChunks = activeSnapshotReusedChunks + cacheReusedChunks;

  phaseNotify('stage_start');
  const stageStart = Date.now();
  let staged;
  let stageMs;
  try {
    staged = await stageSnapshot({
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
          active_snapshot_reused_chunks: activeSnapshotReusedChunks,
          embedding_cache_reused_chunks: cacheReusedChunks,
          embedded_chunks: embeddedChunks,
          reuse_source: reuseSource,
          embedding_policy: {
            intraOpNumThreads: policy.intraOpNumThreads,
            interOpNumThreads: policy.interOpNumThreads,
            executionMode: policy.executionMode,
            embeddingConcurrency: policy.embeddingConcurrency,
            batchSize: policy.batchSize,
          },
          embedding_budget: budget ? { ...budget } : null,
        },
        chunking_version: CURRENT_CHUNKING_VERSION,
        source_inventory: { file: inventoryPath || null, sha256: inventorySha, generated_at: inventoryGeneratedAt },
        model_manifest_sha256: modelManifestSha,
      },
    });
    stageMs = Date.now() - stageStart;
    phaseTimings.stage_write_verify_ms = stageMs;
    phaseRssMb.after_stage = rssNow();
    staged.manifest.build_metrics.stage_verify_ms = stageMs;
    staged.manifest.build_metrics.total_build_ms = Date.now() - started;
    checkDeadline(deadlineAt);
    await writeFile(path.join(staged.stagedDir, 'manifest.json'), JSON.stringify(staged.manifest, null, 2) + '\n', 'utf8');
    checkDeadline(deadlineAt);
    phaseNotify('stage_done', { ms: stageMs });
  } catch (err) {
    if (staged?.stagedDir) await removeStagedSnapshot(staged.stagedDir).catch(() => {});
    throw err;
  }

  return {
    ...staged,
    counts: {
      ...counts,
      reusedChunks,
      activeSnapshotReusedChunks,
      embeddingCacheReusedChunks: cacheReusedChunks,
      embeddedChunks,
    },
    documentsCount: documents.length,
    chunksCount: chunks.length,
    metrics: {
      model_load_ms: Math.round(modelLoadMs),
      embedding_ms: embedMs,
      lexical_build_ms: lexicalBuildMs,
      stage_verify_ms: stageMs,
      total_build_ms: Date.now() - started,
      phase_timings_ms: phaseTimings,
      phase_rss_mb: phaseRssMb,
      embedding_policy: {
        intraOpNumThreads: policy.intraOpNumThreads,
        interOpNumThreads: policy.interOpNumThreads,
        executionMode: policy.executionMode,
        embeddingConcurrency: policy.embeddingConcurrency,
        batchSize: policy.batchSize,
      },
      embedding_budget: budget ? { ...budget } : null,
      embedded_tokens: embeddedTokens,
      embedded_documents: embeddedDocuments,
      embedding_cache: {
        dir: embeddingCacheDir || null,
        input_format: EMBEDDING_INPUT_FORMAT,
        tokenizer_sha256: tokenizerSha256,
        lookup_compatible: cacheLookup ? cacheLookup.compatible : null,
        lookup_reason: cacheLookup ? cacheLookup.reason : null,
        scanned_records: cacheLookup ? cacheLookup.scannedRecords : 0,
        cache_reused_chunks: cacheReusedChunks,
      },
      embedder_runtime_policy: embedderRuntimePolicy,
    },
    lexical: { totalPostings: lexical.meta.totalPostings, totalVocab: lexical.meta.totalVocab, binBytes: lexical.meta.binBytes },
    embedding_budget_exhausted: embeddingBudgetExhausted,
  };
}
