#!/usr/bin/env node
/**
 * Snapshot rollback utility (local/server CLI, Phase 9).
 *   node scripts/index/rollback.mjs --list
 *   node scripts/index/rollback.mjs --to <snapshot-name> [--dry-run]
 *
 * Verifies checksums/structure and coordinates with sync/hot-reload via the
 * index ops lock; activation updates ACTIVE.json (running runtime updates LAST_GOOD after verified load).
 * Uses DATA_DIR / --data-dir.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { activateSnapshot, listSnapshots } from '../../src/indexer/snapshot-writer.js';
import { resolveActiveSnapshot } from '../../src/indexer/snapshot.js';
import { acquireLock } from '../../src/indexer/lock.js';
import { resolveDataDir, resolveIndexPaths } from '../../src/config/paths.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

async function main() {
  const dataDir = resolveDataDir({ env: process.env, rootDir: ROOT, override: arg('data-dir', null) });
  const indexPaths = resolveIndexPaths(dataDir);
  const indexRoot = indexPaths.indexRoot;
  let current = null;
  try { current = (await resolveActiveSnapshot(indexRoot)).active; } catch { /* none */ }
  const snapshots = await listSnapshots(indexRoot);
  if (flag('list') || !arg('to')) {
    console.log(JSON.stringify({ indexRoot, current: current?.active ?? null, snapshots }, null, 2));
    return;
  }
  const to = arg('to');
  if (to === current?.active || to === current?.index_version) {
    console.log(JSON.stringify({ status: 'already_active', active: current?.active }));
    return;
  }
  const match = snapshots.find((s) => s.name === to || s.index_version === to);
  if (!match) throw new Error(`Snapshot not found: ${to}. Use --list.`);
  if (flag('dry-run')) {
    console.log(JSON.stringify({ status: 'dry_run', would_activate: match.name, current: current?.active ?? null }, null, 2));
    return;
  }
  const lock = await acquireLock(indexPaths.opsLockPath, { staleAfterMs: 30 * 60_000 });
  if (!lock.acquired) {
    console.error('[rollback] index operations lock is held; retry later.');
    process.exitCode = 2;
    return;
  }
  try {
    const res = await activateSnapshot(indexRoot, match.name);
    console.log(JSON.stringify({ status: 'rolled_back', active: res.active, previous: current?.active ?? null, doc_count: res.manifest.doc_count, chunk_count: res.manifest.chunk_count }, null, 2));
  } finally {
    await lock.release();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
