#!/usr/bin/env node
/**
 * Builds a versioned full-site index snapshot from DATA_DIR/content/records.
 * Phase 9: uses the shared path resolver, incremental vector reuse, staged
 * build + candidate validation + atomic activation + excerpts sidecar.
 *
 * Usage: node scripts/index/build-index.mjs --version phase9-full-v1 --reuse-from phase4-full-v1 --write-docs
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDataDir, resolveModelDir, resolveContentPaths, resolveIndexPaths } from '../../src/config/paths.js';
import { buildIncrementalSnapshot } from '../../src/indexer/snapshot-build.js';
import { validateSnapshotCandidate } from '../../src/indexer/snapshot-validation.js';
import { promoteStagedSnapshot, removeStagedSnapshot, activateSnapshot } from '../../src/indexer/snapshot-writer.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../../src/model/embedder.js';
import { resolveActiveSnapshot } from '../../src/indexer/snapshot.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

async function main() {
  const dataDir = resolveDataDir({ env: process.env, rootDir: ROOT, override: arg('data-dir', null) });
  const modelDir = resolveModelDir({ env: process.env, rootDir: ROOT, override: arg('model-dir', null) });
  const content = resolveContentPaths(dataDir);
  const index = resolveIndexPaths(dataDir);
  const version = arg('version', 'phase3-full-v1');
  const dtype = arg('dtype', 'q8');
  const reuseFrom = arg('reuse-from', null);
  let previousDir = null;
  try { previousDir = (await resolveActiveSnapshot(index.indexRoot)).dir; } catch { /* no active */ }

  const build = await buildIncrementalSnapshot({
    recordsDir: content.recordsDir,
    indexRoot: index.indexRoot,
    modelDir,
    version,
    reuseFrom,
    dtype,
    inventoryPath: content.inventoryPath,
  });
  try {
    const validation = await validateSnapshotCandidate({
      snapshotDir: build.stagedDir,
      previousSnapshotDir: previousDir,
      allowLargeRemoval: flag('allow-large-removal'),
      requireExcerpts: true,
      expectedEmbedding: { model: E5_MODEL_ID, dtype, dim: E5_DIMENSIONS },
    });
    if (!validation.ok) throw new Error(`Snapshot validation failed: ${validation.failed.join(', ')}`);
    const promoted = await promoteStagedSnapshot({ indexRoot: index.indexRoot, version, stagedDir: build.stagedDir });
    await activateSnapshot(index.indexRoot, version);
    const summary = {
      generatedAt: new Date().toISOString(),
      snapshotDir: version,
      docCount: build.documentsCount,
      chunkCount: build.chunksCount,
      counts: build.counts,
      documentsByLocale: build.manifest.documents_by_locale,
      documentsByType: build.manifest.documents_by_type,
      files: build.files,
      lexical: build.lexical,
      metrics: build.manifest.build_metrics,
    };
    if (flag('write-docs')) {
      const outDir = path.join(ROOT, 'docs', 'phases', 'artifacts');
      await mkdir(outDir, { recursive: true });
      await writeFile(path.join(outDir, `${version}-index-build.json`), JSON.stringify(summary, null, 2) + '\n');
    }
    console.log(JSON.stringify({ ...summary, previousBackup: promoted.previousBackup }, null, 2));
  } catch (err) {
    await removeStagedSnapshot(build.stagedDir);
    throw err;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
