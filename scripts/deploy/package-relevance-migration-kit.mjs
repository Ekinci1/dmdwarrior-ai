#!/usr/bin/env node
/**
 * Packages a small server-side migration kit for the Phase 9 relevance
 * trial-country backfill. It contains only code (no data, no model, no secrets)
 * and is extracted INSIDE the deployed APP_DIR so Node resolves the app's
 * already-installed node_modules; the deprecated app code is not modified.
 *
 * Output (gitignored): local-data/relevance-migration-kit/
 */
import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const outDir = path.resolve(ROOT, arg('out', 'local-data/relevance-migration-kit'));

async function main() {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  await cp(path.join(ROOT, 'src'), path.join(outDir, 'src'), { recursive: true });
  await mkdir(path.join(outDir, 'scripts', 'index'), { recursive: true });
  await cp(
    path.join(ROOT, 'scripts', 'index', 'backfill-trial-countries.mjs'),
    path.join(outDir, 'scripts', 'index', 'backfill-trial-countries.mjs'),
  );
  await cp(path.join(ROOT, 'package.json'), path.join(outDir, 'package.json'));
  await writeFile(path.join(outDir, 'MIGRATION-KIT-README.txt'), [
    'Phase 9 relevance production migration kit (code only; no data/model/secrets).',
    'Extract this directory INSIDE the deployed APP_DIR (e.g. $APP_DIR/.phase9-relevance-migration-kit)',
    'so Node resolves the already-installed APP_DIR/node_modules. Do NOT run from a checkout copy',
    'of old production data. Always pass production DATA_DIR/MODEL_DIR explicitly.',
    '',
    'Runbook: docs/deployment/PHASE-9-RELEVANCE-ROLLOUT.md',
    '',
    'Example dry-run (read-only):',
    '  /opt/alt/alt-nodejs24/root/bin/node .phase9-relevance-migration-kit/scripts/index/backfill-trial-countries.mjs \\',
    '    --data-dir "$DATA_DIR" --model-dir "$MODEL_DIR" --dry-run --fetch-live --report "$HOME/relevance-dry-run.json"',
    '',
    'Example apply + snapshot activation (cron paused; locks held by script):',
    '  /opt/alt/alt-nodejs24/root/bin/node .phase9-relevance-migration-kit/scripts/index/backfill-trial-countries.mjs \\',
    '    --data-dir "$DATA_DIR" --model-dir "$MODEL_DIR" --apply --fetch-live --build-snapshot --report "$HOME/relevance-apply.json"',
    '',
    'After successful verification, remove the kit directory from APP_DIR. Do not delete backups/snapshots.',
  ].join('\n') + '\n', 'utf8');
  const files = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else files.push(path.relative(outDir, full).replaceAll('\\', '/'));
    }
  }
  await walk(outDir);
  const totalBytes = files.reduce((sum, f) => sum + Buffer.byteLength(f), 0);
  console.log(JSON.stringify({
    output: path.relative(ROOT, outDir).replaceAll('\\', '/'),
    file_count: files.length,
    code_only: true,
    note: 'Upload/extract inside deployed APP_DIR; never use local-data snapshot/records as production source.',
  }, null, 2));
  void totalBytes;
}

main().catch((err) => {
  console.error('[migration-kit] failed:', err?.message || err);
  process.exitCode = 1;
});
