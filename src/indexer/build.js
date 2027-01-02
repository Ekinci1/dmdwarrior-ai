/**
 * Pure transformation from content records to snapshot inputs (documents, chunks,
 * embedding inputs). Unavailable records are excluded; ordering is deterministic.
 */
import { detectDrugGroups, extractDocExonNumbers } from '../search/identifiers.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../model/embedder.js';
import { sha256Hex } from './records.js';

/**
 * @param {object} params
 * @param {object[]} params.records records from RecordStore
 * @param {string} params.version index_version
 * @param {string} [params.embeddingModel]
 * @param {string} [params.dtype]
 */
export function prepareIndexInputs({ records, version, embeddingModel = E5_MODEL_ID, dtype = 'q8' }) {
  const sorted = [...records].sort((a, b) => (a.document_id < b.document_id ? -1 : a.document_id > b.document_id ? 1 : 0));
  const published = sorted.filter((r) => r.status === 'published');
  const unavailableCount = sorted.filter((r) => r.status !== 'published').length;
  const documents = [];
  const chunks = [];
  const embedInputs = [];
  let skippedEmptyChunks = 0;

  for (const rec of published) {
    const chunkList = Array.isArray(rec.chunks) ? rec.chunks.filter((c) => typeof c.text === 'string' && c.text.length > 0) : [];
    if (chunkList.length === 0) {
      skippedEmptyChunks++;
      continue;
    }
    const exonNumbers = extractDocExonNumbers({ source_id: rec.source_id, title: rec.title, description: rec.description });
    const aliasGroups = detectDrugGroups([rec.source_id, rec.title, rec.description, ...chunkList.map((c) => c.text)].join(' '));
    const chunkStart = chunks.length;
    documents.push({
      document_id: rec.document_id,
      source_type: rec.source_type,
      source_id: rec.source_id,
      locale: rec.locale,
      translation_group_id: rec.translation_group_id,
      url: rec.url,
      title: rec.title,
      description: rec.description,
      published_at: rec.published_at ?? null,
      modified_at: rec.modified_at ?? null,
      nct_ids: rec.nct_ids || [],
      tags: rec.tags || [],
      content_hash: rec.content_hash,
      status: 'published',
      last_verified_at: rec.last_verified_at || rec.last_fetched_at || null,
      index_version: version,
      exon_numbers: exonNumbers,
      alias_groups: aliasGroups,
      chunk_start: chunkStart,
      chunk_count: chunkList.length,
      ...(rec.chunking_version ? { chunking_version: rec.chunking_version } : {}),
      ...(rec.chunk_manifest_hash ? { chunk_manifest_hash: rec.chunk_manifest_hash } : {}),
      ...(Number.isFinite(rec.coverage_percentage) ? { coverage_percentage: rec.coverage_percentage } : {}),
      ...(rec.chunk_truncated !== undefined ? { chunk_truncated: Boolean(rec.chunk_truncated) } : {}),
      ...(rec.trial ? { trial: rec.trial } : {}),
      ...(rec.term ? { term: rec.term } : {}),
      ...(rec.tool ? { tool: rec.tool } : {}),
    });
    for (const c of chunkList) {
      const idx = chunks.length;
      chunks.push({
        chunk_id: c.chunk_id || `${rec.document_id}#${idx + 1}`,
        document_id: rec.document_id,
        position: idx,
        text: c.text,
        text_hash: c.text_hash || sha256Hex(c.text),
        vector_offset: idx * E5_DIMENSIONS,
        embedding_model: `${embeddingModel}@${dtype}`,
      });
      embedInputs.push(`${rec.title}\n${c.text}`);
    }
  }

  return {
    documents,
    chunks,
    embedInputs,
    counts: {
      totalRecords: sorted.length,
      publishedRecords: published.length,
      unavailableExcluded: unavailableCount,
      skippedEmptyChunks,
      documentsIndexed: documents.length,
      chunks: chunks.length,
    },
  };
}
