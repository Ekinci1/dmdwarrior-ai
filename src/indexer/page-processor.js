/**
 * Turns a fetched public HTML page + inventory entry into a normalized content record.
 * Source HTML is data only; scripts/styles/nav/footer are stripped by html.js.
 */
import { createHash } from 'node:crypto';
import {
  extractAlternates,
  extractCanonical,
  extractMainText,
  extractMetadata,
  summarizeText,
} from './normalize/html.js';
import {
  CHUNKING_VERSION,
  chunkTextFull,
  cleanMainTextForIndexing,
  maxCharsForLocale,
} from './normalize/chunk.js';
import { runAppAdapter } from './sources/adapters/index.js';

export const RECORD_SCHEMA = 2;
export const APP_SOURCE_TYPES = new Set(['clinical_trial', 'dictionary', 'tool']);

/**
 * Stable hash of a chunk list (text hashes), used by pending/diff detection to
 * notice chunking changes even when the page content hash is unchanged.
 * @param {Array<{text_hash?: string, text?: string}>} chunks
 */
export function chunkManifestHash(chunks) {
  const lines = (chunks || []).map((c, i) => `${i}:${c?.text_hash || sha256(String(c?.text ?? ''))}`);
  return sha256(lines.join('\n'));
}

/**
 * Apply the Phase 4 app adapter (Clinical Trials / Dictionary / Exon Tool) to a
 * record. Adapter failures are isolated: the base record stays usable and the
 * contract result is stored in `app_contract` for coverage reporting.
 */
