/**
 * Compact, precomputed BM25 lexical index (per locale).
 *
 * Built at index time (same tokenizer/stopwords/BM25 parameters as the Phase 1
 * engine) into `lexical.bin` (typed arrays) + `lexical.json` (vocabulary/metadata).
 * At runtime the API does not need to parse chunk texts or rebuild millions of
 * JS Map entries: it memory-maps typed-array views over one binary buffer, which
 * keeps startup fast and RSS low on shared hosting.
 */
import { SUPPORTED_LOCALES, tokenize } from './text.js';
import { stopwordsForLocale } from './stopwords.js';

export const LEXICAL_SCHEMA = 1;
const pad4 = (n) => (n + 3) & ~3;

function sectionBuffer(typedArray) {
  return Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
}

/**
 * @param {object} params
 * @param {object[]} params.documents snapshot documents (sorted, with chunk_start/chunk_count)
 * @param {object[]} params.chunks snapshot chunks aligned to document ranges
 */
export function buildLexicalIndex({ documents, chunks, onLocaleComplete = null }) {
  const localesMeta = {};
  const binParts = [];
  let binOffset = 0;
  let totalPostings = 0;
  let totalVocab = 0;

  const docIndicesByLocale = new Map(SUPPORTED_LOCALES.map((l) => [l, []]));
  documents.forEach((d, idx) => {
    if (docIndicesByLocale.has(d.locale)) docIndicesByLocale.get(d.locale).push(idx);
  });

  for (const locale of SUPPORTED_LOCALES) {
    const docIndices = docIndicesByLocale.get(locale);
    if (!docIndices || docIndices.length === 0) continue;
    const stopset = stopwordsForLocale(locale);
    const postings = new Map(); // term -> { chunks:number[], tfs:number[] }
    const chunkGlobals = [];
    const docLengths = [];
    let totalLen = 0;

    for (const docIdx of docIndices) {
      const doc = documents[docIdx];
      const baseText = `${doc.title}\n${doc.title}\n${doc.description}\n${(doc.nct_ids || []).join(' ')}`;
      const baseTokens = tokenize(baseText, locale).filter((t) => !stopset.has(t));
      const start = doc.chunk_start;
      const count = doc.chunk_count;
      if (!Number.isInteger(start) || !Number.isInteger(count)) throw new Error('Document is missing chunk_start/chunk_count');
      for (let k = 0; k < count; k++) {
        const chunk = chunks[start + k];
        if (!chunk || chunk.document_id !== doc.document_id) {
          throw new Error(`Chunk range mismatch for ${doc.document_id} at ${start + k}`);
        }
        const tokens = [...baseTokens, ...tokenize(chunk.text, locale).filter((t) => !stopset.has(t))];
        const localIdx = chunkGlobals.length;
        chunkGlobals.push(start + k);
        const len = tokens.length;
        docLengths.push(len > 65535 ? 65535 : len);
        totalLen += len;
        if (len === 0) continue;
        const tf = new Map();
        for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
        for (const [term, freq] of tf) {
          let entry = postings.get(term);
          if (!entry) {
            entry = { chunks: [], tfs: [] };
            postings.set(term, entry);
          }
          entry.chunks.push(localIdx);
          entry.tfs.push(freq > 65535 ? 65535 : freq);
        }
      }
    }

    const vocab = [...postings.keys()];
    const V = vocab.length;
    let P = 0;
    for (const entry of postings.values()) P += entry.chunks.length;
    const termOffsets = new Uint32Array(V + 1);
    const postingChunks = new Uint32Array(P);
    const postingTfs = new Uint16Array(P);
    let cursor = 0;
    for (let i = 0; i < V; i++) {
      termOffsets[i] = cursor;
      const entry = postings.get(vocab[i]);
      for (let j = 0; j < entry.chunks.length; j++) {
        postingChunks[cursor] = entry.chunks[j];
        postingTfs[cursor] = entry.tfs[j];
        cursor++;
      }
    }
    termOffsets[V] = cursor;

    const sections = [
      ['docLengths', sectionBuffer(Uint16Array.from(docLengths))],
      ['chunkGlobals', sectionBuffer(Uint32Array.from(chunkGlobals))],
      ['termOffsets', sectionBuffer(termOffsets)],
      ['postingChunks', sectionBuffer(postingChunks)],
      ['postingTfs', sectionBuffer(postingTfs)],
    ];
    const offsets = {};
    for (const [name, buf] of sections) {
      const aligned = pad4(binOffset);
      if (aligned > binOffset) {
        binParts.push(Buffer.alloc(aligned - binOffset));
        binOffset = aligned;
      }
      offsets[name] = binOffset;
      binParts.push(buf);
      binOffset += buf.length;
    }
    const endAligned = pad4(binOffset);
    if (endAligned > binOffset) {
      binParts.push(Buffer.alloc(endAligned - binOffset));
      binOffset = endAligned;
    }

    localesMeta[locale] = {
      docCount: docIndices.length,
      chunkCount: chunkGlobals.length,
      vocabSize: V,
      postingCount: P,
      avgdl: chunkGlobals.length > 0 ? totalLen / chunkGlobals.length : 0,
      offsets,
      vocab,
    };
    totalPostings += P;
    totalVocab += V;
    if (typeof onLocaleComplete === 'function') onLocaleComplete();
  }

  const bin = Buffer.concat(binParts);
  const meta = {
    schema: LEXICAL_SCHEMA,
    k1: 1.2,
    b: 0.75,
    tokenizer: 'src/search/lexical-index.js (title x2 + description + nct_ids + chunk text; locale stopwords; folded tokens)',
    totalPostings,
    totalVocab,
    binBytes: bin.length,
    locales: localesMeta,
  };
  return { meta, bin };
}

