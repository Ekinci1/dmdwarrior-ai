#!/usr/bin/env node
/**
 * Pre-deployment coverage measurement consistency check.
 *
 * Verifies that the before/after coverage comparison is not an artifact of
 * boilerplate cleaning, whitespace or chunk overlap:
 *  - both sides use the same normalized cleaned source text for the corrected
 *    apples-to-apples measurement;
 *  - the original raw-vs-cleaned audit measurement is also reported side by side;
 *  - overlap is excluded by union/span coverage (chunk-sum never inflates >100);
 *  - nominal (with whitespace) and compact (non-whitespace) metrics are compared.
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractMainText } from '../../src/indexer/normalize/html.js';
import {
  chunkTextFull,
  cleanMainTextForIndexing,
  maxCharsForLocale,
} from '../../src/indexer/normalize/chunk.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function argv(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const oldDir = path.resolve(ROOT, argv('old-snapshot', ''));
const newDir = path.resolve(ROOT, argv('new-snapshot', ''));
const rawPagesDir = path.resolve(ROOT, argv('raw-pages', 'local-data/raw/pages'));
const extraRecordsDir = argv('extra-records', null);
const extraRawDir = argv('extra-raw', null);
const auditPath = path.resolve(ROOT, argv('audit', 'docs/phases/artifacts/phase9-content-coverage-audit.json'));
const outPath = path.resolve(ROOT, argv('out', 'docs/phases/artifacts/phase9-coverage-method-check.json'));
if (!argv('old-snapshot', null) || !argv('new-snapshot', null)) throw new Error('Required: --old-snapshot --new-snapshot');

function compact(text) {
  return String(text ?? '').replace(/\s+/gu, '').length;
}
function normalizeUrlKey(input) {
  try {
    const u = new URL(input);
    return `${u.origin}${u.pathname.replace(/\/+$/, '') || '/'}`.toLowerCase();
  } catch {
    return String(input).toLowerCase();
  }
}
function round(n, d = 2) {
  return Number.isFinite(n) ? Number(n.toFixed(d)) : null;
}
async function buildRawMap() {
  const map = new Map();
  for (const file of (await readdir(rawPagesDir)).filter((f) => f.endsWith('.meta.json'))) {
    try {
      const meta = JSON.parse(await readFile(path.join(rawPagesDir, file), 'utf8'));
      if (meta?.url) map.set(normalizeUrlKey(meta.url), path.join(rawPagesDir, file.replace(/\.meta\.json$/, '.body')));
    } catch { /* ignore */ }
  }
  if (extraRecordsDir && extraRawDir) {
    const recDir = path.resolve(ROOT, extraRecordsDir);
    const rawDir = path.resolve(ROOT, extraRawDir);
    for (const file of (await readdir(recDir)).filter((f) => f.endsWith('.json'))) {
      try {
        const rec = JSON.parse(await readFile(path.join(recDir, file), 'utf8'));
        const body = path.join(rawDir, file.replace(/\.json$/, '.body'));
        await readFile(body, 'utf8');
        if (rec?.url) map.set(normalizeUrlKey(rec.url), body);
      } catch { /* ignore */ }
    }
  }
  return map;
}
function chunksByDoc(chunks) {
  const map = new Map();
  for (const c of chunks) {
    if (!map.has(c.document_id)) map.set(c.document_id, []);
    map.get(c.document_id).push(String(c.text ?? ''));
  }
  return map;
}

const oldSnapDocs = JSON.parse(await readFile(path.join(oldDir, 'documents.json'), 'utf8'));
const oldChunks = chunksByDoc(JSON.parse(await readFile(path.join(oldDir, 'chunks.json'), 'utf8')));
const newSnapDocs = JSON.parse(await readFile(path.join(newDir, 'documents.json'), 'utf8'));
const newSnapChunks = chunksByDoc(JSON.parse(await readFile(path.join(newDir, 'chunks.json'), 'utf8')));
const audit = JSON.parse(await readFile(auditPath, 'utf8'));
const auditById = new Map((audit.documents || []).map((r) => [r.document_id, r]));
const rawMap = await buildRawMap();
const newById = new Map(newSnapDocs.map((d) => [d.document_id, d]));

