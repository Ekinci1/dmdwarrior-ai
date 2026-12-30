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
import { chunkText } from './normalize/chunk.js';

export const RECORD_SCHEMA = 1;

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
export function processPageToRecord({ entry, html, finalUrl = entry.url, previousFirstSeenAt = null, now = new Date() }) {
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

  const maxChars = entry.locale === 'zh' ? 420 : 700;
  const chunks = chunkText(mainText, { maxChars, maxChunks: 5 }).map((text, idx) => ({
    chunk_id: `${entry.document_id}#${idx + 1}`,
    document_id: entry.document_id,
    section_title: null,
    position: idx,
    text,
    text_hash: sha256(text),
  }));
  const contentHash = sha256(JSON.stringify({ title, description, mainText }));
  const nowIso = now.toISOString();
  const canonicalNorm = canonical ? canonical : null;
  let canonicalMatchesUrl = false;
  if (canonicalNorm) {
    try {
      canonicalMatchesUrl = new URL(canonicalNorm).href.replace(/\/+$/, '') === entry.url.replace(/\/+$/, '');
    } catch { /* invalid canonical URL -> treated as mismatch */ }
  }

  return {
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
    main_text_chars: mainText.length,
    chunks,
  };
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
    chunks: [],
  };
}
