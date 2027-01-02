#!/usr/bin/env node
/**
 * Phase 9 pre-deployment safety checks (local, offline).
 * Verifies: coverage method consistency, embedding token limit, snapshot
 * retention bound, migration loop/batch protection, transient-vs-permanent
 * error handling, regulatory context taxonomy, and no_results scope wording.
 */
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { needsChunkingUpgrade } from '../../src/indexer/job.js';
import { planIndexJob, runIndexJob } from '../../src/indexer/job.js';
import { computeMigrationProgress } from '../../src/indexer/sync.js';
import { pruneSnapshots } from '../../src/indexer/log-rotation.js';
import { analyzeQueryContext, evaluateDocumentContext } from '../../src/search/context-match.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';
import { CURRENT_CHUNKING_VERSION } from '../../src/indexer/normalize/chunk.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');
const outPath = path.join(ARTIFACTS, 'phase9-pre-deployment-safety.json');
const readArtifact = async (name) => JSON.parse(await readFile(path.join(ARTIFACTS, name), 'utf8'));
const checks = [];
function check(name, ok, detail = null) {
  checks.push({ name, ok: Boolean(ok), ...(detail !== null ? { detail } : {}) });
}

// ---- 1) Coverage measurement consistency artifact ----
try {
  const cov = await readArtifact('phase9-coverage-method-check.json');
  const s = cov.summary;
  check('coverage.same_normalized_source', s.consistency_checks?.same_cleaned_normalized_source_conclusion_preserved === true, {
    old_method_a_avg: s.old_method_a_raw_compact_vs_old_chunks?.avg_coverage_percentage,
    old_method_b_avg: s.old_method_b_same_cleaned_source?.avg_coverage_percentage,
    old_method_b_min: s.old_method_b_same_cleaned_source?.min_coverage_percentage,
    old_method_b_truncated: s.old_method_b_same_cleaned_source?.truncated_documents_below_98_5pct,
    after_min: s.after?.compact_coverage_min_percentage,
  });
  check('coverage.whitespace_and_overlap_not_misleading',
    s.consistency_checks?.whitespace_does_not_change_conclusion === true
    && s.consistency_checks?.overlap_excluded_from_coverage_union === true,
    {
      old_nominal_avg: s.old_nominal_with_whitespace?.avg_coverage_percentage,
      after_compact_min: s.after?.compact_coverage_min_percentage,
      after_nominal_min: s.after?.nominal_coverage_min_percentage,
      overlap_docs: s.after?.overlap_documents,
      overlap_excess_chars: s.after?.overlap_excess_chars,
      naive_exceed_100_docs: s.after?.documents_where_naive_chunk_sum_would_exceed_100,
      note: 'Nominal after min is below 100% only because newlines/whitespace are collapsed; compact content coverage is 100%.',
    });
  check('coverage.boilerplate_explicit', s.consistency_checks?.boilerplate_removed_explicitly === true && s.normalized_source_chars?.removed_boilerplate_chars > 0);
  check('coverage.audit_matches_snapshot', s.consistency_checks?.audit_and_snapshot_match_recomputation === true && s.all_checks_pass === true);
} catch (err) {
  check('coverage.artifact_readable', false, { error: String(err?.message || err) });
}

// ---- 2) Embedding token coverage artifact ----
try {
  const tok = await readArtifact('phase9-embedding-token-coverage.json');
  const s = tok.summary;
  check('embedding_token.all_chunks_within_e5_limit',
    s.all_within_limit === true && s.chunks_over_limit === 0 && s.max_input_tokens <= s.max_tokens_limit,
    {
      chunks_checked: s.chunks_checked, max_input_tokens: s.max_input_tokens, limit: s.max_tokens_limit,
      max_chunk_only_tokens: s.max_chunk_only_tokens,
      per_locale_max: Object.fromEntries(Object.entries(s.per_locale || {}).map(([l, v]) => [l, v.max_tokens])),
      per_locale_chunks: Object.fromEntries(Object.entries(s.per_locale || {}).map(([l, v]) => [l, v.chunks])),
    });
  check('embedding_token.ten_locales_covered', Object.keys(s.per_locale || {}).length === 10);
} catch (err) {
  check('embedding_token.artifact_readable', false, { error: String(err?.message || err) });
}

