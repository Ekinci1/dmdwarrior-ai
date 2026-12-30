#!/usr/bin/env node
/**
 * Builds a versioned full-site index snapshot from local-data/content/records.
 * Only records with status "published" are included; unavailable records are skipped.
 * Embeddings use the local offline E5 model; the snapshot is validated before ACTIVE.json is swapped.
 *
 * Usage: node scripts/index/build-index.mjs --version phase2-full-v1
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { E5Embedder, E5_MODEL_ID, E5_DIMENSIONS, E5_MAX_TOKENS, l2Norm } from '../../src/model/embedder.js';
import { RecordStore, sha256Hex } from '../../src/indexer/records.js';
import { prepareIndexInputs } from '../../src/indexer/build.js';
import { writeSnapshot } from '../../src/indexer/snapshot-writer.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

async function main() {
  const version = arg('version', 'phase2-full-v1');
  const recordsDir = path.resolve(ROOT, arg('records-dir', 'local-data/content/records'));
  const indexRoot = path.resolve(ROOT, arg('index-root', 'local-data/index'));
  const modelDir = path.resolve(ROOT, process.env.MODEL_DIR || 'model-cache');
  const dtype = arg('dtype', 'q8');
  const inventoryPath = path.resolve(ROOT, arg('inventory', 'local-data/inventory/inventory.json'));

  const store = new RecordStore(recordsDir);
  const records = await store.loadAll();
  const { documents, chunks, embedInputs, counts } = prepareIndexInputs({ records, version, dtype });
  if (documents.length === 0) throw new Error('No published records to index');

  const started = performance.now();
  const embedder = new E5Embedder({ modelDir, dtype });
  const modelLoadMs = await embedder.load();
  const embedStart = performance.now();

  console.log(`Embedding ${embedInputs.length} chunks from ${documents.length} documents...`);
  const vectors = new Float32Array(chunks.length * E5_DIMENSIONS);
  const block = 1000; // bound temporary memory and report progress
  for (let start = 0; start < embedInputs.length; start += block) {
    const slice = embedInputs.slice(start, start + block);
    const vecs = await embedder.embedPassages(slice, { batchSize: 8 });
    if (vecs.length !== slice.length) throw new Error('Embedding count mismatch');
    for (let i = 0; i < vecs.length; i++) {
      const v = vecs[i];
      if (v.length !== E5_DIMENSIONS) throw new Error('Embedding dimension mismatch');
      if (Math.abs(l2Norm(v) - 1) > 0.01) throw new Error('Non-normalized embedding');
      vectors.set(v, (start + i) * E5_DIMENSIONS);
    }
    if ((start + slice.length) % 5000 === 0 || start + slice.length === embedInputs.length) {
      console.log(`  embedded ${start + slice.length}/${embedInputs.length} chunks (${Math.round((performance.now() - embedStart) / 1000)}s)`);
    }
  }
  const embedMs = performance.now() - embedStart;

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
    manifestBase: {
      embedding_model: E5_MODEL_ID,
      embedding_dtype: dtype,
      embedding_dim: E5_DIMENSIONS,
      embedding_max_tokens: E5_MAX_TOKENS,
      embedding_prefixes: { query: 'query: ', passage: 'passage: ' },
      pooling: 'attention_mask_weighted_mean_then_l2_normalize',
    },
    manifestExtra: {
      build_metrics: {
        model_load_ms: Math.round(modelLoadMs),
        embedding_ms: Math.round(embedMs),
        total_build_ms: Math.round(performance.now() - started),
        ...counts,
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
    counts,
    documentsByLocale: result.manifest.documents_by_locale,
    documentsByType: result.manifest.documents_by_type,
    files: result.files,
    metrics: result.manifest.build_metrics,
  };
  if (flag('write-docs')) {
    const outDir = path.join(ROOT, 'docs', 'phases', 'artifacts');
    await mkdir(outDir, { recursive: true });
    await writeFile(path.join(outDir, 'phase2-index-build.json'), JSON.stringify(summary, null, 2) + '\n');
  }
  console.log(JSON.stringify({ ...summary, previousBackup: result.previousBackup }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
