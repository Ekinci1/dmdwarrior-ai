#!/usr/bin/env node
/**
 * Non-destructive seed import into persistent DATA_DIR (Phase 9).
 * - Verifies every source file against SEED-MANIFEST.json.
 * - Copies only missing target files.
 * - Identical target files are skipped.
 * - Different target files are preserved by default (reported as conflicts).
 * - `--overwrite-existing` is required to replace a different existing file.
 * - Never touches ACTIVE.json, LAST_GOOD.json, jobs, checkpoints or model-cache.
 *
 * Usage: node scripts/index/import-seed.mjs --seed runtime-seed --data-dir <DATA_DIR> [--dry-run]
 */
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDataDir, resolveContentPaths } from '../../src/config/paths.js';
import { sha256Hex } from '../../src/indexer/records.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

function safeSeedRelative(rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\\') || rel.startsWith('/')) throw new Error(`Unsafe seed path: ${rel}`);
  const norm = path.posix.normalize(rel);
  if (norm.startsWith('..') || norm.includes('../')) throw new Error(`Unsafe seed path: ${rel}`);
  if (norm !== 'inventory/inventory.json' && !norm.startsWith('content/records/')) {
    throw new Error(`Seed path outside allowed set: ${rel}`);
  }
  return norm;
}

async function fileHash(file) {
  try { return sha256Hex(await readFile(file)); } catch { return null; }
}

async function main() {
  const seedDir = path.resolve(ROOT, arg('seed', 'runtime-seed'));
  const dataDir = resolveDataDir({ env: process.env, rootDir: ROOT, override: arg('data-dir', null) });
  const dryRun = flag('dry-run');
  const overwriteExisting = flag('overwrite-existing');
  const manifest = JSON.parse(await readFile(path.join(seedDir, 'SEED-MANIFEST.json'), 'utf8'));
  if (!manifest || manifest.schema !== 1 || !Array.isArray(manifest.files)) throw new Error('Invalid SEED-MANIFEST.json');
  const contentPaths = resolveContentPaths(dataDir);

  const summary = {
    seed_dir: seedDir,
    data_dir: dataDir,
    dry_run: dryRun,
    overwrite_existing: overwriteExisting,
    total: manifest.files.length,
    copied: 0,
    skipped_identical: 0,
    conflicts_preserved: 0,
    conflict_samples: [],
    invalid: [],
  };

  for (const item of manifest.files) {
    try {
      const rel = safeSeedRelative(item.path);
      const src = path.join(seedDir, ...rel.split('/'));
      const srcBuf = await readFile(src);
      if (srcBuf.length !== item.bytes || sha256Hex(srcBuf) !== item.sha256) {
        summary.invalid.push({ path: rel, reason: 'source_manifest_mismatch' });
        continue;
      }
      const target = rel === 'inventory/inventory.json'
        ? contentPaths.inventoryPath
        : path.join(contentPaths.dataDir, ...rel.split('/'));
      const existingHash = await fileHash(target);
      if (existingHash === null) {
        if (!dryRun) {
          await mkdir(path.dirname(target), { recursive: true });
          await copyFile(src, target);
        }
        summary.copied++;
      } else if (existingHash === item.sha256) {
        summary.skipped_identical++;
      } else if (overwriteExisting) {
        if (!dryRun) {
          await mkdir(path.dirname(target), { recursive: true });
          await copyFile(src, target);
        }
        summary.copied++;
      } else {
        summary.conflicts_preserved++;
        if (summary.conflict_samples.length < 20) summary.conflict_samples.push(rel);
      }
    } catch (err) {
      summary.invalid.push({ path: item.path, reason: err?.message || String(err) });
    }
  }
  console.log(JSON.stringify(summary, null, 2));
  if (summary.invalid.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`[import-seed] FAILED: ${err?.message || err}`);
  process.exitCode = 1;
});