// ---- 3) Snapshot retention simulation (bounded progressive-migration disk) ----
try {
  const bench = await readArtifact('phase9-full-coverage-resource-benchmark.json');
  const newSnapshotMb = bench.proposed?.dataset?.base_snapshot_mb || 313.91;
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-predeploy-ret-'));
  try {
    const snapshotsDir = path.join(tmp, 'snapshots');
    await mkdir(snapshotsDir, { recursive: true });
    for (const name of ['phase2-full-v1', 'phase3-full-v1', 'phase4-full-v1']) {
      await mkdir(path.join(snapshotsDir, name), { recursive: true });
      await writeFile(path.join(snapshotsDir, name, 'manifest.json'), JSON.stringify({ index_version: name }));
    }
    let maxKeptLive = 0;
    let allProtectedKept = true;
    const keep = 5;
    for (let i = 0; i < 70; i++) {
      const name = `live-20270102T${String(i).padStart(2, '0')}0000Z`;
      const dir = path.join(snapshotsDir, name);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ index_version: name }));
      const activeName = name;
      const lastGoodName = i > 0 ? `live-20270102T${String(i - 1).padStart(2, '0')}0000Z` : name;
      const res = await pruneSnapshots({
        indexRoot: tmp, keep,
        protectedNames: ['phase2-full-v1', 'phase3-full-v1', 'phase4-full-v1'],
        activeName, lastGoodName,
      });
      const entries = (await readdir(snapshotsDir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
      const liveKept = entries.filter((n) => n.startsWith('live-')).length;
      maxKeptLive = Math.max(maxKeptLive, liveKept);
      if (!entries.includes(activeName) || !entries.includes(lastGoodName)
        || !entries.includes('phase2-full-v1') || !entries.includes('phase3-full-v1') || !entries.includes('phase4-full-v1')) {
        allProtectedKept = false;
      }
      if (res.removed.length > 5 && i < 3) { /* early growth bounded by keep+2 */ }
    }
    check('retention.bounded_live_snapshots_and_protected_kept', maxKeptLive <= keep + 2 && allProtectedKept, {
      keep_non_protected_live: keep,
      max_live_snapshots_kept: maxKeptLive,
      protected_bases_always_kept: allProtectedKept,
      simulated_migration_runs: 70,
      max_live_disk_mb_estimate: Number((maxKeptLive * newSnapshotMb).toFixed(2)),
      note: 'ACTIVE and LAST_GOOD are always protected in addition to retained live snapshots; old live snapshots beyond keep are pruned each activation; stale temp dirs are removed.',
    });
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
  }
} catch (err) {
  check('retention.simulation_ok', false, { error: String(err?.message || err) });
}

