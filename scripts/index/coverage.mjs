#!/usr/bin/env node
/**
 * Phase 2 coverage & data-quality report.
 * Compares the latest public sitemap inventory against the durable record store and
 * the active index snapshot. Read-only; writes artifacts with --write-docs.
 */
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RecordStore } from '../../src/indexer/records.js';
import { loadSnapshot, resolveActiveSnapshot } from '../../src/indexer/snapshot.js';
import { validateResultUrl, isAllowedUrl } from '../../src/security/url.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

async function main() {
  const inventoryPath = path.resolve(ROOT, arg('inventory', 'local-data/inventory/inventory.json'));
  const recordsDir = path.resolve(ROOT, arg('records-dir', 'local-data/content/records'));
  const indexRoot = path.resolve(ROOT, arg('index-root', 'local-data/index'));
  const jobsDir = path.join(ROOT, 'local-data', 'jobs');

  const inventory = JSON.parse(await readFile(inventoryPath, 'utf8'));
  const invEntries = inventory.entries;
  const invById = new Map(invEntries.map((e) => [e.document_id, e]));
  const store = new RecordStore(recordsDir);
  const records = await store.loadMap();

  let snapshot = null;
  let active = null;
  try {
    active = await resolveActiveSnapshot(indexRoot);
    snapshot = await loadSnapshot(active.dir);
  } catch { /* no active snapshot yet */ }

  const counts = { inventory: invEntries.length, records: records.size, published: 0, unavailable: 0, missing: 0 };
  const byTypeLocale = {};
  for (const t of ['article', 'clinical_trial', 'dictionary', 'tool']) {
    byTypeLocale[t] = Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, { inventory: 0, published: 0, unavailable: 0, missing: 0 }]));
  }
  for (const e of invEntries) {
    const cell = byTypeLocale[e.source_type]?.[e.locale];
    if (cell) cell.inventory++;
  }
  const unavailableReasons = {};
  const missing = [];
  const notInInventory = [];
  const published = [];
  const canonicalMismatch = [];
  const missingTitle = [];
  const missingDescription = [];
  const emptyChunks = [];
  const invalidUrls = [];
  const invalidLocale = [];
  const groupMismatch = [];
  let totalChunks = 0;
  let maxChunks = 0;
  let nctDocs = 0;
  let withModified = 0;
  const appTypes = ['clinical_trial', 'dictionary', 'tool'];
  const appCoverage = {};
  const appIssues = {};
  for (const type of appTypes) {
    appCoverage[type] = {
      total: 0, contractOk: 0, contractFail: 0,
      byLocale: Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, { published: 0, contractOk: 0, contractFail: 0 }])),
      ...(type === 'clinical_trial' ? {
        hasStudyTitle: 0, hasSponsor: 0, hasStatus: 0, hasNct: 0, invalidNctIds: 0, missingNctSample: [],
        withUpdatedAt: 0, withPublishedAt: 0,
      } : {}),
      ...(type === 'dictionary' ? { hasTermName: 0, hasDefinition: 0 } : {}),
      ...(type === 'tool' ? {
        hasToolName: 0, hasToolDescription: 0, withRelatedLinks: 0, relatedLinksTotal: 0,
        relatedLinksVerified: 0, relatedLinksUnverifiedSample: [],
      } : {}),
    };
    appIssues[type] = {};
  }
  const inventoryUrlKeys = new Set(invEntries.map((e) => e.url.replace(/\/+$/, '')));

  for (const e of invEntries) {
    const rec = records.get(e.document_id);
    if (!rec) {
      counts.missing++;
      byTypeLocale[e.source_type][e.locale].missing++;
      if (missing.length < 50) missing.push({ document_id: e.document_id, url: e.url });
    } else if (rec.status === 'published') {
      counts.published++;
      byTypeLocale[e.source_type][e.locale].published++;
    } else {
      counts.unavailable++;
      byTypeLocale[e.source_type][e.locale].unavailable++;
      unavailableReasons[rec.unavailable_reason || 'unknown'] = (unavailableReasons[rec.unavailable_reason || 'unknown'] || 0) + 1;
    }
  }

  for (const rec of records.values()) {
    const inv = invById.get(rec.document_id);
    if (!inv && rec.status === 'published') {
      notInInventory.push({ document_id: rec.document_id, url: rec.url });
    }
    if (rec.status !== 'published') continue;
    published.push(rec);
    if (!inv) continue;
    if (rec.url !== inv.url) {
      // trailing slash differences are tolerated by the planner; report real differences only
      if (rec.url.replace(/\/+$/, '') !== inv.url.replace(/\/+$/, '')) groupMismatch.push({ document_id: rec.document_id, recordUrl: rec.url, inventoryUrl: inv.url });
    }
    try { validateResultUrl(rec.url, ['dmdwarrior.com']); if (!isAllowedUrl(rec.url, ['dmdwarrior.com'])) throw new Error('not allowed'); } catch { invalidUrls.push(rec.document_id); }
    if (!SUPPORTED_LOCALES.includes(rec.locale)) invalidLocale.push(rec.document_id);
    if (rec.canonical_matches_url === false) {
      if (canonicalMismatch.length < 30) canonicalMismatch.push({ document_id: rec.document_id, url: rec.url, canonical: rec.canonical });
    }
    if (!rec.title) missingTitle.push(rec.document_id);
    if (!rec.description) missingDescription.push(rec.document_id);
    const chunkCount = Array.isArray(rec.chunks) ? rec.chunks.length : 0;
    if (chunkCount === 0) emptyChunks.push(rec.document_id);
    totalChunks += chunkCount;
    maxChunks = Math.max(maxChunks, chunkCount);
    if ((rec.nct_ids || []).length > 0) nctDocs++;
    if (rec.modified_at || rec.published_at) withModified++;
    if (rec.translation_group_id !== `${rec.source_type}:${rec.source_id}`) groupMismatch.push({ document_id: rec.document_id, type: 'translation_group_id' });
    if (appTypes.includes(rec.source_type)) {
      const app = appCoverage[rec.source_type];
      const cell = app.byLocale[rec.locale];
      app.total++;
      if (cell) cell.published++;
      if (rec.app_contract?.ok) {
        app.contractOk++;
        if (cell) cell.contractOk++;
      } else {
        app.contractFail++;
        if (cell) cell.contractFail++;
        for (const issue of rec.app_contract?.issues || ['missing_app_contract']) {
          appIssues[rec.source_type][issue] = (appIssues[rec.source_type][issue] || 0) + 1;
        }
      }
      if (rec.source_type === 'clinical_trial') {
        const t = rec.trial;
        if (t?.studyTitle) app.hasStudyTitle++;
        if (t?.sponsor) app.hasSponsor++;
        if (t?.status) app.hasStatus++;
        if (rec.nct_ids?.length) app.hasNct++;
        else if (app.missingNctSample.length < 10) app.missingNctSample.push(rec.document_id);
        for (const id of rec.nct_ids || []) if (!/^NCT\d{8}$/.test(id)) app.invalidNctIds++;
        if (rec.modified_at) app.withUpdatedAt++;
        if (rec.published_at) app.withPublishedAt++;
      } else if (rec.source_type === 'dictionary') {
        if (rec.term?.name) app.hasTermName++;
        if (rec.term?.definition) app.hasDefinition++;
      } else if (rec.source_type === 'tool') {
        if (rec.tool?.name) app.hasToolName++;
        if (rec.tool?.description) app.hasToolDescription++;
        const links = rec.tool?.relatedLinks || [];
        if (links.length > 0) app.withRelatedLinks++;
        app.relatedLinksTotal += links.length;
        for (const link of links) {
          if (inventoryUrlKeys.has(String(link).replace(/\/+$/, ''))) app.relatedLinksVerified++;
          else if (app.relatedLinksUnverifiedSample.length < 10) app.relatedLinksUnverifiedSample.push({ document_id: rec.document_id, link });
        }
      }
    }
  }

  const urlSet = new Set();
  let duplicatePublishedUrls = 0;
  for (const rec of published) {
    if (urlSet.has(rec.url)) duplicatePublishedUrls++;
    urlSet.add(rec.url);
  }

  const checks = {
    all_inventory_records_processed: counts.missing === 0,
    no_duplicate_published_urls: duplicatePublishedUrls === 0,
    all_published_urls_valid_public: invalidUrls.length === 0,
    all_locales_supported: invalidLocale.length === 0,
    all_published_have_title_and_description: missingTitle.length === 0 && missingDescription.length === 0,
    all_published_have_chunks: emptyChunks.length === 0,
    no_published_records_outside_inventory: notInInventory.length === 0,
    no_url_or_group_mismatch: groupMismatch.length === 0,
    all_app_contracts_ok: appTypes.every((t) => appCoverage[t].total > 0 && appCoverage[t].contractFail === 0),
    all_app_types_available_in_all_locales: appTypes.every((t) => SUPPORTED_LOCALES.every((l) => appCoverage[t].byLocale[l].published > 0 && appCoverage[t].byLocale[l].contractOk > 0)),
    all_app_nct_ids_valid_format: appCoverage.clinical_trial.invalidNctIds === 0,
    all_tool_related_links_in_inventory: appCoverage.tool.relatedLinksUnverifiedSample.length === 0,
  };

  // Latest full job artifact (if present)
  let lastJob = null;
  try {
    const jobFiles = (await readdir(jobsDir)).filter((f) => f.startsWith('job-') && f.endsWith('.json')).sort();
    if (jobFiles.length > 0) {
      const j = JSON.parse(await readFile(path.join(jobsDir, jobFiles.at(-1)), 'utf8'));
      lastJob = { file: jobFiles.at(-1), mode: j.mode, processed: j.processed, total_actions: j.total_actions, counters: j.counters, completed: j.completed, interrupted: j.interrupted, failures_total: j.failures?.length ?? 0, failures_sample: (j.failures || []).slice(0, 20) };
    }
  } catch { /* optional */ }

  const snapshotSummary = snapshot ? {
    active: active.active,
    index_version: snapshot.manifest.index_version,
    doc_count: snapshot.manifest.doc_count,
    chunk_count: snapshot.manifest.chunk_count,
    documents_by_locale: snapshot.manifest.documents_by_locale,
    documents_by_type: snapshot.manifest.documents_by_type,
    snapshot_matches_published_records: snapshot.manifest.doc_count === published.length && snapshot.manifest.chunk_count === totalChunks,
  } : null;

  const report = {
    generatedAt: new Date().toISOString(),
    inventory: { generatedAt: inventory.generatedAt, totalContentUrls: invEntries.length, byType: inventory.summary?.byType, excludedByReason: inventory.summary?.excludedByReason },
    recordCounts: counts,
    unavailableReasons,
    coverageByTypeLocale: byTypeLocale,
    appCoverage: Object.fromEntries(appTypes.map((t) => [t, { ...appCoverage[t], issues: appIssues[t] }])),
    quality: {
      totalChunks,
      avgChunksPerPublishedDoc: published.length ? Number((totalChunks / published.length).toFixed(2)) : 0,
      maxChunksPerDoc: maxChunks,
      nctDocs,
      docsWithDates: withModified,
      canonicalMismatchCount: canonicalMismatch.length,
      canonicalMismatchSample: canonicalMismatch,
      missingTitleCount: missingTitle.length,
      missingDescriptionCount: missingDescription.length,
      emptyChunksCount: emptyChunks.length,
      duplicatePublishedUrls,
    },
    checks,
    allChecksPassed: Object.values(checks).every(Boolean),
    missingSample: missing,
    notInInventory,
    lastFullJob: lastJob,
    activeSnapshot: snapshotSummary,
  };

  const outDir = path.join(ROOT, 'local-data', 'coverage');
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, 'coverage.json'), JSON.stringify(report, null, 2) + '\n');
  if (flag('write-docs')) {
    const docsDir = path.join(ROOT, 'docs', 'phases', 'artifacts');
    await mkdir(docsDir, { recursive: true });
    const docsArtifact = arg('docs-artifact', 'phase4-coverage.json');
    await writeFile(path.join(docsDir, docsArtifact), JSON.stringify(report, null, 2) + '\n');
  }
  console.log(JSON.stringify({
    inventory: report.inventory,
    recordCounts: report.recordCounts,
    unavailableReasons,
    appCoverage: report.appCoverage,
    quality: report.quality,
    checks: report.checks,
    allChecksPassed: report.allChecksPassed,
    lastFullJob: lastJob ? { mode: lastJob.mode, processed: lastJob.processed, total_actions: lastJob.total_actions, counters: lastJob.counters, completed: lastJob.completed, interrupted: lastJob.interrupted, failures_total: lastJob.failures_total } : null,
    activeSnapshot: snapshotSummary,
    coverageSample: { article: byTypeLocale.article, dictionary: byTypeLocale.dictionary },
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
