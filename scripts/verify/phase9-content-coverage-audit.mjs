#!/usr/bin/env node
/**
 * Phase 9 full-content coverage audit (offline, local).
 *
 * Audits every published document in a snapshot against cached raw HTML:
 *  - before: actual deployed chunks vs extracted main text
 *  - after: cleaned main text + adaptive full-content chunking (chunkTextFull)
 *  - per locale/source metrics, exact truncation/coverage reporting, resource
 *    and embedding-reuse estimates.
 *
 * The audit never fetches the network; pass a production snapshot copy and a
 * local raw HTML cache. Usage:
 *   node scripts/verify/phase9-content-coverage-audit.mjs \
 *     --snapshot <snapshot-dir> --raw-pages local-data/raw/pages \
 *     [--extra-records <dir> --extra-raw <dir>] --out docs/phases/artifacts/...
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractMainText } from '../../src/indexer/normalize/html.js';
import {
  CHUNKING_VERSION,
  DEFAULT_MAX_CHARS,
  DEFAULT_MAX_CHUNKS_SAFETY,
  DEFAULT_OVERLAP_CHARS,
  ZH_MAX_CHARS,
  chunkTextFull,
  cleanMainTextForIndexing,
  maxCharsForLocale,
} from '../../src/indexer/normalize/chunk.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
function normalizeUrlKey(input) {
  try {
    const u = new URL(input);
    return `${u.origin}${u.pathname.replace(/\/+$/, '') || '/'}`.toLowerCase();
  } catch {
    return String(input).toLowerCase();
  }
}
function compact(text) {
  return String(text ?? '').replace(/\s+/gu, '').length;
}
function utf8Bytes(text) {
  return Buffer.byteLength(String(text ?? ''), 'utf8');
}
function pct(part, total) {
  return total > 0 ? Number(((part / total) * 100).toFixed(2)) : 100;
}
function round(value, digits = 2) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

async function loadRawPageIndex(rawPagesDir, extraRecordsDir, extraRawDir) {
  const byUrl = new Map();
  let metas;
  try {
    metas = (await readdir(rawPagesDir)).filter((f) => f.endsWith('.meta.json'));
  } catch { metas = []; }
  for (const file of metas) {
    try {
      const meta = JSON.parse(await readFile(path.join(rawPagesDir, file), 'utf8'));
      if (!meta?.url) continue;
      byUrl.set(normalizeUrlKey(meta.url), path.join(rawPagesDir, file.replace(/\.meta\.json$/, '.body')));
    } catch { /* ignore corrupt meta */ }
  }
  let extra = 0;
  if (extraRecordsDir && extraRawDir) {
    let files;
    try { files = (await readdir(extraRecordsDir)).filter((f) => f.endsWith('.json')); } catch { files = []; }
    for (const file of files) {
      try {
        const rec = JSON.parse(await readFile(path.join(extraRecordsDir, file), 'utf8'));
        const body = path.join(extraRawDir, file.replace(/\.json$/, '.body'));
        await readFile(body, 'utf8');
        if (rec?.url) {
          byUrl.set(normalizeUrlKey(rec.url), body);
          extra++;
        }
      } catch { /* ignore missing extra raw */ }
    }
  }
  return { byUrl, metaCount: metas.length, extraCount: extra };
}

function emptyCell(locale, type) {
  return {
    locale, type, documents: 0, exact_raw_html: 0, estimated_no_raw: 0,
    before: {
      chunks: 0, chunk_text_chars: 0, chunk_text_bytes_utf8: 0, main_chars_raw: 0,
      indexed_chars_compact: 0, uncovered_chars_compact: 0,
      fully_indexed_docs: 0, partially_indexed_docs: 0,
      coverage_compact_avg: null, coverage_compact_min: 100, coverage_compact_sum: 0,
      truncated_docs: 0, cap5_reached_docs: 0,
    },
    after: {
      chunks: 0, main_chars_cleaned: 0, raw_main_chars: 0, removed_boilerplate_chars: 0,
      content_chars: 0, indexed_chars: 0, uncovered_chars: 0,
      fully_indexed_docs: 0, partially_indexed_docs: 0,
      chunk_text_chars: 0, chunk_text_bytes_utf8: 0,
      coverage_avg: 0, coverage_min: 100, coverage_sum: 0, full_coverage_docs: 0,
      truncated_docs: 0, max_chunks_document: 0, max_chunks_document_id: null,
      full_text_storage_json_bytes: 0,
    },
    embedding: { new_chunks: 0, reused_chunks: 0, new_chunks_without_title_reuse: 0 },
  };
}

