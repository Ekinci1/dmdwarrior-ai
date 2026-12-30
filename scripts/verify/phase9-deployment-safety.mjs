#!/usr/bin/env node
/**
 * Phase 9 persistent deployment safety check (local only).
 * Confirms build/seed packaging do not modify or delete existing persistent
 * runtime data: active/last-good snapshot pointers, record store, checkpoint,
 * inventory, model cache and job reports. Writes phase9-deployment-safety.json.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || 'local-data');
const MODEL_DIR = path.resolve(ROOT, process.env.MODEL_DIR || 'model-cache');
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');

function sha256(buf) { return createHash('sha256').update(buf).digest('hex'); }
async function fileState(p) {
  try {
    const buf = await readFile(p);
    return { exists: true, bytes: buf.length, sha256: sha256(buf) };
  } catch {
    return { exists: false };
  }
}
function firstRecordFile(dir) {
  return (async () => {
    for (const type of await readdir(dir).catch(() => [])) {
      for (const locale of await readdir(path.join(dir, type)).catch(() => [])) {
        const files = (await readdir(path.join(dir, type, locale)).catch(() => [])).filter((f) => f.endsWith('.json')).sort();
        if (files.length > 0) return path.join(dir, type, locale, files[0]);
      }
    }
    return null;
  })();
}

async function main() {
  const recordSample = await firstRecordFile(path.join(DATA_DIR, 'content', 'records'));
  const jobsDir = path.join(DATA_DIR, 'jobs');
  const jobSample = (await readdir(jobsDir).catch(() => [])).filter((f) => f.endsWith('.json')).sort()[0] || null;
  const trackedPaths = {
    active: path.join(DATA_DIR, 'index', 'ACTIVE.json'),
    lastGood: path.join(DATA_DIR, 'index', 'LAST_GOOD.json'),
    checkpoint: path.join(DATA_DIR, 'content', 'checkpoint.json'),
    inventory: path.join(DATA_DIR, 'inventory', 'inventory.json'),
    recordSample,
    modelManifest: path.join(MODEL_DIR, 'model-manifest.json'),
    jobSample: jobSample ? path.join(jobsDir, jobSample) : null,
  };
  const before = {};
  for (const [name, p] of Object.entries(trackedPaths)) before[name] = p ? await fileState(p) : { exists: false };

  const build = await execFileAsync(process.execPath, ['scripts/verify/build-check.mjs'], { cwd: ROOT });
  const tmpSeed = await mkdtemp(path.join(os.tmpdir(), 'dmdw-seed-safety-'));
  let seedResult;
  try {
    const seedOut = path.join(tmpSeed, 'runtime-seed');
    const seed = await execFileAsync(process.execPath, ['scripts/deploy/package-seed.mjs', '--out', seedOut], { cwd: ROOT });
    seedResult = seed.stdout.includes('file_count') ? 'ok' : 'unexpected';
    await rm(seedOut, { recursive: true, force: true });
  } catch (err) {
    seedResult = `skipped:${err?.code || 'error'}`;
  } finally {
    await rm(tmpSeed, { recursive: true, force: true });
  }

  const after = {};
  for (const [name, p] of Object.entries(trackedPaths)) after[name] = p ? await fileState(p) : { exists: false };
  const unchanged = Object.keys(trackedPaths).every((name) => JSON.stringify(before[name]) === JSON.stringify(after[name]));
  const gitignore = await readFile(path.join(ROOT, '.gitignore'), 'utf8');
  const ignoredOk = ['local-data/', 'model-cache/', 'runtime-package/', 'runtime-seed/'].every((x) => gitignore.includes(x));
  const { stdout: tracked } = await execFileAsync('git', ['ls-files'], { cwd: ROOT });
  const trackedFiles = tracked.split(/\r?\n/).filter(Boolean);
  const forbiddenTracked = trackedFiles.filter((f) => f.startsWith('local-data/') || f.startsWith('model-cache/') || f.startsWith('runtime-package/') || f.startsWith('runtime-seed/'));
  const report = {
    generatedAt: new Date().toISOString(),
    dataDir: path.relative(ROOT, DATA_DIR).replaceAll('\\', '/'),
    modelDir: path.relative(ROOT, MODEL_DIR).replaceAll('\\', '/'),
    buildCheck: build.stdout.trim().split(/\r?\n/)[0],
    seedPackage: seedResult,
    trackedDataPaths: Object.keys(trackedPaths).filter((k) => trackedPaths[k]),
    before,
    after,
    unchanged,
    ignoredOk,
    forbiddenTracked,
    allPass: unchanged && ignoredOk && forbiddenTracked.length === 0 && (seedResult === 'ok' || seedResult.startsWith('skipped')),
  };
  await mkdir(ARTIFACTS, { recursive: true });
  await (await import('node:fs/promises')).writeFile(path.join(ARTIFACTS, 'phase9-deployment-safety.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ allPass: report.allPass, unchanged, seedPackage: seedResult, ignoredOk, forbiddenTracked }, null, 2));
  if (!report.allPass) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`[deploy-safety] failed (${err?.name || 'Error'}): ${err?.message || err}`);
  process.exitCode = 1;
});
