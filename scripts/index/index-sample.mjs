#!/usr/bin/env node
/**
 * `npm run index:sample` dispatcher.
 *
 * Local development (when local-data/sample-corpus.jsonl exists): builds the
 * Phase 1 100-doc sample snapshot (dev/demo tool).
 *
 * Fresh clone / deployment (local-data/ is git-ignored and absent): runs the safe
 * deployment prerequisite check instead of failing with ENOENT. Some Node hosting
 * panels (e.g. Hostinger) may still invoke `npm run index:sample` as their saved
 * Build Command; this keeps that legacy setting harmless. The recommended Hostinger
 * Build Command is still `npm run build`.
 */
import { spawnSync } from 'node:child_process';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const corpus = path.join(ROOT, 'local-data', 'sample-corpus.jsonl');
const hasCorpus = await access(corpus).then(() => true).catch(() => false);

const script = hasCorpus
  ? 'scripts/index/build-sample-index.mjs'
  : 'scripts/verify/build-check.mjs';

if (!hasCorpus) {
  console.log('[index:sample] local-data/sample-corpus.jsonl is not present (fresh clone / deployment).');
  console.log('[index:sample] Running the safe deployment prerequisite check instead; no index is built here.');
} else {
  console.log('[index:sample] local sample corpus found; building the Phase 1 sample snapshot (dev/demo tool).');
}

const res = spawnSync(process.execPath, [path.join(ROOT, script)], { stdio: 'inherit', cwd: ROOT });
process.exit(res.status ?? 1);