// ---- 4) Migration loop protection & progressive batch cap ----
try {
  const legacy = { status: 'published', chunks: [{ text: 'x' }] };
  const currentTruncated = { status: 'published', chunking_version: CURRENT_CHUNKING_VERSION, chunk_truncated: true, truncation_reason: 'max_chunks_safety_limit', coverage_percentage: 80, chunks: [{ text: 'x' }] };
  const currentIncomplete = { status: 'published', chunking_version: CURRENT_CHUNKING_VERSION, coverage_percentage: 50, chunks: [{ text: 'x' }] };
  const currentEmpty = { status: 'published', chunking_version: CURRENT_CHUNKING_VERSION, chunks: [] };
  const legacyRecOver = { status: 'unavailable' };
  check('migration.loop_protection',
    needsChunkingUpgrade(legacy) === true
    && needsChunkingUpgrade(currentTruncated) === false
    && needsChunkingUpgrade(currentIncomplete) === false
    && needsChunkingUpgrade(currentEmpty) === false
    && needsChunkingUpgrade(legacyRecOver) === false,
    { legacy_needs_upgrade: true, current_version_permanent_issues_not_requeued: true });

  const now = new Date('2027-01-02T12:00:00Z');
  const entries = [];
  const records = new Map();
  for (let i = 0; i < 350; i++) {
    const slug = `legacy-${String(i).padStart(3, '0')}`;
    const entry = { document_id: `article:en:${slug}`, source_type: 'article', source_id: slug, translation_group_id: `article:${slug}`, locale: 'en', url: `https://dmdwarrior.com/${slug}/`, lastmod: '2026-12-01T00:00:00+00:00', sitemap: 'post-sitemap1.xml' };
    entries.push(entry);
    records.set(entry.document_id, { document_id: entry.document_id, source_type: 'article', locale: 'en', url: entry.url, status: 'published', title: slug, description: 'x', source_lastmod: entry.lastmod, last_verified_at: now.toISOString(), last_fetched_at: now.toISOString(), content_hash: 'h', chunks: [{ text: 'x' }] });
  }
  const newEntry = { document_id: 'article:en:new-content', source_type: 'article', source_id: 'new-content', translation_group_id: 'article:new-content', locale: 'en', url: 'https://dmdwarrior.com/new-content/', lastmod: '2027-01-02T00:00:00+00:00', sitemap: 'post-sitemap1.xml' };
  entries.push(newEntry);
  const plan = planIndexJob({ inventory: { entries }, records, mode: 'incremental', limit: 300, now, reconcileAfterHours: 0 });
  const excRecords = new Map([
    ['ok', { document_id: 'ok', status: 'published', chunking_version: CURRENT_CHUNKING_VERSION, coverage_percentage: 100, chunk_truncated: false, chunks: [{ text: 'x' }] }],
    ['trunc', { document_id: 'trunc', status: 'published', chunking_version: CURRENT_CHUNKING_VERSION, coverage_percentage: 80, chunk_truncated: true, truncation_reason: 'max_chunks_safety_limit', chunks: [{ text: 'x' }] }],
    ['low', { document_id: 'low', status: 'published', chunking_version: CURRENT_CHUNKING_VERSION, coverage_percentage: 90, chunk_truncated: false, chunks: [{ text: 'x' }] }],
    ['empty', { document_id: 'empty', status: 'published', chunking_version: CURRENT_CHUNKING_VERSION, coverage_percentage: 100, chunks: [] }],
  ]);
  const progress = computeMigrationProgress({ records: excRecords, now, migrationMaxPages: 300 });
  check('migration.coverage_exceptions_visible_and_not_counted_migrated',
    progress.migrated_documents === 1 && progress.coverage_exception_documents === 3
    && progress.unresolved_documents === 3 && progress.truncated_documents === 1
    && progress.coverage_exceptions.some((e) => e.document_id === 'trunc' && e.truncation_reason === 'max_chunks_safety_limit')
    && progress.coverage_gate_ready === false,
    {
      migrated_documents: progress.migrated_documents,
      coverage_exception_documents: progress.coverage_exception_documents,
      coverage_exceptions: progress.coverage_exceptions,
    });
  check('migration.batch_limit_300_respects_total_limit_and_new_content_first',
    plan.summary.migration_batch_limit === 300
    && plan.executed.length === 300
    && plan.executed[0].action === 'add'
    && plan.executed.filter((a) => a.reason === 'chunking_version_upgrade').length === 299
    && plan.deferred.length === 51, {
      executed: plan.executed.length, migration_executed: plan.executed.filter((a) => a.reason === 'chunking_version_upgrade').length,
      deferred: plan.deferred.length, batch_limit: plan.summary.migration_batch_limit,
    });
} catch (err) {
  check('migration.checks_ran', false, { error: String(err?.message || err) });
}

