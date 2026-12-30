#!/usr/bin/env node
/**
 * Phase 4: enriches existing Clinical Trials / Dictionary / Exon Tool records with
 * structured app-adapter metadata using the cached public HTML (no live requests),
 * then writes changed records atomically. Article/page records are untouched.
 *
 * Output: local-data/app-enrichment.json (+ docs artifact with --write-docs)
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RecordStore, sha256Hex } from '../../src/indexer/records.js';
import { applyAppExtraction, APP_SOURCE_TYPES } from '../../src/indexer/page-processor.js';
import { normalizeUrlKey } from '../../src/indexer/sources/adapters/common.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

function cachePathFor(cacheDir, url) {
  return path.join(cacheDir, createHash('sha256').update(url).digest('hex') + '.body');
}

async function main() {
  const dryRun = flag('dry-run');
  const recordsDir = path.resolve(ROOT, arg('records-dir', 'local-data/content/records'));
  const inventoryPath = path.resolve(ROOT, arg('inventory', 'local-data/inventory/inventory.json'));
  const cacheDir = path.resolve(ROOT, arg('cache-dir', 'local-data/raw/pages'));

  const inventory = JSON.parse(await readFile(inventoryPath, 'utf8'));
  const inventoryUrlSet = new Set(inventory.entries.map((e) => normalizeUrlKey(e.url)));

  const store = new RecordStore(recordsDir);
  const records = await store.loadAll();
  const summary = {
    generatedAt: new Date().toISOString(),
    dryRun,
    inventoryGeneratedAt: inventory.generatedAt ?? null,
    totalRecords: records.length,
    bySource: {},
    missingCache: [],
    changedRecords: 0,
    contractFailures: [],
  };

  for (const rec of records) {
    if (!APP_SOURCE_TYPES.has(rec.source_type)) continue;
    const s = (summary.bySource[rec.source_type] ??= {
      total: 0, cacheMissing: 0, changed: 0, contractOk: 0, contractFail: 0,
      issues: {}, hasTrial: 0, hasTerm: 0, hasTool: 0, withModifiedAt: 0, withRelatedLinks: 0, relatedLinksTotal: 0,
    });
    s.total++;
    let html;
    try {
      html = await readFile(cachePathFor(cacheDir, rec.url), 'utf8');
    } catch {
      s.cacheMissing++;
      if (summary.missingCache.length < 20) summary.missingCache.push(rec.document_id);
      continue;
    }
    const before = JSON.stringify(rec);
    applyAppExtraction(rec, html, { inventoryUrlSet });
    const after = JSON.stringify(rec);
    const changed = before !== after;
    if (changed) {
      s.changed++;
      if (!dryRun) await store.write(rec);
    }
    if (rec.app_contract?.ok) s.contractOk++;
    else {
      s.contractFail++;
      for (const issue of rec.app_contract?.issues || ['unknown']) s.issues[issue] = (s.issues[issue] || 0) + 1;
      if (summary.contractFailures.length < 20) summary.contractFailures.push({ document_id: rec.document_id, issues: rec.app_contract?.issues || [] });
    }
    if (rec.trial) {
      s.hasTrial++;
      if (rec.modified_at) s.withModifiedAt++;
    }
    if (rec.term) s.hasTerm++;
    if (rec.tool) {
      s.hasTool++;
      const links = rec.tool.relatedLinks || [];
      if (links.length > 0) s.withRelatedLinks++;
      s.relatedLinksTotal += links.length;
    }
    if (changed) summary.changedRecords++;
  }

  const outDir = path.join(ROOT, 'local-data');
  await mkdir(outDir, { recursive: true });
  const inventorySha = sha256Hex(JSON.stringify(inventory.entries));
  const report = { ...summary, inventoryEntries: inventory.entries.length, inventorySha256: inventorySha };
  await writeFile(path.join(outDir, 'app-enrichment.json'), JSON.stringify(report, null, 2) + '\n');
  if (flag('write-docs')) {
    const docsDir = path.join(ROOT, 'docs', 'phases', 'artifacts');
    await mkdir(docsDir, { recursive: true });
    await writeFile(path.join(docsDir, 'phase4-enrichment.json'), JSON.stringify(report, null, 2) + '\n');
  }
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
