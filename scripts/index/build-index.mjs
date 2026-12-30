#!/usr/bin/env node
/**
 * Builds a versioned full-site index snapshot from local-data/content/records.
 * - Only records with status "published" are included (unavailable excluded).
 * - Embeddings use the local offline E5 model; unchanged chunks can reuse vectors
 *   from a previous snapshot (`--reuse-from <version-or-path>`).
 * - Builds the compact per-locale BM25 lexical index (lexical.json + lexical.bin).
 * - Stages and validates the snapshot before atomically swapping ACTIVE.json.
 *
 * Usage: node scripts/index/build-index.mjs --version phase3-full-v1 --reuse-from phase2-full-v1 --write-docs
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { E5Embedder, E5_DIMENSIONS, E5_MAX_TOKENS, E5_MODEL_ID, l2Norm } from '../../src/model/embedder.js';
import { RecordStore, sha256Hex } from '../../src/indexer/records.js';
import { loadSnapshot } from '../../src/indexer/snapshot.js';
import { prepareIndexInputs } from '../../src/indexer/build.js';
import { buildLexicalIndex } from '../../src/search/lexical-index.js';
import { writeSnapshot } from '../../src/indexer/snapshot-writer.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

async function main() {
  const version = arg('version', 'phase3-full-v1');
  const recordsDir = path.resolve(ROOT, arg('records-dir', 'local-data/content/records'));
  const indexRoot = path.resolve(ROOT, arg('index-root', 'local-data/index'));
  const modelDir = path.resolve(ROOT, process.env.MODEL_DIR || 'model-cache');
  const dtype = arg('dtype', 'q8');
  const inventoryPath = path.resolve(ROOT, arg('inventory', 'local-data/inventory/inventory.json'));
  const reuseFrom = arg('reuse-from', null);

  const store = new RecordStore(recordsDir);
  const records = await store.loadAll();
  const { documents, chunks, embedInputs, counts } = prepareIndexInputs({ records, version, dtype });
  if (documents.length === 0) throw new Error('No published records to index');

  const started = performance.now();
  const embedder = new E5Embedder({ modelDir, dtype });
  const modelLoadMs = await embedder.load();
  const vectors = new Float32Array(chunks.length * E5_DIMENSIONS);

  // ---- Optional vector reuse from a previous snapshot ----
  let reuseMap = null;
  let oldVectors = null;
  let reuseSource = null;
  if (reuseFrom) {
    const reuseDir = path.isAbsolute(reuseFrom) || reuseFrom.includes('/') || reuseFrom.includes('\\')
      ? path.resolve(ROOT, reuseFrom)
      : path.join(indexRoot, 'snapshots', reuseFrom);
    const old = await loadSnapshot(reuseDir);
    if (old.manifest.embedding_dim !== E5_DIMENSIONS || old.manifest.embedding_dtype !== dtype || old.manifest.embedding_model !== E5_MODEL_ID) {
      throw new Error('Reuse source snapshot uses a different embedding model/dtype/dimension');
    }
    const oldTitleById = new Map(old.documents.map((d) => [d.document_id, d.title]));
    reuseMap = new Map();
    old.chunks.forEach((c, i) => {
      reuseMap.set(sha256Hex(`${oldTitleById.get(c.document_id)}\n${c.text}`), i);
    });
    oldVectors = old.vectors;
    reuseSource = reuseFrom;
    console.log(`Reuse source ${reuseFrom}: ${old.chunks.length} indexed chunk vectors`);
  }

  const toEmbed = [];
  let reusedChunks = 0;
  for (let i = 0; i < chunks.length; i++) {
    const key = sha256Hex(embedInputs[i]);
    const oldIdx = reuseMap ? reuseMap.get(key) : undefined;
    if (oldIdx !== undefined) {
      vectors.set(oldVectors.subarray(oldIdx * E5_DIMENSIONS, (oldIdx + 1) * E5_DIMENSIONS), i * E5_DIMENSIONS);
      reusedChunks++;
    } else {
      toEmbed.push(i);
    }
  }
  console.log(`Embedding plan: ${chunks.length} chunks total, ${reusedChunks} reused, ${toEmbed.length} to embed...`);
  const embedStart = performance.now();
  const blockSize = 1000;
  for (let start = 0; start < toEmbed.length; start += blockSize) {
    const slice = toEmbed.slice(start, start + blockSize);
    const vecs = await embedder.embedPassages(slice.map((i) => embedInputs[i]), { batchSize: 8 });
    if (vecs.length !== slice.length) throw new Error('Embedding count mismatch');
    for (let j = 0; j < vecs.length; j++) {
      const v = vecs[j];
      if (v.length !== E5_DIMENSIONS) throw new Error('Embedding dimension mismatch');
      if (Math.abs(l2Norm(v) - 1) > 0.01) throw new Error('Non-normalized embedding');
      vectors.set(v, slice[j] * E5_DIMENSIONS);
    }
    const done = start + slice.length;
    if (done % 5000 === 0 || done === toEmbed.length) {
      console.log(`  embedded ${done}/${toEmbed.length} chunks (${Math.round((performance.now() - embedStart) / 1000)}s)`);
    }
  }
  const embedMs = performance.now() - embedStart;

  // ---- Compact lexical index ----
  const lexStart = performance.now();
  const lexical = buildLexicalIndex({ documents, chunks });
  const lexicalBuildMs = performance.now() - lexStart;
  console.log(`Lexical index built: ${lexical.meta.totalPostings} postings, ${lexical.meta.totalVocab} terms, ${(lexical.meta.binBytes / 1048576).toFixed(1)} MiB binary`);

  let inventorySha = null;
  let inventoryGeneratedAt = null;
  try {
    const raw = await readFile(inventoryPath);
    inventorySha = sha256Hex(raw);
    inventoryGeneratedAt = JSON.parse(raw.toString('utf8')).generatedAt ?? null;
  } catch { /* inventory artifact optional */ }

  let modelManifestSha = null;
  try { modelManifestSha = sha256Hex(await readFile(path.join(modelDir, 'model-manifest.json'))); } catch { /* optional */ }

  const result = await writeSnapshot({
    indexRoot,
    version,
    documents,
    chunks,
    vectors,
    lexical,
    manifestBase: {
      embedding_model: E5_MODEL_ID,
      embedding_dtype: dtype,
      embedding_dim: E5_DIMENSIONS,
      embedding_max_tokens: E5_MAX_TOKENS,
      embedding_prefixes: { query: 'query: ', passage: 'passage: ' },
      pooling: 'attention_mask_weighted_mean_then_l2_normalize',
      lexical_index: { schema: lexical.meta.schema, totalPostings: lexical.meta.totalPostings, totalVocab: lexical.meta.totalVocab, binBytes: lexical.meta.binBytes },
    },
    manifestExtra: {
      build_metrics: {
        model_load_ms: Math.round(modelLoadMs),
        embedding_ms: Math.round(embedMs),
        lexical_build_ms: Math.round(lexicalBuildMs),
        total_build_ms: Math.round(performance.now() - started),
        ...counts,
        reused_chunks: reusedChunks,
        embedded_chunks: toEmbed.length,
        reuse_source: reuseSource,
      },
      source_inventory: { file: 'local-data/inventory/inventory.json', sha256: inventorySha, generated_at: inventoryGeneratedAt },
      model_manifest_sha256: modelManifestSha,
    },
  });

  const summary = {
    generatedAt: new Date().toISOString(),
    snapshotDir: version,
    docCount: documents.length,
    chunkCount: chunks.length,
    counts: { ...counts, reusedChunks, embeddedChunks: toEmbed.length },
    documentsByLocale: result.manifest.documents_by_locale,
    documentsByType: result.manifest.documents_by_type,
    files: result.files,
    lexical: { totalPostings: lexical.meta.totalPostings, totalVocab: lexical.meta.totalVocab, binBytes: lexical.meta.binBytes },
    metrics: result.manifest.build_metrics,
  };
  if (flag('write-docs')) {
    const outDir = path.join(ROOT, 'docs', 'phases', 'artifacts');
    await mkdir(outDir, { recursive: true });
    await writeFile(path.join(outDir, `${version}-index-build.json`), JSON.stringify(summary, null, 2) + '\n');
  }
  console.log(JSON.stringify({ ...summary, previousBackup: result.previousBackup }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