// ---- 5) Transient vs permanent fetch error handling ----
try {
  const now = new Date('2027-01-02T12:00:00Z');
  const makeEntry = (slug) => ({ document_id: `article:en:${slug}`, source_type: 'article', source_id: slug, translation_group_id: `article:${slug}`, locale: 'en', url: `https://dmdwarrior.com/${slug}/`, lastmod: '2026-12-01T00:00:00+00:00' });
  const entries = [makeEntry('permanent-404'), makeEntry('transient-503'), makeEntry('blocked-403')];
  const records = new Map(entries.map((entry) => [entry.document_id, {
    document_id: entry.document_id, source_type: 'article', source_id: entry.source_id, locale: 'en', url: entry.url,
    status: 'published', title: entry.source_id, description: 'x', source_lastmod: entry.lastmod,
    last_verified_at: now.toISOString(), last_fetched_at: now.toISOString(), content_hash: 'legacy', chunks: [{ text: 'legacy' }],
  }]));
  const outcomes = new Map([
    [entries[0].url, { outcome: 'removed', status: 404, finalUrl: entries[0].url }],
    [entries[1].url, { outcome: 'transient', status: 503, error: 'upstream_503' }],
    [entries[2].url, { outcome: 'blocked', status: 403, finalUrl: entries[2].url }],
  ]);
  const store = {
    async loadMap() { return new Map(records); },
    async write(rec) { records.set(rec.document_id, rec); },
  };
  const result = await runIndexJob({
    inventory: { entries }, store, pageFetcher: async (url) => outcomes.get(url),
    mode: 'incremental', now: () => now, concurrency: 1, migrationMaxPages: 300,
    maxMigrationBlockedFailures: 5, jobId: 'predeploy-errors',
  });
  const after404 = records.get(entries[0].document_id);
  const after503 = records.get(entries[1].document_id);
  const after403 = records.get(entries[2].document_id);
  check('errors.transient_and_permanent_separated',
    after404?.status === 'unavailable' && after404?.unavailable_reason === 'http_404'
    && after503?.status === 'published' && after503?.chunking_version === undefined
    && after403?.status === 'published' && after403?.chunking_version === undefined
    && result.counters.failed_transient === 1 && result.counters.failed_blocked === 1
    && result.counters.removed === 1 && result.migration_halted === false, {
      counters: result.counters,
      permanent_404_marked_unavailable: after404?.status === 'unavailable',
      transient_503_kept_published: after503?.status === 'published',
      blocked_403_kept_published: after403?.status === 'published',
    });
} catch (err) {
  check('errors.checks_ran', false, { error: String(err?.message || err) });
}

// ---- 6) Regulatory taxonomy & ambiguity guard ----
try {
  const aliases = ['AGAMREE', 'vamorolone'];
  const docBase = { source_type: 'article', locale: 'en', title: 'AGAMREE update', description: 'Regulatory update about AGAMREE.', modified_at: '2027-01-01T00:00:00Z' };
  const evalQ = (query, chunks, title = null) => evaluateDocumentContext({
    doc: { ...docBase, ...(title ? { title } : {}) }, chunkTexts: chunks,
    queryContext: analyzeQueryContext(query, 'en'), aliases, locale: 'en',
  });
  const assessment = ['The European Medicines Agency (EMA) has completed its assessment of AGAMREE.'];
  const chmp = ['The CHMP has recommended granting a conditional marketing authorisation for AGAMREE.'];
  const ec = ['The European Commission (EC) has granted a conditional marketing authorization for AGAMREE.'];
  const ambiguous = ['Swissmedic has approved AGAMREE based on assessment results from the European Medicines Agency.'];
  check('regulatory.ema_assessment_not_approval',
    evalQ('AGAMREE EMA approval', assessment).ok === false
    && evalQ('AGAMREE EMA assessment', assessment).ok === true, {});
  check('regulatory.chmp_opinion_not_ec_final_and_ec_final_is_final',
    evalQ('AGAMREE EC approval', chmp).ok === false
    && evalQ('AGAMREE EMA approval', chmp).ok === true
    && evalQ('AGAMREE EC approval', ec).ok === true
    && evalQ('AGAMREE EMA approval', ec).ok === false, {});
  check('regulatory.ambiguous_agency_attribution_not_promoted',
    evalQ('AGAMREE EMA approval', ambiguous).ok === false
    && evalQ('AGAMREE Swissmedic approval', ambiguous).ok === true, {});
} catch (err) {
  check('regulatory.checks_ran', false, { error: String(err?.message || err) });
}

