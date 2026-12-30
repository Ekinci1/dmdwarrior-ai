/**
 * Hybrid search engine prototype (Phase 1).
 *   lexical BM25 + E5 semantic cosine + Reciprocal Rank Fusion + exact-identifier
 *   guardrails + locale preference with labeled English fallback + relevance gate.
 *
 * The engine only returns records that exist in the loaded index snapshot; it
 * never generates titles, descriptions, URLs or medical answers.
 */
import { SUPPORTED_LOCALES, normalizeQueryInput, tokenize, tokenizeQuery } from './text.js';
import { stopwordsForLocale } from './stopwords.js';
import { BM25Index } from './bm25.js';
import {
  detectDrugGroups,
  extractNctIds,
  extractExonRanges,
  extractDocExonNumbers,
  docMatchesExonRanges,
} from './identifiers.js';
import { detectNotices } from './guardrails.js';

/**
 * Calibration note (Phase 1, 30 Dec 2026):
 * per-locale semantic floors sit between the highest off-topic top score and the
 * lowest positive top score observed in the 120-query labeled set (see
 * docs/phases/PHASE-1-FEASIBILITY-REPORT.md). They are provisional starting values
 * and MUST be re-validated on a larger held-out set in Phase 3.
 */
export const DEFAULT_SEMANTIC_MIN_BY_LOCALE = {
  en: 0.83,
  tr: 0.84,
  zh: 0.87,
  hi: 0.81,
  es: 0.84,
  fr: 0.84,
  de: 0.83,
  pt: 0.84,
  ru: 0.82,
  ar: 0.83,
};

export const DEFAULT_SEARCH_OPTIONS = {
  rrfK: 60,
  wLexical: 1.0,
  wSemantic: 1.0,
  semanticMin: 0.84,
  semanticMinByLocale: DEFAULT_SEMANTIC_MIN_BY_LOCALE,
  lexicalMin: 1.0,
  lexicalMinTerms: 2,
  lexicalStrongMin: 12.0,
  relativeGap: 0.55,
  maxResults: 5,
};

export class SearchEngine {
  /**
   * @param {object} snapshot { manifest, documents, chunks, vectors }
   * @param {{embedder?: object|null, options?: object}} [deps]
   */
  constructor({ manifest, documents, chunks, vectors }, { embedder = null, options = {} } = {}) {
    this.manifest = manifest;
    this.documents = documents;
    this.chunks = chunks;
    this.vectors = vectors;
    this.embedder = embedder;
    this.options = { ...DEFAULT_SEARCH_OPTIONS, ...options };
    this.dimension = manifest.embedding_dim;

    this.docById = new Map(documents.map((d) => [d.document_id, d]));
    this.chunkIndexById = new Map(chunks.map((c, i) => [c.chunk_id, i]));
    this.chunksByDoc = new Map();
    this.docMeta = new Map();

    this.bm25 = new BM25Index();
    for (const doc of documents) {
      this.chunksByDoc.set(doc.document_id, []);
    }
    chunks.forEach((chunk, index) => {
      const doc = this.docById.get(chunk.document_id);
      if (!doc) throw new Error(`Chunk ${chunk.chunk_id} references unknown document ${chunk.document_id}`);
      this.chunksByDoc.get(doc.document_id).push(index);
    });

    for (const doc of documents) {
      const chunkTexts = this.chunksByDoc.get(doc.document_id).map((i) => this.chunks[i].text);
      const exonNumbers = doc.exon_numbers ?? extractDocExonNumbers(doc);
      const aliasGroups = doc.alias_groups ?? detectDrugGroups([doc.source_id, doc.title, doc.description, ...chunkTexts].join(' '));
      this.docMeta.set(doc.document_id, { exonNumbers, aliasGroups });

      const stopwords = stopwordsForLocale(doc.locale);
      const bm25IndexText = `${doc.title}\n${doc.title}\n${doc.description}\n${(doc.nct_ids || []).join(' ')}`;
      const baseTokens = tokenize(bm25IndexText, doc.locale).filter((t) => !stopwords.has(t));
      for (const idx of this.chunksByDoc.get(doc.document_id)) {
        const chunk = this.chunks[idx];
        const chunkTokens = tokenize(chunk.text, doc.locale).filter((t) => !stopwords.has(t));
        this.bm25.addDocument(chunk.chunk_id, [...baseTokens, ...chunkTokens]);
      }
    }
    this.bm25.finalize();
  }

