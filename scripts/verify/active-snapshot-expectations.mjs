/**
 * Resolve expected live /health values from the verified active snapshot
 * manifest instead of hard-coding document/chunk counts in smoke scripts.
 *
 * Resolution order:
 *   1. EXPECTED_SNAPSHOT_MANIFEST=/path/to/snapshot/manifest.json
 *   2. DATA_DIR/index/ACTIVE.json -> snapshot manifest.json (DATA_DIR env or repo local-data)
 *
 * Fails closed if no valid manifest can be loaded; health checks are not
 * loosened or skipped.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

function validCount(value) {
  return Number.isInteger(value) && value > 0;
}

export async function loadActiveSnapshotExpectations({
  rootDir,
  manifestPath = process.env.EXPECTED_SNAPSHOT_MANIFEST || null,
  dataDir = process.env.DATA_DIR || null,
} = {}) {
  let resolvedManifest = manifestPath ? path.resolve(manifestPath) : null;
  if (!resolvedManifest) {
    const baseDataDir = dataDir ? path.resolve(dataDir) : path.resolve(rootDir, 'local-data');
    const activePath = path.join(baseDataDir, 'index', 'ACTIVE.json');
    let active;
    try {
      active = JSON.parse(await readFile(activePath, 'utf8'));
    } catch (err) {
      throw new Error(`Cannot read active snapshot pointer (${activePath}); set EXPECTED_SNAPSHOT_MANIFEST to the verified active snapshot manifest: ${err?.message || err}`, { cause: err });
    }
    if (!active?.active || typeof active.active !== 'string') {
      throw new Error(`Invalid ACTIVE.json at ${activePath}`);
    }
    resolvedManifest = path.resolve(baseDataDir, 'index', active.active, 'manifest.json');
  }
  let manifest;
  try {
    manifest = JSON.parse(await readFile(resolvedManifest, 'utf8'));
  } catch (err) {
    throw new Error(`Cannot read active snapshot manifest (${resolvedManifest}): ${err?.message || err}`, { cause: err });
  }
  if (!manifest?.index_version || !validCount(manifest.doc_count) || !validCount(manifest.chunk_count)) {
    throw new Error(`Invalid active snapshot manifest (${resolvedManifest}): index_version/doc_count/chunk_count required`);
  }
  return {
    index_version: manifest.index_version,
    documents: manifest.doc_count,
    chunks: manifest.chunk_count,
    created_at: manifest.created_at ?? null,
    manifestPath: resolvedManifest,
  };
}
