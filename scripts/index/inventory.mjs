#!/usr/bin/env node
/**
 * Builds the full DMDWarrior content inventory from public sitemaps (read-only)
 * and writes it to local-data/inventory/.
 *
 * Usage: node scripts/index/inventory.mjs [--fresh] [--out local-data/inventory]
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectSitemapEntries } from '../../src/indexer/sources/sitemaps.js';
import { buildInventory, summarizeInventory } from '../../src/indexer/sources/inventory.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

async function main() {
  const fresh = flag('fresh');
  const outDir = path.resolve(ROOT, arg('out', 'local-data/inventory'));
  const cacheDir = path.join(ROOT, 'local-data', 'raw', 'sitemaps');
  const started = performance.now();
  const { entries: sitemapEntries, sitemaps } = await collectSitemapEntries({
    cacheDir,
    useCache: !fresh,
    minIntervalMs: 250,
  });
  const inventory = buildInventory(sitemapEntries);
  const summary = summarizeInventory(inventory);

  // lastmod / translation coverage details
  const lastmodCoverage = {};
  for (const e of inventory.entries) {
    lastmodCoverage[e.source_type] ??= { withLastmod: 0, withoutLastmod: 0 };
    if (e.lastmod) lastmodCoverage[e.source_type].withLastmod++;
    else lastmodCoverage[e.source_type].withoutLastmod++;
  }
  const lastmodValues = {};
  for (const e of inventory.entries) {
    if (!e.lastmod) continue;
    lastmodValues[e.source_type] ??= new Set();
    lastmodValues[e.source_type].add(e.lastmod);
  }
  const lastmodDistinct = Object.fromEntries(Object.entries(lastmodValues).map(([k, v]) => [k, [...v].sort().slice(-5)]));

  const result = {
    generatedAt: new Date().toISOString(),
    source: 'public sitemaps (read-only)',
    sitemapFetch: { sitemaps: sitemaps.length, rawEntries: sitemapEntries.length, entries: sitemaps.map((s) => ({ name: s.name, count: s.count })) },
    summary,
    locales: SUPPORTED_LOCALES,
    lastmodCoverage,
    lastmodDistinctRecent: lastmodDistinct,
    durationMs: Math.round(performance.now() - started),
  };
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, 'inventory.json'), JSON.stringify({ ...result, entries: inventory.entries }, null, 2) + '\n');
  await writeFile(path.join(outDir, 'inventory-summary.json'), JSON.stringify(result, null, 2) + '\n');
  await writeFile(path.join(outDir, 'entries.jsonl'), inventory.entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
  console.log(JSON.stringify({ ...result, summary: { ...summary, translationGroups: { ...summary.translationGroups, incompleteSample: summary.translationGroups.incompleteSample.slice(0, 3) } } }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