  /**
   * @param {string} rawQuery
   * @param {{locale?: string, limit?: number, mode?: 'hybrid'|'lexical'|'semantic', debug?: boolean}} [params]
   */
  async search(rawQuery, { locale = 'en', limit = 5, mode = 'hybrid', debug = false } = {}) {
    const limitNum = Number.isFinite(Number(limit)) ? Math.trunc(Number(limit)) : 5;
    const effectiveLimit = Math.max(1, Math.min(this.options.maxResults, limitNum));
    if (!SUPPORTED_LOCALES.includes(locale)) {
      return { status: 'invalid_request', error: 'unsupported_locale', locale: String(locale), mode, results: [] };
    }
    if (!['hybrid', 'lexical', 'semantic'].includes(mode)) {
      return { status: 'invalid_request', error: 'invalid_mode', locale, mode: String(mode), results: [] };
    }
    const normalized = normalizeQueryInput(rawQuery);
    if (!normalized.ok) {
      return { status: 'invalid_request', error: normalized.error, locale, mode, results: [] };
    }
    const query = normalized.query;
    const notices = detectNotices(query);
    const embedderAvailable = Boolean(this.embedder && typeof this.embedder.embedQueries === 'function');
    let semanticUsed = false;
    let modelFallback = false;
    let actualMode = mode;
    if (mode !== 'lexical' && !embedderAvailable) {
      modelFallback = true;
      actualMode = 'lexical';
    }

    // ---- 1) Exact identifier guardrails (hard filters) ----
    const nctIds = extractNctIds(query);
    const exonRanges = extractExonRanges(query);
    const drugGroups = detectDrugGroups(query);
    const filters = [];
    let candidateDocs = this.documents;
    if (nctIds.length > 0) {
      filters.push({ type: 'nct', values: nctIds });
      candidateDocs = candidateDocs.filter((d) => (d.nct_ids || []).some((n) => nctIds.includes(n)));
    }
    if (exonRanges.length > 0) {
      filters.push({ type: 'exon', values: exonRanges });
      candidateDocs = candidateDocs.filter((d) => docMatchesExonRanges(this.docMeta.get(d.document_id).exonNumbers, exonRanges));
    }
    if (drugGroups.length > 0) {
      filters.push({ type: 'drug', values: drugGroups });
      candidateDocs = candidateDocs.filter((d) => this.docMeta.get(d.document_id).aliasGroups.some((g) => drugGroups.includes(g)));
    }

    // ---- 2) Locale preference + labeled English fallback ----
    let pool = candidateDocs.filter((d) => d.locale === locale);
    let languageFallback = false;
    if (pool.length === 0) {
      const englishPool = candidateDocs.filter((d) => d.locale === 'en');
      if (englishPool.length > 0) {
        pool = englishPool;
        languageFallback = true;
      }
    }

    const semanticMin = this.options.semanticMinByLocale?.[locale] ?? this.options.semanticMin;
    const debugInfo = debug
      ? {
          query,
          filters,
          poolSize: pool.length,
          languageFallback,
          thresholds: {
            semanticMin,
            lexicalMin: this.options.lexicalMin,
            lexicalMinTerms: this.options.lexicalMinTerms,
            lexicalStrongMin: this.options.lexicalStrongMin,
            relativeGap: this.options.relativeGap,
          },
        }
      : null;

    const emptyResponse = (extra = {}) => ({
      status: 'no_results',
      locale,
      mode: extra.mode ?? actualMode,
      ...(modelFallback ? { modelFallback: true } : {}),
      ...(notices.length > 0 ? { notices } : {}),
      results: [],
      ...(debug ? { _debug: { ...debugInfo, ...extra.debug, modelFallback } } : {}),
    });

    if (pool.length === 0) return emptyResponse({ mode: actualMode });

    // ---- 3) Candidate chunks ----
    const allowedChunkIds = new Set();
    const allowedChunkIndices = [];
    for (const doc of pool) {
      for (const idx of this.chunksByDoc.get(doc.document_id)) {
        allowedChunkIds.add(this.chunks[idx].chunk_id);
        allowedChunkIndices.push(idx);
      }
    }

    // ---- 4) Lexical BM25 scores ----
    const stopwords = stopwordsForLocale(locale);
    const { tokens: queryTokens } = tokenizeQuery(query, locale, stopwords);
    const lexDocScores = new Map();
    for (const hit of this.bm25.search(queryTokens, { allowedIds: allowedChunkIds, limit: 5000 })) {
      const chunk = this.chunks[this.chunkIndexById.get(hit.id)];
      const prev = lexDocScores.get(chunk.document_id) || 0;
      if (hit.score > prev) lexDocScores.set(chunk.document_id, hit.score);
    }
    const matchedLexTerms = this.bm25.countMatchedTerms(queryTokens, allowedChunkIds);

    // ---- 5) Semantic E5 cosine scores (local embedder; falls back to lexical on failure) ----
    const semDocScores = new Map();
    if (mode !== 'lexical' && embedderAvailable) {
      try {
        const [queryVector] = await this.embedder.embedQueries([query]);
        if (!queryVector || queryVector.length !== this.dimension) throw new Error('Unexpected query vector dimension');
        semanticUsed = true;
        const dim = this.dimension;
        const vectors = this.vectors;
        for (const idx of allowedChunkIndices) {
          const chunk = this.chunks[idx];
          const offset = idx * dim;
          let score = 0;
          for (let d = 0; d < dim; d++) score += queryVector[d] * vectors[offset + d];
          const prev = semDocScores.get(chunk.document_id);
          if (prev === undefined || score > prev) semDocScores.set(chunk.document_id, score);
        }
      } catch {
        modelFallback = true;
      }
    }
    if (mode !== 'lexical' && !semanticUsed) {
      actualMode = 'lexical';
      modelFallback = true;
    } else {
      actualMode = mode;
    }

    // ---- 6) Rankings ----
    const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const semRanked = [...pool]
      .filter((d) => semDocScores.has(d.document_id))
      .map((d) => ({ id: d.document_id, score: semDocScores.get(d.document_id) }))
      .sort((a, b) => b.score - a.score || byId(a, b));
    const lexRanked = [...pool]
      .filter((d) => (lexDocScores.get(d.document_id) || 0) > 0)
      .map((d) => ({ id: d.document_id, score: lexDocScores.get(d.document_id) }))
      .sort((a, b) => b.score - a.score || byId(a, b));

    const semRank = new Map(semRanked.map((r, i) => [r.id, i + 1]));
    const lexRank = new Map(lexRanked.map((r, i) => [r.id, i + 1]));
    const { rrfK, wLexical, wSemantic, lexicalMin, lexicalMinTerms, lexicalStrongMin, relativeGap } = this.options;
    const hasIdentifierFilter = filters.length > 0;
    const topSem = semRanked[0]?.score ?? null;
    const topLex = lexRanked[0]?.score ?? null;
    const lexicalGate =
      topLex !== null &&
      topLex >= lexicalMin &&
      (matchedLexTerms >= lexicalMinTerms || topLex >= lexicalStrongMin);
    let finalRanked = [];

    if (actualMode === 'lexical') {
      if (hasIdentifierFilter || lexicalGate) {
        finalRanked = lexRanked.filter((r) => r.score >= topLex * relativeGap);
      }
    } else if (actualMode === 'semantic') {
      if (hasIdentifierFilter) {
        finalRanked = semRanked;
      } else if (topSem !== null && topSem >= semanticMin) {
        finalRanked = semRanked.filter((r) => r.score >= semanticMin);
      }
    } else {
      // Hybrid gate: exact-identifier filters are self-validating; otherwise the
      // semantic score must clear the calibrated locale floor. Lexical-only
      // evidence is used only when the semantic model is unavailable (fallback).
      const passes =
        hasIdentifierFilter ||
        (semanticUsed && topSem !== null && topSem >= semanticMin) ||
        (!semanticUsed && lexicalGate);
      if (passes) {
        const fused = [];
        for (const doc of pool) {
          const id = doc.document_id;
          if (!hasIdentifierFilter && semanticUsed && (semDocScores.get(id) ?? -1) < semanticMin) continue;
          let score = 0;
          if (semRank.has(id)) score += wSemantic / (rrfK + semRank.get(id));
          if (lexRank.has(id)) score += wLexical / (rrfK + lexRank.get(id));
          if (score > 0) fused.push({ id, score });
        }
        fused.sort((a, b) => b.score - a.score || byId(a, b));
        if (fused.length > 0) {
          const top = fused[0].score;
          finalRanked = fused.filter((r) => r.score >= top * relativeGap);
        }
      }
    }

    if (finalRanked.length === 0) {
      return emptyResponse({
        mode: actualMode,
        debug: {
          modelFallback,
          semanticTop: topSem,
          lexicalTop: topLex,
          matchedLexTerms,
          queryTokens,
          semanticScores: semRanked.slice(0, 10),
          lexicalScores: lexRanked.slice(0, 10),
          reason: 'relevance_gate',
        },
      });
    }

    const results = finalRanked.slice(0, effectiveLimit).map((r) => {
      const doc = this.docById.get(r.id);
      const result = {
        id: doc.document_id,
        type: doc.source_type,
        locale: doc.locale,
        title: doc.title,
        description: doc.description,
        url: doc.url,
        isLanguageFallback: Boolean(languageFallback && doc.locale !== locale),
      };
      if (doc.modified_at || doc.published_at) result.updatedAt = doc.modified_at || doc.published_at;
      if (doc.nct_ids && doc.nct_ids.length > 0) result.nctIds = doc.nct_ids;
      return result;
    });

    const response = {
      status: 'ok',
      locale,
      mode: actualMode,
      ...(modelFallback ? { modelFallback: true } : {}),
      ...(notices.length > 0 ? { notices } : {}),
      results,
    };
    if (debug) {
      const usedIds = new Set(finalRanked.slice(0, effectiveLimit).map((r) => r.id));
      response._debug = {
        ...debugInfo,
        mode: actualMode,
        modelFallback,
        semanticTop: topSem,
        lexicalTop: topLex,
        matchedLexTerms,
        queryTokens,
        semanticScores: semRanked.slice(0, 10),
        lexicalScores: lexRanked.slice(0, 10),
        fusedScores: finalRanked.slice(0, 10),
        returned: [...usedIds],
      };
    }
    return response;
  }
}