export function applyAppExtraction(record, html, { inventoryUrlSet = null } = {}) {
  if (!APP_SOURCE_TYPES.has(record.source_type)) return record;
  const ext = runAppAdapter({ source_type: record.source_type, html, url: record.url, inventoryUrlSet });
  record.app_contract = { adapter: ext.adapter, ok: Boolean(ext.ok), issues: ext.issues || [] };
  if (record.source_type === 'clinical_trial') {
    if (ext.trial) record.trial = ext.trial;
    if (ext.trial?.nctIds?.length) {
      record.nct_ids = [...new Set([...(record.nct_ids || []), ...ext.trial.nctIds])].filter(Boolean).sort();
    }
    if (ext.updatedAt) record.modified_at = ext.updatedAt;
    if (ext.publishedAt) record.published_at = ext.publishedAt;
  } else if (record.source_type === 'dictionary') {
    if (ext.term) record.term = ext.term;
  } else if (record.source_type === 'tool') {
    if (ext.tool) record.tool = ext.tool;
  }
  return record;
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * @param {object} params
 * @param {object} params.entry inventory entry (document_id, source_type, source_id, translation_group_id, locale, url, lastmod)
 * @param {string} params.html raw HTML of a 200 response
 * @param {string} [params.finalUrl]
 * @param {string} [params.previousFirstSeenAt]
 * @param {Date} [params.now]
 */
export function processPageToRecord({ entry, html, finalUrl = entry.url, previousFirstSeenAt = null, now = new Date(), inventoryUrlSet = null }) {
  const meta = extractMetadata(html);
  const canonical = extractCanonical(html);
  const alternates = extractAlternates(html);
  const mainText = extractMainText(html);
  const title = (meta.title || entry.source_id.replace(/[-_/]+/g, ' ')).replace(/\s+/g, ' ').trim();
  const description = (meta.description || summarizeText(mainText, 240)).replace(/\s+/g, ' ').trim();

  let nctIds = [...meta.nctIds];
  if (entry.source_type !== 'clinical_trial') {
    const found = [...mainText.matchAll(/NCT\d{8}/g)].map((m) => m[0]);
    nctIds = [...nctIds, ...found];
  }
  nctIds = [...new Set(nctIds.filter((n) => /^NCT\d{8}$/.test(n)))].sort();

  const maxChars = maxCharsForLocale(entry.locale);
  const cleaned = cleanMainTextForIndexing(mainText, { locale: entry.locale });
  const chunked = chunkTextFull(cleaned.text, { maxChars, locale: entry.locale });
  const chunks = chunked.chunks.map((text, idx) => ({
    chunk_id: `${entry.document_id}#${idx + 1}`,
    document_id: entry.document_id,
    section_title: null,
    position: idx,
    text,
    text_hash: sha256(text),
  }));
  const coverage = chunked.metadata;
  const contentHash = sha256(JSON.stringify({ title, description, mainText }));
  const nowIso = now.toISOString();
  const canonicalNorm = canonical ? canonical : null;
  let canonicalMatchesUrl = false;
  if (canonicalNorm) {
    try {
      canonicalMatchesUrl = new URL(canonicalNorm).href.replace(/\/+$/, '') === entry.url.replace(/\/+$/, '');
    } catch { /* invalid canonical URL -> treated as mismatch */ }
  }

  const record = {
    record_schema: RECORD_SCHEMA,
    document_id: entry.document_id,
    source_type: entry.source_type,
    source_id: entry.source_id,
    translation_group_id: entry.translation_group_id,
    locale: entry.locale,
    url: entry.url,
    status: 'published',
    unavailable_reason: null,
    source_lastmod: entry.lastmod ?? null,
    first_seen_at: previousFirstSeenAt || nowIso,
    last_fetched_at: nowIso,
    last_verified_at: nowIso,
    http_status: 200,
    final_url: finalUrl,
    title,
    description,
    published_at: meta.publishedAt,
    modified_at: meta.modifiedAt,
    nct_ids: nctIds,
    tags: [],
    content_hash: contentHash,
    canonical: canonicalNorm,
    canonical_matches_url: canonicalMatchesUrl,
    hreflang_count: alternates.length,
    // Coverage metadata (Phase 9 full-content index). `main_text_chars` is the
    // cleaned indexable main text length; raw extracted length is retained for
    // auditability and boilerplate removal is never silent.
    chunking_version: CHUNKING_VERSION,
    chunk_manifest_hash: chunkManifestHash(chunks),
    main_text_chars: coverage.main_text_chars,
    raw_main_text_chars: mainText.length,
    removed_boilerplate_chars: cleaned.removed_chars,
    content_chars: coverage.content_chars,
    indexed_chars: coverage.indexed_chars,
    coverage_percentage: coverage.coverage_percentage,
    chunk_count: chunks.length,
    chunk_truncated: coverage.chunk_truncated,
    truncation_reason: coverage.truncation_reason,
    chunks,
  };
  if (APP_SOURCE_TYPES.has(record.source_type)) {
    applyAppExtraction(record, html, { inventoryUrlSet });
  }
  return record;
}

/** Build an explicit unavailable marker record (keeps history; excluded from active snapshots). */
export function buildUnavailableRecord({ previous, reason, httpStatus = null, now = new Date() }) {
  const nowIso = now.toISOString();
  return {
    record_schema: RECORD_SCHEMA,
    document_id: previous.document_id,
    source_type: previous.source_type,
    source_id: previous.source_id,
    translation_group_id: previous.translation_group_id,
    locale: previous.locale,
    url: previous.url,
    status: 'unavailable',
    unavailable_reason: reason,
    source_lastmod: previous.source_lastmod ?? null,
    first_seen_at: previous.first_seen_at || nowIso,
    last_fetched_at: previous.last_fetched_at || nowIso,
    last_verified_at: nowIso,
    http_status: httpStatus,
    title: previous.title,
    description: previous.description,
    content_hash: previous.content_hash,
    chunking_version: previous.chunking_version ?? null,
    chunk_manifest_hash: null,
    main_text_chars: previous.main_text_chars ?? null,
    raw_main_text_chars: previous.raw_main_text_chars ?? null,
    removed_boilerplate_chars: previous.removed_boilerplate_chars ?? null,
    content_chars: previous.content_chars ?? null,
    indexed_chars: 0,
    coverage_percentage: 0,
    chunk_count: 0,
    chunk_truncated: false,
    truncation_reason: null,
    chunks: [],
  };
}