// ---- 7) no_results wording scope in all 10 locales ----
try {
  const results = {};
  let allOk = true;
  for (const locale of SUPPORTED_LOCALES) {
    const data = JSON.parse(await readFile(path.join(ROOT, 'web', 'ui', 'locales', `${locale}.json`), 'utf8'));
    const titleOk = /DMDWarrior/.test(data.noResultsTitle || '');
    const assistantOk = /DMDWarrior/.test(data.assistantNoResults || '');
    results[locale] = { titleOk, assistantOk, noResultsTitle: data.noResultsTitle };
    if (!titleOk || !assistantOk) allOk = false;
  }
  check('no_results.wording_scoped_to_dmdwarrior', allOk, { locales: results });
} catch (err) {
  check('no_results.checks_ran', false, { error: String(err?.message || err) });
}

// ---- 8) Hostinger account disk quota verification (product-owner hPanel evidence) ----
try {
  const baseline = JSON.parse(await readFile(path.join(ARTIFACTS, 'phase9-gate9-pre-deploy-baseline.json'), 'utf8'));
  const q = baseline.accountDiskQuota || {};
  const peakMb = baseline.storageRequirementEstimate?.total_peak_estimate_mb;
  const availableMb = Number(q.availableDiskSpaceGb) * 1024;
  check('disk_quota.verified_and_sufficient',
    q.verified === true
    && /product-owner-provided Hostinger hPanel evidence/i.test(String(q.source || ''))
    && q.totalQuotaGb === 250
    && q.currentDiskUsageGb === 8.79
    && q.availableDiskSpaceGb === 241.21
    && q.totalInodeLimit === 3000000
    && q.usedInodes === 152021
    && q.availableInodes === 2847979
    && Number.isFinite(peakMb) && peakMb > 0
    && availableMb > peakMb
    && baseline.deployPreconditions?.accountQuotaVerified === true,
    {
      source: q.source,
      totalQuotaGb: q.totalQuotaGb,
      currentDiskUsageGb: q.currentDiskUsageGb,
      availableDiskSpaceGb: q.availableDiskSpaceGb,
      totalInodeLimit: q.totalInodeLimit,
      usedInodes: q.usedInodes,
      availableInodes: q.availableInodes,
      estimated_ai_peak_storage_mb: peakMb,
      available_minus_peak_mb: Number.isFinite(peakMb) ? Number((availableMb - peakMb).toFixed(2)) : null,
    });
} catch (err) {
  check('disk_quota.checks_ran', false, { error: String(err?.message || err) });
}

const failed = checks.filter((c) => !c.ok);
const artifact = {
  generatedAt: new Date().toISOString(),
  scope: 'Phase 9 final pre-deployment safety checks (local, offline)',
  summary: { checks: checks.length, passed: checks.length - failed.length, failed: failed.length, allPass: failed.length === 0 },
  checks,
  failed,
};
await mkdir(ARTIFACTS, { recursive: true });
await writeFile(outPath, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ out: outPath, summary: artifact.summary, failed }, null, 2));
if (failed.length > 0) process.exitCode = 1;