/** Ensure a 4-byte-aligned zero-offset view over the given buffer (copies only if misaligned). */
export function alignBuffer(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.byteOffset % 4 === 0) return u8;
  const copy = new Uint8Array(u8.length);
  copy.set(u8);
  return copy;
}

export class CompactLexicalIndex {
  /**
   * @param {{meta:object, buffer:Uint8Array, documents:object[]}} params
   */
  constructor({ meta, buffer, documents }) {
    if (meta?.schema !== LEXICAL_SCHEMA) throw new Error(`Unsupported lexical index schema: ${meta?.schema}`);
    this.meta = meta;
    this.k1 = meta.k1 ?? 1.2;
    this.b = meta.b ?? 0.75;
    this.buffer = alignBuffer(buffer);
    const totalChunks = documents.reduce((n, d) => n + d.chunk_count, 0);
    this.chunkGlobalToDoc = new Int32Array(totalChunks).fill(-1);
    documents.forEach((doc, docIdx) => {
      for (let g = doc.chunk_start; g < doc.chunk_start + doc.chunk_count; g++) {
        if (g < 0 || g >= totalChunks) throw new Error(`Document chunk range out of bounds: ${doc.document_id}`);
        this.chunkGlobalToDoc[g] = docIdx;
      }
    });
    this.localeCache = new Map();
  }

  get stats() {
    return { totalPostings: this.meta.totalPostings, totalVocab: this.meta.totalVocab, binBytes: this.meta.binBytes };
  }

  #localeData(locale) {
    if (this.localeCache.has(locale)) return this.localeCache.get(locale);
    const lm = this.meta.locales?.[locale];
    if (!lm) {
      this.localeCache.set(locale, null);
      return null;
    }
    const base = this.buffer.byteOffset;
    const view = (Ctor, name, length) => new Ctor(this.buffer.buffer, base + lm.offsets[name], length);
    const data = {
      N: lm.chunkCount,
      avgdl: lm.avgdl || 1,
      docLengths: view(Uint16Array, 'docLengths', lm.chunkCount),
      chunkGlobals: view(Uint32Array, 'chunkGlobals', lm.chunkCount),
      termOffsets: view(Uint32Array, 'termOffsets', lm.vocabSize + 1),
      postingChunks: view(Uint32Array, 'postingChunks', lm.postingCount),
      postingTfs: view(Uint16Array, 'postingTfs', lm.postingCount),
      vocabMap: new Map(lm.vocab.map((term, i) => [term, i])),
    };
    this.localeCache.set(locale, data);
    return data;
  }

  /**
   * Number of distinct query terms that occur in at least one allowed document.
   * Mirrors BM25Index.countMatchedTerms for the lexical-only fallback gate.
   */
  countMatchedTerms(locale, queryTokens, allowedDocIndices = null) {
    const data = this.#localeData(locale);
    if (!data) return 0;
    let count = 0;
    for (const term of new Set(queryTokens)) {
      const termId = data.vocabMap.get(term);
      if (termId === undefined) continue;
      const from = data.termOffsets[termId];
      const to = data.termOffsets[termId + 1];
      if (to <= from) continue;
      if (!allowedDocIndices) {
        count++;
        continue;
      }
      for (let p = from; p < to; p++) {
        const globalChunk = data.chunkGlobals[data.postingChunks[p]];
        const docIdx = this.chunkGlobalToDoc[globalChunk];
        if (docIdx >= 0 && allowedDocIndices.has(docIdx)) {
          count++;
          break;
        }
      }
    }
    return count;
  }

  /**
   * BM25 search within one locale.
   * @param {string} locale
   * @param {string[]} queryTokens
   * @param {Set<number>|null} [allowedDocIndices] allowed document indices (pool filter)
   * @returns {Map<number, number>} docIdx -> max chunk BM25 score
   */
  search(locale, queryTokens, allowedDocIndices = null) {
    const result = new Map();
    if (!queryTokens || queryTokens.length === 0) return result;
    const data = this.#localeData(locale);
    if (!data || data.N === 0) return result;
    const qtf = new Map();
    for (const t of queryTokens) qtf.set(t, (qtf.get(t) || 0) + 1);
    const { k1, b } = this;
    const { N, avgdl } = data;

    for (const [term, qCount] of qtf) {
      const termId = data.vocabMap.get(term);
      if (termId === undefined) continue;
      const from = data.termOffsets[termId];
      const to = data.termOffsets[termId + 1];
      const df = to - from;
      if (df === 0) continue;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      const qBoost = 1 + Math.log(qCount);
      for (let p = from; p < to; p++) {
        const localChunk = data.postingChunks[p];
        const tf = data.postingTfs[p];
        const dl = data.docLengths[localChunk] || 1;
        const denom = tf + k1 * (1 - b + (b * dl) / avgdl);
        const score = idf * ((tf * (k1 + 1)) / denom) * qBoost;
        const globalChunk = data.chunkGlobals[localChunk];
        const docIdx = this.chunkGlobalToDoc[globalChunk];
        if (docIdx < 0) continue;
        if (allowedDocIndices && !allowedDocIndices.has(docIdx)) continue;
        const prev = result.get(docIdx);
        if (prev === undefined || score > prev) result.set(docIdx, score);
      }
    }
    return result;
  }
}
