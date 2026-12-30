#!/usr/bin/env node
/**
 * Packages a non-destructive seed bundle for persistent DATA_DIR (Phase 9):
 *   runtime-seed/
 *     content/records/...        (published public content records only)
 *     inventory/inventory.json
 *     SEED-MANIFEST.json         (sha256 + bytes per file)
 * The seed never includes ACTIVE.json, model-cache, raw fetch cache, job logs,
 * private data or secrets. Upload/import is a separate approved step.
 *
 * Usage: node scripts/deploy/package-seed.mjs [--out runtime-seed] [--data-dir local-data]
 */
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDataDir, resolveContentPaths } from '../../src/config/paths.js';
import { sha256Hex } from '../../src/indexer/records.js';
import { loadSnapshot, resolveActiveSnapshot } from '../../src/indexer/snapshot.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

async function walkFiles(dir, base = dir) {
  const out = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walkFiles(full, base));
    else if (entry.isFile()) out.push(path.relative(base, full).replaceAll('\\', '/'));
  }
  return out.sort();
}

async function main() {
  const dataDir = resolveDataDir({ env: process.env, rootDir: ROOT, override: arg('data-dir', null) });
  const content = resolveContentPaths(dataDir);
  const outDir = path.resolve(ROOT, arg('out', 'runtime-seed'));

  // Guard: do not package from a poisoned/abruptly different active snapshot.
  try {
    const active = await resolveActiveSnapshot(path.join(dataDir, 'index'));
    const snap = await loadSnapshot(active.dir);
    if (snap.manifest.index_version !== active.active.index_version) throw new Error('ACTIVE.json version mismatch');
  } catch (err) {
    if (!flag('skip-active-check')) {
      throw new Error(`Active snapshot verification failed before packaging seed (${err?.message || err}). Use --skip-active-check only for a deliberate offline seed.`, { cause: err });
    }
  }
  const recordFiles = await walkFiles(content.recordsDir);
  if (recordFiles.length === 0) throw new Error(`No records found under ${content.recordsDir}`);
  const inventoryStat = await stat(content.inventoryPath).catch(() => null);
  if (!inventoryStat) throw new Error(`Inventory not found: ${content.inventoryPath}`);

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  const files = [];
  let totalBytes = 0;

  async function addFile(label, src) {
    const buf = await readFile(src);
    const dest = path.join(outDir, ...label.split('/'));
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(src, dest);
    files.push({ path: label, bytes: buf.length, sha256: sha256Hex(buf) });
    totalBytes += buf.length;
  }

  for (const rel of recordFiles) await addFile(`content/records/${rel}`, path.join(content.recordsDir, ...rel.split('/')));
  await addFile('inventory/inventory.json', content.inventoryPath);

  const manifest = {
    schema: 1,
    generated_at: new Date().toISOString(),
    source_data_dir: dataDir,
    file_count: files.length,
    total_bytes: totalBytes,
    files,
  };
  await writeFile(path.join(outDir, 'SEED-MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({
    output: path.relative(ROOT, outDir).replaceAll('\\', '/'),
    file_count: files.length,
    total_mb: Number((totalBytes / 1048576).toFixed(1)),
    note: 'Non-destructive import: node scripts/index/import-seed.mjs --seed <dir> --data-dir <DATA_DIR>',
  }, null, 2));
}

main().catch((err) => {
  console.error(`[deploy:seed-package] FAILED: ${err?.message || err}`);
  process.exitCode = 1;
});
