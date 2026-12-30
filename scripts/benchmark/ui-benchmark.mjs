#!/usr/bin/env node
/**
 * Phase 5 UI asset/performance comparison (deterministic, offline).
 * Compares standalone page assets with the lazy WordPress embed: before interaction
 * only the tiny loader is downloaded; full widget assets load after activation.
 * Sizes are exact raw bytes; gzip values are estimates with Node's zlib default level.
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PUBLIC = path.join(ROOT, 'web');
const flag = (name) => process.argv.includes(`--${name}`);
const FILES = {
  'ui/index.html': 'ui/index.html',
  'ui/app.css': 'ui/app.css',
  'ui/page.js': 'ui/page.js',
  'ui/ui-app.js': 'ui/ui-app.js',
  'ui/ui-core.js': 'ui/ui-core.js',
  'ui/locales/en.json': 'ui/locales/en.json',
  'embed/loader.js': 'embed/loader.js',
  'embed/launcher.css': 'embed/launcher.css',
  'embed/widget.js': 'embed/widget.js',
  'embed/preview-wordpress.html': 'embed/preview-wordpress.html',
};

async function measure(relativePath) {
  const full = path.join(PUBLIC, relativePath);
  const buffer = await readFile(full);
  const info = await stat(full);
  const gzip = gzipSync(buffer);
  return {
    path: `/${relativePath}`,
    bytes: info.size,
    gzip_bytes: gzip.length,
    sha256: (await import('node:crypto')).createHash('sha256').update(buffer).digest('hex'),
  };
}

function total(entries) {
  return {
    raw_bytes: entries.reduce((sum, e) => sum + e.bytes, 0),
    gzip_bytes: entries.reduce((sum, e) => sum + e.gzip_bytes, 0),
    files: entries.map((e) => e.path),
  };
}

async function main() {
  const files = {};
  for (const [name, relative] of Object.entries(FILES)) files[name] = await measure(relative);
  const standaloneInitial = total([
    files['ui/index.html'], files['ui/app.css'], files['ui/page.js'],
    files['ui/ui-app.js'], files['ui/ui-core.js'], files['ui/locales/en.json'],
  ]);
  const embedLazyInitial = total([files['embed/loader.js'], files['embed/launcher.css']]);
  const embedAfterOpen = total([
    files['embed/loader.js'], files['embed/launcher.css'], files['ui/app.css'], files['embed/widget.js'],
    files['ui/ui-app.js'], files['ui/ui-core.js'], files['ui/locales/en.json'],
  ]);
  const saved = embedAfterOpen.raw_bytes - embedLazyInitial.raw_bytes;
  const report = {
    generatedAt: new Date().toISOString(),
    notes: [
      'Standalone page: HTML + CSS + page/app/core JS + one locale JSON.',
      'WordPress embed lazy mode: only loader.js + tiny launcher.css (external, CSP-safe) are fetched on page load.',
      'Widget assets (CSS, module JS, shared core/app JS, locale JSON) load only after click/Enter or for data-lazy="visible" when near viewport.',
      'gzip_bytes are zlib estimates; Hostinger/LiteSpeed may serve gzip or brotli.',
    ],
    files,
    scenarios: {
      standalone_initial: standaloneInitial,
      embed_lazy_initial: embedLazyInitial,
      embed_after_open: embedAfterOpen,
    },
    comparison: {
      lazy_initial_vs_full_widget_raw_saving_bytes: saved,
      lazy_initial_vs_full_widget_raw_saving_percent: Number(((saved / embedAfterOpen.raw_bytes) * 100).toFixed(1)),
      lazy_initial_vs_standalone_raw_saving_bytes: standaloneInitial.raw_bytes - embedLazyInitial.raw_bytes,
      lazy_initial_vs_standalone_raw_saving_percent: Number((((standaloneInitial.raw_bytes - embedLazyInitial.raw_bytes) / standaloneInitial.raw_bytes) * 100).toFixed(1)),
      lazy_initial_requests: 2,
      additional_requests_after_open: 5,
      full_widget_total_requests: 7,
      standalone_requests: 6,
    },
  };
  const localDir = path.join(ROOT, 'local-data', 'benchmark');
  await mkdir(localDir, { recursive: true });
  await writeFile(path.join(localDir, 'ui-benchmark.json'), JSON.stringify(report, null, 2) + '\n');
  if (flag('write-docs')) {
    const docsDir = path.join(ROOT, 'docs', 'phases', 'artifacts');
    await mkdir(docsDir, { recursive: true });
    await writeFile(path.join(docsDir, 'phase5-ui-benchmark.json'), JSON.stringify(report, null, 2) + '\n');
  }
  console.log(JSON.stringify({
    scenarios: report.scenarios,
    comparison: report.comparison,
    loader: files['embed/loader.js'],
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
