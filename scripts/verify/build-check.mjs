#!/usr/bin/env node
/**
 * Safe deployment build step (`npm run build`).
 *
 * It intentionally does NOT build an index and does NOT require local-data/ or
 * model-cache/: those runtime artifacts are large, git-ignored, and deployed
 * separately to the server via DATA_DIR / MODEL_DIR (see README > Deployment).
 * It only verifies the runtime prerequisites so a broken deploy fails early.
 */
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

async function exists(p) {
  try { await access(p); return true; } catch { return false; }
}

async function main() {
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (!Number.isFinite(nodeMajor) || nodeMajor < 24) {
    throw new Error(`Node.js >= 24 is required (found ${process.version}).`);
  }
  const pkg = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));
  if (pkg.scripts?.start !== 'node src/server/index.js') {
    throw new Error('package.json is missing the expected start script (node src/server/index.js).');
  }
  const requiredSources = [
    'src/server/index.js',
    'src/server/app.js',
    'src/server/seo.js',
    'src/server/runtime.js',
    'src/search/engine.js',
    'src/search/lexical-index.js',
    'src/search/excerpts.js',
    'src/config/paths.js',
    'src/indexer/snapshot.js',
    'src/indexer/snapshot-build.js',
    'src/indexer/snapshot-validation.js',
    'src/indexer/sync.js',
    'src/indexer/pending.js',
    'src/indexer/log-rotation.js',
    'src/model/embedder.js',
    'web/ui/index.html',
    'web/ui/app.css',
    'web/ui/page.js',
    'web/ui/ui-app.js',
    'web/ui/ui-core.js',
    'web/ui/conversation-core.js',
    'web/ui/avatar-core.js',
    'web/ui/brand/dmdwarrior-logo-light.png',
    'web/ui/brand/dmdwarrior-logo-dark.png',
    'web/ui/brand/favicon-32.png',
    'web/ui/brand/favicon-512.png',
    'web/ui/brand/favicon-180.png',
    'web/ui/brand/assistant-64.png',
    'web/ui/brand/mini-warrior-ai-512.png',
    'web/ui/brand/mini-warrior-ai-eyes-sprite.png',
    'web/ui/brand/mini-warrior-ai-eyebrows-sprite.png',
    'web/ui/brand/mini-warrior-ai-mouth-sprite.png',
    'web/embed/loader.js',
    'web/embed/launcher.css',
    'web/embed/widget.js',
    'web/embed/preview-wordpress.html',
    'web/embed/preview.css',
    'web/embed/preview.js',
    'package-lock.json',
  ];
  for (const rel of requiredSources) {
    if (!(await exists(path.join(ROOT, rel)))) throw new Error(`Required file missing: ${rel}`);
  }
  for (const dep of ['express', '@huggingface/transformers']) {
    if (!(await exists(path.join(ROOT, 'node_modules', ...dep.split('/'), 'package.json')))) {
      throw new Error(`Dependency "${dep}" is not installed. Run "npm ci" before "npm run build".`);
    }
  }
  console.log(`[build] OK — Node ${process.version}; runtime sources and dependencies present.`);
  console.log('[build] No index was built during this step (by design).');
  console.log('[build] Persistent runtime data (DATA_DIR: index/content/records/checkpoint/inventory/jobs + MODEL_DIR) is never modified by build or deployment.');
  console.log('[build] Hostinger settings: Build Command = "npm run build" (or "npm ci"), Start Command = "npm run start". Do NOT use "npm run index:sample" for deployment.');
}

main().catch((err) => {
  console.error(`[build] FAILED: ${err?.message || err}`);
  process.exitCode = 1;
});
