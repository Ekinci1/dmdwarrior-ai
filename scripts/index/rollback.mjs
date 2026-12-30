#!/usr/bin/env node
/**
 * Snapshot rollback utility (local only).
 *   node scripts/index/rollback.mjs --list
 *   node scripts/index/rollback.mjs --to <snapshot-name> [--dry-run]
 *
 * Verifies the target snapshot checksums/structure before switching ACTIVE.json.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { activateSnapshot, listSnapshots } from '../../src/indexer/snapshot-writer.js';
import { resolveActiveSnapshot } from '../../src/indexer/snapshot.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

async function main() {
  const indexRoot = path.resolve(ROOT, process.env.DATA_DIR || 'local-data', 'index');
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
  const res = await activateSnapshot(indexRoot, match.name);
  console.log(JSON.stringify({ status: 'rolled_back', active: res.active, previous: current?.active ?? null, doc_count: res.manifest.doc_count, chunk_count: res.manifest.chunk_count }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
