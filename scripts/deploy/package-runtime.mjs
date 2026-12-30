#!/usr/bin/env node
/**
 * Packages the runtime artifacts required by the API server into one upload folder:
 *   runtime-package/
 *     model-cache/                      (pinned ONNX E5 model, ~134 MB)
 *     local-data/index/ACTIVE.json
 *     local-data/index/snapshots/<active-version>/...  (~136 MB)
 *
 * The package is git-ignored and must be uploaded to the server's persistent disk
 * (outside the git-cloned app folder, or any path you point DATA_DIR/MODEL_DIR at).
 *
 * Usage: node scripts/deploy/package-runtime.mjs [--out runtime-package]
 */
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveActiveSnapshot, loadSnapshot, sha256Hex } from '../../src/indexer/snapshot.js';
import { resolveDataDir, resolveModelDir } from '../../src/config/paths.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}

async function copyChecked(src, dest) {
  const buf = await readFile(src);
  await mkdir(path.dirname(dest), { recursive: true });
  await copyFile(src, dest);
  return buf.length;
}

async function main() {
  const outDir = path.resolve(ROOT, arg('out', 'runtime-package'));
  const dataDir = resolveDataDir({ env: process.env, rootDir: ROOT, override: arg('data-dir', null) });
  const modelDir = resolveModelDir({ env: process.env, rootDir: ROOT, override: arg('model-dir', null) });
  const indexRoot = path.join(dataDir, 'index');

  // 1) Validate active snapshot (all checksums) before copying.
  const { dir: snapshotDir, active } = await resolveActiveSnapshot(indexRoot);
  const snap = await loadSnapshot(snapshotDir);
  const version = snap.manifest.index_version;
  if (version !== active.index_version) throw new Error('ACTIVE.json index_version does not match snapshot manifest');

  // 2) Validate model files against the local model manifest.
  const modelManifestPath = path.join(modelDir, 'model-manifest.json');
  const modelManifest = JSON.parse(await readFile(modelManifestPath, 'utf8'));
  const modelRepoSubdir = (modelManifest.onnxRepo || 'Xenova/multilingual-e5-small').split('/');
  for (const f of modelManifest.files || []) {
    const filePath = path.join(modelDir, ...modelRepoSubdir, ...f.path.split('/'));
    const buf = await readFile(filePath);
    if (buf.length !== f.bytes || sha256Hex(buf) !== f.sha256) {
      throw new Error(`Model file failed integrity check: ${f.path}. Re-run scripts/model/download-model.mjs`);
    }
  }

  // 3) Build a clean package directory.
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  let totalBytes = 0;
  let fileCount = 0;

  // model-cache
  const modelManifestCopy = path.join(outDir, 'model-cache', 'model-manifest.json');
  await mkdir(path.dirname(modelManifestCopy), { recursive: true });
  await copyFile(modelManifestPath, modelManifestCopy);
  fileCount++;
  totalBytes += (await stat(modelManifestCopy)).size;
  for (const f of modelManifest.files || []) {
    const src = path.join(modelDir, ...modelRepoSubdir, ...f.path.split('/'));
    const dest = path.join(outDir, 'model-cache', ...modelRepoSubdir, ...f.path.split('/'));
    totalBytes += await copyChecked(src, dest);
    fileCount++;
  }

  // active index snapshot
  const pkgIndexDir = path.join(outDir, 'local-data', 'index');
  await mkdir(path.join(pkgIndexDir, 'snapshots', version), { recursive: true });
  await copyFile(path.join(indexRoot, 'ACTIVE.json'), path.join(pkgIndexDir, 'ACTIVE.json'));
  fileCount++; totalBytes += (await stat(path.join(indexRoot, 'ACTIVE.json'))).size;
  for (const name of ['manifest.json', ...Object.keys(snap.files)]) {
    const src = path.join(snapshotDir, name);
    const dest = path.join(pkgIndexDir, 'snapshots', version, name);
    totalBytes += await copyChecked(src, dest);
    fileCount++;
  }
  try {
    await copyFile(path.join(indexRoot, 'LAST_GOOD.json'), path.join(pkgIndexDir, 'LAST_GOOD.json'));
    fileCount++; totalBytes += (await stat(path.join(indexRoot, 'LAST_GOOD.json'))).size;
  } catch { /* optional; generated on first load/activation */ }

  const readme = `DMDWarrior AI — runtime package
================================
index_version: ${version}
documents: ${snap.manifest.doc_count}
chunks: ${snap.manifest.chunk_count}
embedding: ${snap.manifest.embedding_model} (${snap.manifest.embedding_dtype})
files: ${fileCount}
total bytes: ${totalBytes} (~${(totalBytes / 1048576).toFixed(1)} MiB)

Upload this folder to the server's persistent storage, OUTSIDE the git-cloned app
directory if possible (so future deployments cannot overwrite it), for example:
  /home/<user>/dmdwarrior-ai-runtime/{model-cache,local-data}

Recommended environment variables for the Node app:
  HOST=0.0.0.0
  PORT=<port provided by hosting / proxy>
  DATA_DIR=/home/<user>/dmdwarrior-ai-runtime/local-data
  MODEL_DIR=/home/<user>/dmdwarrior-ai-runtime/model-cache
  MODEL_ENABLED=true
  SEARCH_MODE=hybrid
  RATE_LIMIT_MAX=60
  RATE_LIMIT_WINDOW_MS=60000
  MAX_BODY_BYTES=8192
  TRUST_PROXY=false
  (If the app folder contains the uploaded runtime package, relative paths work too:
   DATA_DIR=./runtime-package/local-data and MODEL_DIR=./runtime-package/model-cache.)

Do not commit this folder to Git.
`;
  await writeFile(path.join(outDir, 'RUNTIME-README.txt'), readme, 'utf8');

  console.log(JSON.stringify({
    output: path.relative(ROOT, outDir).replaceAll('\\', '/'),
    index_version: version,
    documents: snap.manifest.doc_count,
    chunks: snap.manifest.chunk_count,
    files: fileCount,
    totalMB: Number((totalBytes / 1048576).toFixed(1)),
    next: 'Upload this folder to the server and point DATA_DIR/MODEL_DIR to it, then deploy the app (Build: npm run build, Start: npm run start).',
  }, null, 2));
}

main().catch((err) => {
  console.error(`[deploy:package] FAILED: ${err?.message || err}`);
  process.exitCode = 1;
});
