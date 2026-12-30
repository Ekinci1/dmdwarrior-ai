#!/usr/bin/env node
/**
 * Development-time model downloader for the DMDWarrior AI feasibility prototype.
 *
 * Downloads the pinned ONNX artifact (quantized E5 small) once from Hugging Face
 * into `model-cache/` so runtime inference can run fully offline from local files.
 * No paid service is used. Existing files with matching SHA-256 are reused.
 */
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline as streamPipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPO_ID = 'Xenova/multilingual-e5-small';
const REVISION = '761b726dd34fb83930e26aab4e9ac3899aa1fa78';
const FILES = [
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'special_tokens_map.json',
  'sentencepiece.bpe.model',
  'quant_config.json',
  'onnx/model_quantized.onnx',
];

const cacheRoot = path.resolve(process.env.MODEL_CACHE_DIR || path.join(ROOT, 'model-cache'));
const targetDir = path.join(cacheRoot, ...REPO_ID.split('/'));
const manifestPath = path.join(cacheRoot, 'model-manifest.json');

async function sha256File(filePath) {
  const buf = await readFile(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

async function downloadFile(relPath) {
  const dest = path.join(targetDir, ...relPath.split('/'));
  await mkdir(path.dirname(dest), { recursive: true });

  const url = `https://huggingface.co/${REPO_ID}/resolve/${REVISION}/${relPath}`;
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'user-agent': 'DMDWarrior-AI-feasibility/0.1 (model setup)' },
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  if (!res.body) throw new Error(`Empty body for ${url}`);

  const tmp = `${dest}.part`;
  const hash = createHash('sha256');
  let bytes = 0;
  const hasher = new Transform({
    transform(chunk, _enc, cb) {
      hash.update(chunk);
      bytes += chunk.length;
      cb(null, chunk);
    },
  });
  await streamPipeline(Readable.fromWeb(res.body), hasher, createWriteStream(tmp));
  await rename(tmp, dest);
  return { path: relPath, bytes, sha256: hash.digest('hex') };
}

async function main() {
  let manifest = { model: 'intfloat/multilingual-e5-small', onnxRepo: REPO_ID, revision: REVISION, files: [] };
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch { /* first run */ }

  const previous = new Map((manifest.files || []).map((f) => [f.path, f]));
  const files = [];

  for (const relPath of FILES) {
    const dest = path.join(targetDir, ...relPath.split('/'));
    const before = previous.get(relPath);
    if (before) {
      try {
        const st = await stat(dest);
        if (st.size === before.bytes && (await sha256File(dest)) === before.sha256) {
          console.log(`cached  ${relPath} (${st.size} bytes)`);
          files.push(before);
          continue;
        }
      } catch { /* re-download */ }
    }
    process.stdout.write(`fetch   ${relPath} ... `);
    const info = await downloadFile(relPath);
    console.log(`${info.bytes} bytes sha256=${info.sha256}`);
    files.push(info);
  }

  manifest = {
    model: 'intfloat/multilingual-e5-small',
    license: 'MIT (intfloat/multilingual-e5-small model card)',
    onnxRepo: REPO_ID,
    onnxRepoLicenseNote: 'Hugging Face repo card has no license field; derivative of the MIT-licensed intfloat model.',
    revision: REVISION,
    dtype: 'q8',
    embeddingSize: 384,
    downloadedAt: new Date().toISOString(),
    totalBytes: files.reduce((n, f) => n + f.bytes, 0),
    files,
  };
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  const total = (manifest.totalBytes / (1024 * 1024)).toFixed(1);
  console.log(`manifest written: ${manifestPath} (total ${total} MB)`);
}

main().catch(async (err) => {
  await rm(path.join(cacheRoot, 'tmp'), { recursive: true, force: true }).catch(() => {});
  console.error(err);
  process.exitCode = 1;
});