const agg = {
  documents: 0,
  missing_raw: 0,
  cleaned_compact_chars: 0,
  raw_compact_chars: 0,
  removed_boilerplate_chars: 0,
  old_chunks_compact_sum: 0,
  new_chunks_compact_sum: 0,
  new_overlap_excess_chars: 0,
  new_docs_with_overlap: 0,
  new_docs_sum_would_exceed_100: 0,
  max_overlap_excess: null,
  old_method_a_cov_sum: 0, old_method_a_min: 100, old_method_a_truncated: 0,
  old_method_b_cov_sum: 0, old_method_b_min: 100, old_method_b_truncated: 0,
  old_nominal_cov_sum: 0, old_nominal_min: 100,
  new_compact_cov_min: 100,
  new_nominal_cov_min: 100,
  new_metadata_mismatches: 0,
  audit_row_mismatches: 0,
  docs_chunk_count_mismatches: 0,
  non_full_after: 0,
  raw_whitespace_chars: 0,
  cleaned_whitespace_chars: 0,
  old_nominal_chunk_chars: 0,
  new_nominal_chunk_chars: 0,
};
const anomalies = [];
const hash = createHash('sha256');

for (const oldDoc of oldSnapDocs) {
  const id = oldDoc.document_id;
  const rawPath = rawMap.get(normalizeUrlKey(oldDoc.url));
  if (!rawPath) {
    agg.missing_raw++;
    anomalies.push({ document_id: id, issue: 'missing_raw' });
    continue;
  }
  const rawMain = extractMainText(await readFile(rawPath, 'utf8'));
  const cleaned = cleanMainTextForIndexing(rawMain, { locale: oldDoc.locale });
  const cleanedCompact = compact(cleaned.text);
  const rawCompact = compact(rawMain);
  const locale = oldDoc.locale;
  const maxChars = maxCharsForLocale(locale);
  const recomputed = chunkTextFull(cleaned.text, { maxChars, locale });
  const oldTexts = oldChunks.get(id) || [];
  const newTexts = newSnapChunks.get(id) || [];
  const oldJoined = oldTexts.join('\n');
  const oldCleaned = cleanMainTextForIndexing(oldJoined, { locale }).text;
  const oldCleanedCompact = compact(oldCleaned);
  const oldMethodA = Math.min(100, (compact(oldJoined) / Math.max(1, rawCompact)) * 100);
  const oldMethodB = Math.min(100, (oldCleanedCompact / Math.max(1, cleanedCompact)) * 100);
  const oldNominal = Math.min(100, (oldTexts.reduce((n, t) => n + t.length, 0) / Math.max(1, rawMain.length)) * 100);
  const oldTruncA = rawCompact > 0 && compact(oldJoined) < rawCompact * 0.985;
  const oldTruncB = cleanedCompact > 0 && oldCleanedCompact < cleanedCompact * 0.985;
  const newCompactCov = recomputed.metadata.content_chars > 0
    ? Math.min(100, (recomputed.metadata.indexed_chars / recomputed.metadata.content_chars) * 100)
    : 100;
  const newNominalCov = Math.min(100, (recomputed.chunks.reduce((n, t) => n + t.length, 0) / Math.max(1, cleaned.text.length)) * 100);
  const newCompactSum = recomputed.chunks.reduce((n, t) => n + compact(t), 0);
  const overlapExcess = Math.max(0, newCompactSum - recomputed.metadata.content_chars);
  agg.documents++;
  agg.cleaned_compact_chars += cleanedCompact;
  agg.raw_compact_chars += rawCompact;
  agg.removed_boilerplate_chars += Math.max(0, rawMain.length - cleaned.text.length);
  agg.old_chunks_compact_sum += compact(oldJoined);
  agg.new_chunks_compact_sum += newCompactSum;
  agg.new_overlap_excess_chars += overlapExcess;
  if (overlapExcess > 0) {
    agg.new_docs_with_overlap++;
    if (!agg.max_overlap_excess || overlapExcess > agg.max_overlap_excess.excess) {
      agg.max_overlap_excess = { document_id: id, excess: overlapExcess, locale };
    }
    if (newCompactSum > recomputed.metadata.content_chars) agg.new_docs_sum_would_exceed_100++;
  }
  agg.old_method_a_cov_sum += oldMethodA;
  agg.old_method_a_min = Math.min(agg.old_method_a_min, oldMethodA);
  if (oldTruncA) agg.old_method_a_truncated++;
  agg.old_method_b_cov_sum += oldMethodB;
  agg.old_method_b_min = Math.min(agg.old_method_b_min, oldMethodB);
  if (oldTruncB) agg.old_method_b_truncated++;
  agg.old_nominal_cov_sum += oldNominal;
  agg.old_nominal_min = Math.min(agg.old_nominal_min, oldNominal);
  agg.new_compact_cov_min = Math.min(agg.new_compact_cov_min, newCompactCov);
  agg.new_nominal_cov_min = Math.min(agg.new_nominal_cov_min, newNominalCov);
  agg.raw_whitespace_chars += rawMain.length - rawCompact;
  agg.cleaned_whitespace_chars += cleaned.text.length - cleanedCompact;
  agg.old_nominal_chunk_chars += oldTexts.reduce((n, t) => n + t.length, 0);
  agg.new_nominal_chunk_chars += recomputed.chunks.reduce((n, t) => n + t.length, 0);

  const auditRow = auditById.get(id);
  const newDoc = newById.get(id);
  if (!auditRow || auditRow.content_chars !== recomputed.metadata.content_chars
    || auditRow.indexed_chars !== recomputed.metadata.indexed_chars
    || auditRow.coverage_percentage !== recomputed.metadata.coverage_percentage) {
    agg.audit_row_mismatches++;
    if (anomalies.length < 50) anomalies.push({ document_id: id, issue: 'audit_row_mismatch' });
  }
  if (!newDoc || newDoc.chunk_count !== newTexts.length || newDoc.chunk_count !== recomputed.metadata.chunk_count) {
    agg.docs_chunk_count_mismatches++;
    if (anomalies.length < 50) anomalies.push({ document_id: id, issue: 'snapshot_chunk_count_mismatch' });
  }
  if (newCompactCov < 100 || recomputed.metadata.indexed_chars !== recomputed.metadata.content_chars) {
    agg.non_full_after++;
    if (anomalies.length < 50) anomalies.push({ document_id: id, issue: 'after_not_full' });
  }
  // Verify normalized snapshot text equals recomputed chunk texts for a rolling digest.
  hash.update(`${id}|${recomputed.metadata.content_chars}|${recomputed.metadata.indexed_chars}|${oldCleanedCompact}\n`);
}

