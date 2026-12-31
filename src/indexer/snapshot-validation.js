/**
 * Candidate snapshot validation before activation (Phase 9).
 * Performs structural, URL, metadata, vector, duplicate and coverage checks on
 * top of loadSnapshot's checksum/size verification. A failed report must block
 * ACTIVE.json activation; the previous snapshot stays live.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { loadSnapshot } from './snapshot.js';
import { SUPPORTED_LOCALES } from '../search/text.js';
import { validateResultUrl } from '../security/url.js';
import { normalizeUrlKey } from './pending.js';

const ALLOWED_TYPES = new Set(['article', 'clinical_trial', 'dictionary', 'tool']);
const ALLOWED_HOSTS = ['dmdwarrior.com'];
const TRIAL_KEYS = ['studyTitle', 'sponsor', 'status', 'statusUrl', 'countries'];
const EXCERPT_MAX_CHECK_SAMPLE = 200;

export async function validateSnapshotCandidate({
  snapshotDir,
  previousSnapshotDir = null,
  allowLargeRemoval = false,
  maxDropRatio = 0.02,
  maxDropCount = 25,
  requireExcerpts = false,
  expectedEmbedding = null,
}) {
  const checks = [];
  const failed = [];
  const details = {};
  const add = (name, ok, info = null) => {
    checks.push({ name, ok: Boolean(ok), ...(info ? { info } : {}) });
    if (!ok) failed.push(name);
    return Boolean(ok);
  };

  let snap;
  try {
    snap = await loadSnapshot(snapshotDir);
  } catch (err) {
    add('load_snapshot', false, { error: err?.message || String(err) });
    return { ok: false, checks, passed: 0, failed: ['load_snapshot'], details: { error: err?.message || String(err) } };
  }
  const { manifest, documents, chunks, vectors, excerpts } = snap;

  // ---- Manifest / vector dimensions ----
  add('manifest_schema', manifest.snapshot_schema === 1);
  add('embedding_dim_positive', Number.isInteger(manifest.embedding_dim) && manifest.embedding_dim > 0);
  add('manifest_doc_count', manifest.doc_count === documents.length);
  add('manifest_chunk_count', manifest.chunk_count === chunks.length);
  const vectorOk = vectors.length === chunks.length * manifest.embedding_dim;
  add('vector_length', vectorOk);
  let finite = vectorOk;
  let normalized = vectorOk;
  if (vectorOk) {
    const dim = manifest.embedding_dim;
    for (let i = 0; i < chunks.length && (finite || normalized); i++) {
      let normSq = 0;
      for (let d = 0; d < dim; d++) {
        const v = vectors[i * dim + d];
        if (!Number.isFinite(v)) { finite = false; break; }
        normSq += v * v;
      }
      const norm = Math.sqrt(normSq);
      if (!Number.isFinite(norm) || Math.abs(norm - 1) > 0.05) normalized = false;
    }
  }
  add('vectors_finite', finite);
  add('vectors_normalized', normalized);

  if (expectedEmbedding) {
    add('embedding_model_match', manifest.embedding_model === expectedEmbedding.model);
    add('embedding_dtype_match', manifest.embedding_dtype === expectedEmbedding.dtype);
    add('embedding_dim_match', manifest.embedding_dim === expectedEmbedding.dim);
  }

  // ---- Documents ----
  const docIds = new Set();
  const docById = new Map();
  const urlKeys = new Map();
  let duplicateDocIds = 0;
  let duplicateUrls = 0;
  let badUrls = 0;
  let badFields = 0;
  const byLocale = {};
  const byType = {};
  for (const doc of documents) {
    if (!doc || typeof doc.document_id !== 'string' || !doc.document_id) { badFields++; continue; }
    if (docIds.has(doc.document_id)) duplicateDocIds++;
    docIds.add(doc.document_id);
    docById.set(doc.document_id, doc);
    if (!ALLOWED_TYPES.has(doc.source_type) || !SUPPORTED_LOCALES.includes(doc.locale)) badFields++;
    if (typeof doc.title !== 'string' || !doc.title.trim() || typeof doc.description !== 'string' || typeof doc.url !== 'string') badFields++;
    if (typeof doc.content_hash !== 'string' || !doc.content_hash) badFields++;
    byLocale[doc.locale] = (byLocale[doc.locale] || 0) + 1;
    byType[doc.source_type] = (byType[doc.source_type] || 0) + 1;
    try {
      const parsed = validateResultUrl(doc.url, ALLOWED_HOSTS);
      if (parsed.search) badUrls++;
      const key = normalizeUrlKey(doc.url);
      if (urlKeys.has(key) && urlKeys.get(key) !== doc.document_id) duplicateUrls++;
      urlKeys.set(key, doc.document_id);
    } catch {
      badUrls++;
    }
    if (doc.trial && typeof doc.trial === 'object') {
      const keys = Object.keys(doc.trial);
      if (keys.some((k) => !TRIAL_KEYS.includes(k) && k !== 'nctIds')) badFields++;
      if (doc.trial.countries !== undefined && (!Array.isArray(doc.trial.countries) || doc.trial.countries.some((c) => typeof c !== 'string' || !/^[A-Z]{2}$/.test(c)))) badFields++;
    }
  }
  add('document_ids_unique', duplicateDocIds === 0, { duplicates: duplicateDocIds });
  add('document_fields_valid', badFields === 0, { bad: badFields });
  add('document_urls_valid', badUrls === 0, { bad: badUrls });
  add('document_urls_unique', duplicateUrls === 0, { duplicates: duplicateUrls });
  add('documents_by_locale_manifest', Object.entries(manifest.documents_by_locale || {}).every(([loc, count]) => (byLocale[loc] || 0) === count));
  add('documents_by_type_manifest', Object.entries(manifest.documents_by_type || {}).every(([type, count]) => (byType[type] || 0) === count));

  // ---- Chunks ----
  const chunkIds = new Set();
  const chunkCountByDoc = new Map();
  let duplicateChunkIds = 0;
  let unknownChunkDoc = 0;
  let badChunkFields = 0;
  for (const chunk of chunks) {
    if (!chunk || typeof chunk.chunk_id !== 'string' || !chunk.chunk_id || typeof chunk.document_id !== 'string') { badChunkFields++; continue; }
    if (chunkIds.has(chunk.chunk_id)) duplicateChunkIds++;
    chunkIds.add(chunk.chunk_id);
    if (!docById.has(chunk.document_id)) unknownChunkDoc++;
    chunkCountByDoc.set(chunk.document_id, (chunkCountByDoc.get(chunk.document_id) || 0) + 1);
  }
  add('chunk_ids_unique', duplicateChunkIds === 0, { duplicates: duplicateChunkIds });
  add('chunk_documents_exist', unknownChunkDoc === 0, { unknown: unknownChunkDoc });
  add('chunk_fields_valid', badChunkFields === 0, { bad: badChunkFields });

  const docsWithChunkCount = documents.filter((doc) => Number.isInteger(doc.chunk_count));
  const chunkCountsConsistent = docsWithChunkCount.length === 0 || documents.every((doc) => (
    !Number.isInteger(doc.chunk_count) || (chunkCountByDoc.get(doc.document_id) || 0) === doc.chunk_count
  ));
  add('chunk_counts_consistent', chunkCountsConsistent);
  const allHaveRanges = documents.length > 0 && documents.every((doc) => Number.isInteger(doc.chunk_start) && Number.isInteger(doc.chunk_count));
  if (allHaveRanges) {
    let expectedNext = 0;
    let rangesOk = true;
    for (const doc of documents) {
      if (doc.chunk_start !== expectedNext || doc.chunk_count < 0) { rangesOk = false; break; }
      for (let i = doc.chunk_start; i < doc.chunk_start + doc.chunk_count; i++) {
        if (!chunks[i] || chunks[i].document_id !== doc.document_id) { rangesOk = false; break; }
      }
      expectedNext += doc.chunk_count;
      if (!rangesOk) break;
    }
    add('chunk_ranges_contiguous', rangesOk && expectedNext === chunks.length);
  }

  // ---- Excerpt sidecar ----
  const hasExcerptFiles = Boolean(manifest.files?.['excerpts.json'] || manifest.files?.['excerpts.bin']);
  if (requireExcerpts) add('excerpts_present', hasExcerptFiles && Boolean(excerpts));
  if (hasExcerptFiles) {
    const excerptsOk = Boolean(excerpts)
      && excerpts.offsets.length === chunks.length
      && excerpts.offsets.every(([offset, length]) => offset >= 0 && length >= 0 && offset + length <= (excerpts.buffer?.length ?? Infinity));
    add('excerpts_valid', excerptsOk);
    if (excerptsOk) {
      let sampleOk = true;
      const step = Math.max(1, Math.floor(chunks.length / EXCERPT_MAX_CHECK_SAMPLE));
      for (let i = 0; i < chunks.length; i += step) {
        const [offset, length] = excerpts.offsets[i];
        const expected = String(chunks[i].text ?? '');
        const actual = excerpts.buffer.subarray(offset, offset + length).toString('utf8');
        if (actual !== expected) { sampleOk = false; break; }
      }
      add('excerpts_text_matches_chunks', sampleOk);
    }
  }

  // ---- Previous snapshot coverage / embedding compatibility ----
  if (previousSnapshotDir) {
    try {
      const prevManifest = JSON.parse(await readFile(path.join(previousSnapshotDir, 'manifest.json'), 'utf8'));
      add('previous_embedding_compatible',
        prevManifest.embedding_model === manifest.embedding_model
        && prevManifest.embedding_dtype === manifest.embedding_dtype
        && prevManifest.embedding_dim === manifest.embedding_dim);
      const prevSnap = await loadSnapshot(previousSnapshotDir);
      const prevIds = new Set(prevSnap.documents.map((doc) => doc.document_id));
      const removed = prevSnap.documents.filter((doc) => !docIds.has(doc.document_id));
      const added = documents.filter((doc) => !prevIds.has(doc.document_id));
      const dropLimit = Math.max(maxDropCount, Math.ceil(prevSnap.documents.length * maxDropRatio));
      details.previous = {
        documents: prevSnap.documents.length,
        current_documents: documents.length,
        added: added.length,
        removed: removed.length,
        drop_limit: dropLimit,
      };
      add('no_unexpected_large_drop', allowLargeRemoval || removed.length <= dropLimit || prevSnap.documents.length === 0, details.previous);
    } catch (err) {
      add('previous_snapshot_readable', false, { error: err?.message || String(err) });
    }
  }

  details.counts = {
    documents: documents.length,
    chunks: chunks.length,
    by_locale: byLocale,
    by_type: byType,
  };
  details.has_excerpts = hasExcerptFiles;
  details.excerpts = hasExcerptFiles ? { present: true, chunks: excerpts?.offsets.length ?? 0 } : { present: false };
  const passed = checks.filter((c) => c.ok).length;
  return { ok: failed.length === 0, checks, passed, failed, details };
}