async function main() {
  const snapshotDir = path.resolve(ROOT, arg('snapshot', ''));
  const rawPagesDir = path.resolve(ROOT, arg('raw-pages', 'local-data/raw/pages'));
  const extraRecordsDir = arg('extra-records', null);
  const extraRawDir = arg('extra-raw', null);
  const outPath = path.resolve(ROOT, arg('out', 'docs/phases/artifacts/phase9-content-coverage-audit.json'));
  if (!arg('snapshot', null)) throw new Error('--snapshot <dir> is required');
  const started = Date.now();

  const manifest = JSON.parse(await readFile(path.join(snapshotDir, 'manifest.json'), 'utf8'));
  const documents = JSON.parse(await readFile(path.join(snapshotDir, 'documents.json'), 'utf8'));
  const chunks = JSON.parse(await readFile(path.join(snapshotDir, 'chunks.json'), 'utf8'));
  const chunkByDoc = new Map();
  for (const chunk of chunks) {
    if (!chunkByDoc.has(chunk.document_id)) chunkByDoc.set(chunk.document_id, []);
    chunkByDoc.get(chunk.document_id).push(chunk.text || '');
  }
  const oldEmbedKeys = new Set();
  for (const doc of documents) {
    const texts = chunkByDoc.get(doc.document_id) || [];
    for (const text of texts) oldEmbedKeys.add(createHash('sha256').update(`${doc.title}\n${text}`).digest('hex'));
  }

  const rawIndex = await loadRawPageIndex(
    rawPagesDir,
    extraRecordsDir ? path.resolve(ROOT, extraRecordsDir) : null,
    extraRawDir ? path.resolve(ROOT, extraRawDir) : null,
  );

  const cells = new Map();
  const perLocale = new Map();
  const perType = new Map();
  const documentRows = [];
  const anomalies = [];
  const missingRaw = [];
  const auditHash = createHash('sha256');
  let totalNewChunks = 0;
  let totalOldChunks = 0;
  let totalNewEmbedKeys = 0;
  let totalReusedEmbedKeys = 0;
  let maxAfterChunksDoc = null;
  let maxAfterChunks = 0;
  let totalChunkTextBytesOld = 0;
  let totalChunkTextBytesNew = 0;
  let totalChunkTextCharsOld = 0;
  let totalChunkTextCharsNew = 0;
  let totalBeforeIndexedCompact = 0;
  let totalBeforeUncoveredCompact = 0;
  let totalFullTextJsonBytes = 0;
  let totalRawMainChars = 0;
  let totalCleanedMainChars = 0;
  let totalContentChars = 0;
  let totalIndexedChars = 0;
  let totalRemovedBoilerplate = 0;

  for (const doc of documents) {
    const type = doc.source_type;
    const locale = doc.locale;
    const cellKey = `${locale}|${type}`;
    if (!cells.has(cellKey)) cells.set(cellKey, emptyCell(locale, type));
    if (!perLocale.has(locale)) perLocale.set(locale, { locale, documents: 0, before: { chunks: 0, truncated_docs: 0, cap5_reached_docs: 0, coverage_compact_sum: 0, coverage_compact_min: 100 }, after: { chunks: 0, coverage_sum: 0, coverage_min: 100, full_coverage_docs: 0, truncated_docs: 0, main_chars_cleaned: 0, raw_main_chars: 0, content_chars: 0, indexed_chars: 0 } });
    if (!perType.has(type)) perType.set(type, { type, documents: 0, before: { chunks: 0, truncated_docs: 0, cap5_reached_docs: 0, coverage_compact_sum: 0, coverage_compact_min: 100 }, after: { chunks: 0, coverage_sum: 0, coverage_min: 100, full_coverage_docs: 0, truncated_docs: 0, main_chars_cleaned: 0, raw_main_chars: 0, content_chars: 0, indexed_chars: 0 } });
    const cell = cells.get(cellKey);
    const locAgg = perLocale.get(locale);
    const typeAgg = perType.get(type);
    cell.documents++; locAgg.documents++; typeAgg.documents++;

    const oldTexts = chunkByDoc.get(doc.document_id) || [];
    const oldChunkText = oldTexts.join('\n');
    const oldChunkChars = oldTexts.reduce((n, t) => n + t.length, 0);
    const oldChunkBytes = oldTexts.reduce((n, t) => n + utf8Bytes(t), 0);
    const oldChunkCount = oldTexts.length || doc.chunk_count || 0;

    const rawPath = rawIndex.byUrl.get(normalizeUrlKey(doc.url));
    let rawMain = null;
    if (rawPath) {
      try { rawMain = extractMainText(await readFile(rawPath, 'utf8')); } catch { rawMain = null; }
    }

    if (rawMain === null) {
      missingRaw.push(doc.document_id);
      cell.estimated_no_raw++;
      // Insufficient raw text: retain deployed chunk metrics only and mark
      // after metrics as estimated/unavailable rather than inventing coverage.
      cell.before.chunks += oldChunkCount;
      cell.before.chunk_text_chars += oldChunkChars;
      cell.before.chunk_text_bytes_utf8 += oldChunkBytes;
      cell.before.cap5_reached_docs += oldChunkCount >= 5 ? 1 : 0;
      locAgg.before.chunks += oldChunkCount; typeAgg.before.chunks += oldChunkCount;
      totalOldChunks += oldChunkCount;
      totalChunkTextCharsOld += oldChunkChars;
      totalChunkTextBytesOld += oldChunkBytes;
      documentRows.push({
        document_id: doc.document_id, locale, type,
        exact_raw_html: false, before_chunks: oldChunkCount, old_chunk_chars: oldChunkChars,
        after_chunks: null, main_text_chars: null, coverage_percentage: null, chunk_truncated: null,
      });
      continue;
    }

    cell.exact_raw_html++;
    const maxChars = maxCharsForLocale(locale);
    const cleaned = cleanMainTextForIndexing(rawMain, { locale });
    const full = chunkTextFull(cleaned.text, { maxChars, locale });
    const meta = full.metadata;
    const newTexts = full.chunks;
    const newChunkBytes = newTexts.reduce((n, t) => n + utf8Bytes(t), 0);
    const oldCompact = compact(oldChunkText);
    const rawCompact = compact(rawMain);
    totalBeforeIndexedCompact += Math.min(oldCompact, rawCompact);
    totalBeforeUncoveredCompact += Math.max(0, rawCompact - oldCompact);
    const oldCoverage = Math.min(100, pct(oldCompact, rawCompact));
    const oldTruncated = rawCompact > 0 && oldCompact < rawCompact * 0.985;
    const newChunkSet = [];
    let newChunkKeyCount = 0;
    let reused = 0;
    for (const t of newTexts) {
      const key = createHash('sha256').update(`${doc.title}\n${t}`).digest('hex');
      newChunkSet.push(key);
      newChunkKeyCount++;
      if (oldEmbedKeys.has(key)) reused++;
    }
    const fullTextJsonBytes = utf8Bytes(JSON.stringify({ main_text: cleaned.text })) - 2;

    // ---- accumulate cell (before) ----
    cell.before.chunks += oldChunkCount;
    cell.before.chunk_text_chars += oldChunkChars;
    cell.before.chunk_text_bytes_utf8 += oldChunkBytes;
    cell.before.main_chars_raw += rawMain.length;
    cell.before.indexed_chars_compact += Math.min(oldCompact, rawCompact);
    cell.before.uncovered_chars_compact += Math.max(0, rawCompact - oldCompact);
    cell.before.coverage_compact_sum += oldCoverage;
    cell.before.coverage_compact_min = Math.min(cell.before.coverage_compact_min, oldCoverage);
    if (oldTruncated) {
      cell.before.truncated_docs++;
      cell.before.partially_indexed_docs++;
    } else {
      cell.before.fully_indexed_docs++;
    }
    if (oldChunkCount >= 5) cell.before.cap5_reached_docs++;

    // ---- accumulate cell (after) ----
    cell.after.chunks += meta.chunk_count;
    cell.after.main_chars_cleaned += meta.main_text_chars;
    cell.after.raw_main_chars += rawMain.length;
    cell.after.removed_boilerplate_chars += Math.max(0, rawMain.length - cleaned.cleaned_chars);
    cell.after.content_chars += meta.content_chars;
    cell.after.indexed_chars += meta.indexed_chars;
    cell.after.uncovered_chars += Math.max(0, meta.content_chars - meta.indexed_chars);
    cell.after.chunk_text_chars += meta.chunk_text_chars_total;
    cell.after.chunk_text_bytes_utf8 += newChunkBytes;
    cell.after.coverage_sum += meta.coverage_percentage;
    cell.after.coverage_min = Math.min(cell.after.coverage_min, meta.coverage_percentage);
    if (meta.coverage_percentage >= 100) {
      cell.after.full_coverage_docs++;
      cell.after.fully_indexed_docs++;
    } else {
      cell.after.partially_indexed_docs++;
    }
    if (meta.chunk_truncated) cell.after.truncated_docs++;
    if (meta.chunk_count > cell.after.max_chunks_document) {
      cell.after.max_chunks_document = meta.chunk_count;
      cell.after.max_chunks_document_id = doc.document_id;
    }
    cell.after.full_text_storage_json_bytes += fullTextJsonBytes;
    cell.embedding.new_chunks += newChunkKeyCount - reused;
    cell.embedding.reused_chunks += reused;

    for (const agg of [locAgg, typeAgg]) {
      agg.before.chunks += oldChunkCount;
      if (oldChunkCount >= 5) agg.before.cap5_reached_docs++;
      agg.before.coverage_compact_sum += oldCoverage;
      agg.before.coverage_compact_min = Math.min(agg.before.coverage_compact_min, oldCoverage);
      if (oldTruncated) agg.before.truncated_docs++;
      agg.after.chunks += meta.chunk_count;
      agg.after.coverage_sum += meta.coverage_percentage;
      agg.after.coverage_min = Math.min(agg.after.coverage_min, meta.coverage_percentage);
      if (meta.coverage_percentage >= 100) agg.after.full_coverage_docs++;
      if (meta.chunk_truncated) agg.after.truncated_docs++;
      agg.after.main_chars_cleaned += meta.main_text_chars;
      agg.after.raw_main_chars += rawMain.length;
      agg.after.content_chars += meta.content_chars;
      agg.after.indexed_chars += meta.indexed_chars;
    }

    totalOldChunks += oldChunkCount;
    totalNewChunks += meta.chunk_count;
    totalNewEmbedKeys += newChunkKeyCount;
    totalReusedEmbedKeys += reused;
    totalChunkTextBytesOld += oldChunkBytes;
    totalChunkTextBytesNew += newChunkBytes;
    totalChunkTextCharsOld += oldChunkChars;
    totalChunkTextCharsNew += meta.chunk_text_chars_total;
    totalFullTextJsonBytes += fullTextJsonBytes;
    totalRawMainChars += rawMain.length;
    totalCleanedMainChars += meta.main_text_chars;
    totalContentChars += meta.content_chars;
    totalIndexedChars += meta.indexed_chars;
    totalRemovedBoilerplate += Math.max(0, rawMain.length - cleaned.cleaned_chars);

    if (meta.chunk_count > maxAfterChunks) {
      maxAfterChunks = meta.chunk_count;
      maxAfterChunksDoc = {
        document_id: doc.document_id, locale, type, chunk_count: meta.chunk_count,
        main_text_chars: meta.main_text_chars, title: String(doc.title || '').slice(0, 140),
      };
    }
    if (meta.chunk_truncated || meta.coverage_percentage < 100) {
      anomalies.push({
        document_id: doc.document_id, locale, type, main_text_chars: meta.main_text_chars,
        chunk_count: meta.chunk_count, coverage_percentage: meta.coverage_percentage,
        chunk_truncated: meta.chunk_truncated, truncation_reason: meta.truncation_reason,
      });
    }

    const row = {
      document_id: doc.document_id, locale, type, exact_raw_html: true,
      before_chunks: oldChunkCount, before_chunk_chars: oldChunkChars,
      before_coverage_percentage: round(oldCoverage, 2), before_truncated: oldTruncated,
      raw_main_chars: rawMain.length, main_text_chars: meta.main_text_chars,
      removed_boilerplate_chars: Math.max(0, rawMain.length - cleaned.cleaned_chars),
      content_chars: meta.content_chars, indexed_chars: meta.indexed_chars,
      after_chunks: meta.chunk_count, chunk_text_chars: meta.chunk_text_chars_total,
      coverage_percentage: meta.coverage_percentage, chunk_truncated: meta.chunk_truncated,
      truncation_reason: meta.truncation_reason,
      reusable_chunks: reused, new_chunks: newChunkKeyCount - reused,
    };
    documentRows.push(row);
    auditHash.update(`${doc.document_id}|${row.after_chunks}|${row.main_text_chars}|${row.indexed_chars}|${row.coverage_percentage}|${row.chunk_truncated}\n`);
  }
  auditHash.update(`docs:${documents.length}|old:${totalOldChunks}|new:${totalNewChunks}|reused:${totalReusedEmbedKeys}`);

  // Finalize average fields and per-cell summary.
  const summaryByLocaleType = {};
  let beforeTruncatedTotal = 0;
  let beforeCap5Total = 0;
  let afterTruncatedTotal = 0;
  let afterFullCoverageTotal = 0;
  let afterCoverageSum = 0;
  let afterCoverageMin = 100;
  let beforeCoverageSum = 0;
  let beforeCoverageCount = 0;
  let beforeCoverageMin = 100;
  for (const [key, cell] of cells.entries()) {
    cell.before.coverage_compact_avg = cell.exact_raw_html > 0 ? round(cell.before.coverage_compact_sum / cell.exact_raw_html, 2) : null;
    cell.after.coverage_avg = cell.exact_raw_html > 0 ? round(cell.after.coverage_sum / cell.exact_raw_html, 2) : null;
    cell.before.coverage_compact_sum = undefined;
    cell.after.coverage_sum = undefined;
    // Rename max field for clarity in artifact.
    cell.after.max_chunks_per_document = cell.after.max_chunks_document;
    delete cell.after.max_chunks_document;
    summaryByLocaleType[key] = cell;
    beforeTruncatedTotal += cell.before.truncated_docs;
    beforeCap5Total += cell.before.cap5_reached_docs;
    afterTruncatedTotal += cell.after.truncated_docs;
    afterFullCoverageTotal += cell.after.full_coverage_docs;
    afterCoverageSum += (cell.after.coverage_avg ?? 0) * cell.exact_raw_html;
    beforeCoverageSum += (cell.before.coverage_compact_avg ?? 0) * cell.exact_raw_html;
    if (cell.exact_raw_html > 0) {
      afterCoverageMin = Math.min(afterCoverageMin, cell.after.coverage_min);
      beforeCoverageMin = Math.min(beforeCoverageMin, cell.before.coverage_compact_min);
      beforeCoverageCount += cell.exact_raw_html;
    }
  }
  const finalizeAgg = (map) => [...map.values()].map((agg) => ({
    ...agg,
    before: {
      ...agg.before,
      coverage_compact_avg: agg.documents > 0 ? round(agg.before.coverage_compact_sum / agg.documents, 2) : null,
      coverage_compact_sum: undefined,
      fully_indexed_docs: agg.documents - agg.before.truncated_docs,
      partially_indexed_docs: agg.before.truncated_docs,
    },
    after: {
      ...agg.after,
      coverage_avg: agg.documents > 0 ? round(agg.after.coverage_sum / agg.documents, 2) : null,
      coverage_sum: undefined,
      fully_indexed_docs: agg.after.full_coverage_docs,
      partially_indexed_docs: agg.documents - agg.after.full_coverage_docs,
      full_coverage_docs: agg.after.full_coverage_docs,
    },
  }));
  const exactCount = documentRows.filter((r) => r.exact_raw_html).length;
  const estimatedCount = documents.length - exactCount;
  const vectorsAfterBytes = totalNewChunks * manifest.embedding_dim * 4;
  const vectorsBeforeBytes = totalOldChunks * (manifest.embedding_dim || 384) * 4;
  const excerptsRatio = totalChunkTextCharsOld > 0 ? (totalChunkTextBytesNew / totalChunkTextBytesOld) : 1;
  const lexicalBytesAfterEstimate = Math.round((manifest.files?.['lexical.bin']?.bytes || 0) * excerptsRatio);
  const excerptsBytesAfterEstimate = Math.round((manifest.files?.['excerpts.bin']?.bytes || 0) * excerptsRatio);
  const chunksJsonAfterEstimate = Math.round((manifest.files?.['chunks.json']?.bytes || 0) * excerptsRatio);

  const summary = {
    documents: documents.length,
    exact_raw_html_documents: exactCount,
    estimated_documents_without_raw: estimatedCount,
    missing_raw_documents: missingRaw.length,
    chunking_version_after: CHUNKING_VERSION,
    chunking_config: {
      max_chars: { default: DEFAULT_MAX_CHARS, zh: ZH_MAX_CHARS },
      max_chunks_safety: DEFAULT_MAX_CHUNKS_SAFETY,
      overlap_chars: DEFAULT_OVERLAP_CHARS,
    },
    before: {
      chunks: totalOldChunks,
      chunk_text_chars: totalChunkTextCharsOld,
      chunk_text_bytes_utf8: totalChunkTextBytesOld,
      raw_main_chars: totalRawMainChars,
      indexed_chars_compact: totalBeforeIndexedCompact,
      uncovered_chars_compact: totalBeforeUncoveredCompact,
      coverage_compact_avg: beforeCoverageCount > 0 ? round(beforeCoverageSum / beforeCoverageCount, 2) : null,
      coverage_compact_min: beforeCoverageCount > 0 ? round(beforeCoverageMin, 2) : null,
      truncated_docs: beforeTruncatedTotal,
      cap5_reached_docs: beforeCap5Total,
    },
    after: {
      chunks: totalNewChunks,
      additional_chunks: totalNewChunks - totalOldChunks,
      chunk_text_chars: totalChunkTextCharsNew,
      chunk_text_bytes_utf8: totalChunkTextBytesNew,
      raw_main_chars: totalRawMainChars,
      cleaned_main_chars: totalCleanedMainChars,
      content_chars: totalContentChars,
      indexed_chars: totalIndexedChars,
      removed_boilerplate_chars: totalRemovedBoilerplate,
      coverage_avg: exactCount > 0 ? round(afterCoverageSum / exactCount, 2) : null,
      coverage_min: exactCount > 0 ? round(afterCoverageMin, 2) : null,
      full_coverage_docs: afterFullCoverageTotal,
      truncated_docs: afterTruncatedTotal,
      max_chunks_document: maxAfterChunksDoc,
    },
    embedding_plan_estimate: {
      total_new_chunks: totalNewEmbedKeys,
      reusable_from_active_snapshot: totalReusedEmbedKeys,
      chunks_requiring_new_embedding: totalNewEmbedKeys - totalReusedEmbedKeys,
      reuse_ratio_percentage: totalNewEmbedKeys > 0 ? round((totalReusedEmbedKeys / totalNewEmbedKeys) * 100, 2) : 0,
      note: 'Reuse key is sha256(title + "\\n" + chunk.text); exact estimate against the active snapshot chunks.',
    },
    resource_estimates: {
      vectors_f32_bytes: {
        before: vectorsBeforeBytes, after: vectorsAfterBytes,
        after_mb: round(vectorsAfterBytes / 1048576, 2),
        delta_bytes: vectorsAfterBytes - vectorsBeforeBytes,
        formula: 'chunks * embedding_dim(384) * 4 bytes; local q8 manifest stores runtime vectors as f32',
      },
      chunks_json_bytes_after_estimate: chunksJsonAfterEstimate,
      excerpts_sidecar_bytes_after_estimate: excerptsBytesAfterEstimate,
      lexical_bin_bytes_after_estimate: lexicalBytesAfterEstimate,
      snapshot_total_after_estimate_mb: round((vectorsAfterBytes + chunksJsonAfterEstimate + excerptsBytesAfterEstimate + lexicalBytesAfterEstimate + (manifest.files?.['documents.json']?.bytes || 0)) / 1048576, 2),
      snapshot_total_before_mb: round((vectorsBeforeBytes + Object.values(manifest.files || {}).reduce((n, f) => n + (f?.bytes || 0), 0)) / 1048576, 2),
      record_store_full_main_text_json_bytes: totalFullTextJsonBytes,
      record_store_full_main_text_mb: round(totalFullTextJsonBytes / 1048576, 2),
      note: 'Snapshot sizes after chunking are linear estimates from actual chunk text byte growth; the reindex benchmark measures built snapshot and record-store sizes directly.',
    },
    storage_design_note: 'Coverage metadata (chunking_version, main_text_chars, content_chars, indexed_chars, coverage_percentage, chunk_count, chunk_truncated, truncation_reason, chunk_manifest_hash) is stored per record; normalized full main text is NOT duplicated in records because the kept chunks cover 100% of cleaned main content. The measured JSON impact above documents the cost if full main text were stored instead.',
  };

  const artifact = {
    generatedAt: new Date().toISOString(),
    scope: 'Phase 9 full-content coverage audit of all documents in the provided snapshot; local offline raw HTML cache only',
    snapshot: {
      version: manifest.index_version || null,
      documents: documents.length,
      chunks: chunks.length,
      embedding_model: manifest.embedding_model || null,
      embedding_dim: manifest.embedding_dim || null,
    },
    raw_html_source: {
      raw_pages_dir: path.relative(ROOT, rawPagesDir).replace(/\\/g, '/'),
      raw_pages_metas: rawIndex.metaCount,
      extra_records_count: rawIndex.extraCount,
    },
    definitions: {
      main_text_chars: 'length of cleaned normalized indexable main text after boilerplate removal',
      raw_main_chars: 'length of extracted main text before boilerplate cleaning',
      content_chars: 'non-whitespace character count of cleaned main text',
      indexed_chars: 'non-whitespace characters covered by kept chunk source spans (union)',
      coverage_percentage: 'indexed_chars / content_chars * 100',
      before_truncated: 'deployed chunks cover < 98.5% of raw main-text non-whitespace characters',
    },
    summary,
    by_locale: finalizeAgg(perLocale),
    by_type: finalizeAgg(perType),
    by_locale_type: summaryByLocaleType,
    anomalies_after: anomalies,
    top_before_truncated: documentRows
      .filter((r) => r.exact_raw_html && r.before_truncated)
      .sort((a, b) => (b.raw_main_chars - (b.before_chunk_chars || 0)) - (a.raw_main_chars - (a.before_chunk_chars || 0)))
      .slice(0, 25),
    documents: documentRows,
    audit_sha256: auditHash.digest('hex'),
    duration_ms: Date.now() - started,
  };
  await writeFile(outPath, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({
    out: outPath,
    summary: artifact.summary,
    anomalies: anomalies.length,
    duration_ms: artifact.duration_ms,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