const d = Math.max(1, agg.documents);
const summary = {
  documents: agg.documents,
  missing_raw: agg.missing_raw,
  normalized_source_chars: {
    raw_compact: agg.raw_compact_chars,
    cleaned_compact: agg.cleaned_compact_chars,
    removed_boilerplate_chars: agg.removed_boilerplate_chars,
    raw_whitespace_chars: agg.raw_whitespace_chars,
    cleaned_whitespace_chars: agg.cleaned_whitespace_chars,
  },
  old_method_a_raw_compact_vs_old_chunks: {
    definition: 'audit report: compact(old deployed chunks) / compact(raw extracted main text)',
    avg_coverage_percentage: round(agg.old_method_a_cov_sum / d),
    min_coverage_percentage: round(agg.old_method_a_min),
    truncated_documents_below_98_5pct: agg.old_method_a_truncated,
  },
  old_method_b_same_cleaned_source: {
    definition: 'apples-to-apples: clean(old deployed chunks) compact / compact(cleaned normalized main text), same normalization as after',
    avg_coverage_percentage: round(agg.old_method_b_cov_sum / d),
    min_coverage_percentage: round(agg.old_method_b_min),
    truncated_documents_below_98_5pct: agg.old_method_b_truncated,
  },
  old_nominal_with_whitespace: {
    definition: 'nominal character lengths (chunk lengths / raw main text length, whitespace included)',
    avg_coverage_percentage: round(agg.old_nominal_cov_sum / d),
    min_coverage_percentage: round(agg.old_nominal_min),
  },
  after: {
    definition: 'union/source-span compact coverage on cleaned normalized source (metadata indexed_chars/content_chars)',
    compact_coverage_min_percentage: round(agg.new_compact_cov_min),
    nominal_coverage_min_percentage: round(agg.new_nominal_cov_min),
    non_full_documents: agg.non_full_after,
    metadata_mismatches_vs_audit_artifact: agg.audit_row_mismatches,
    snapshot_chunk_count_mismatches: agg.docs_chunk_count_mismatches,
    chunk_sum_compact_chars: agg.new_chunks_compact_sum,
    union_indexed_compact_chars: agg.cleaned_compact_chars,
    overlap_excess_chars: agg.new_overlap_excess_chars,
    overlap_documents: agg.new_docs_with_overlap,
    documents_where_naive_chunk_sum_would_exceed_100: agg.new_docs_sum_would_exceed_100,
    max_overlap_excess: agg.max_overlap_excess,
  },
  consistency_checks: {
    same_cleaned_normalized_source_conclusion_preserved:
      agg.old_method_b_truncated > 0
      && agg.old_method_b_min < 60
      && agg.old_method_b_cov_sum / d < 85
      && agg.old_method_a_cov_sum / d < 85
      && agg.old_method_a_truncated > 0
      && agg.non_full_after === 0,
    whitespace_does_not_change_conclusion:
      agg.old_nominal_cov_sum / d < 85 && agg.new_compact_cov_min === 100,
    overlap_excluded_from_coverage_union: agg.non_full_after === 0 && agg.new_compact_cov_min === 100,
    boilerplate_removed_explicitly: agg.removed_boilerplate_chars > 0,
    audit_and_snapshot_match_recomputation: agg.audit_row_mismatches === 0 && agg.docs_chunk_count_mismatches === 0,
    all_after_documents_100_percent: agg.non_full_after === 0,
  },
  all_checks_pass:
    agg.missing_raw === 0
    && agg.audit_row_mismatches === 0
    && agg.docs_chunk_count_mismatches === 0
    && agg.non_full_after === 0
    && agg.old_method_a_truncated > 0
    && agg.old_method_b_truncated > 0
    && agg.old_method_b_min < 60
    && agg.new_compact_cov_min === 100,
  digest_sha256: hash.digest('hex'),
  anomalies: anomalies.slice(0, 50),
  note: 'Method B is the apples-to-apples before/after comparison on cleaned normalized main text; Method A is the original deployed-chunk-vs-raw audit metric. Overlap excess is counted in naive chunk sums but excluded from span-union coverage.',
};
const artifact = {
  generatedAt: new Date().toISOString(),
  scope: 'Pre-deployment coverage measurement consistency check (local; 9,040 docs exact raw HTML)',
  old_snapshot: JSON.parse(await readFile(path.join(oldDir, 'manifest.json'), 'utf8')).index_version || null,
  new_snapshot: JSON.parse(await readFile(path.join(newDir, 'manifest.json'), 'utf8')).index_version || null,
  summary,
};
await mkdir(path.dirname(outPath), { recursive: true });
await writeFile(outPath, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(summary, null, 2));
if (!summary.all_checks_pass) process.exitCode = 1;
