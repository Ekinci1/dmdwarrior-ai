/**
 * Hybrid search engine (Phase 1 prototype, extended in Phase 3).
 *   lexical BM25 + E5 semantic cosine + Reciprocal Rank Fusion + exact-identifier
 *   guardrails + locale preference with labeled English fallback + relevance gate.
 *
 * Two snapshot forms are supported:
 *  - Phase 3+ snapshots with compact precomputed `lexical` index and chunk ranges
 *    on documents (no chunks/text needed at runtime -> low memory, fast startup).
 *  - Phase 1/2 snapshots without lexical index: legacy in-memory BM25 built from
 *    chunks (kept for tests and rollback compatibility).
 *
 * The engine only returns records that exist in the loaded index snapshot; it
 * never generates titles, descriptions, URLs or medical answers.
 */
import { SUPPORTED_LOCALES, normalizeQueryInput, tokenize, tokenizeQuery } from './text.js';
import { stopwordsForLocale } from './stopwords.js';
import { BM25Index } from './bm25.js';
import { CompactLexicalIndex } from './lexical-index.js';
import {
  detectDrugGroups,
  extractNctIds,
  extractExonRanges,
  extractDocExonNumbers,
  docMatchesExonRanges,
} from './identifiers.js';
import { detectNotices } from './guardrails.js';
import { isDefinitionQuery, isExonToolIntent, classifyQueryIntent } from './intents.js';
import { expandQuery } from './expansions.js';
import { readExcerptChunk, selectSafeExcerpt } from './excerpts.js';
import { ALLOWED_SOURCE_TYPES } from './text.js';

export { ALLOWED_SOURCE_TYPES };

/**
 * Calibration note (Phase 1 sample set; re-validated on the full corpus in Phase 3):
 * per-locale semantic floors sit between the highest off-topic top score and the
 * lowest positive top score. See docs/phases/PHASE-3-SEARCH-REPORT.md.
 */
export const DEFAULT_SEMANTIC_MIN_BY_LOCALE = {
  en: 0.84,
  tr: 0.85,
  zh: 0.88,
  hi: 0.83,
  es: 0.85,
  fr: 0.85,
  de: 0.84,
  pt: 0.86,
  ru: 0.83,
  ar: 0.84,
};

export const DEFAULT_SEARCH_OPTIONS = {
  fusion: 'weighted', // 'weighted' (semantic score + small normalized lexical tie-breaker) or 'rrf'
  lexicalBoostAlpha: 0.003,
  rrfK: 60,
  wLexical: 1.0,
  wSemantic: 1.0,
  semanticMin: 0.85,
  semanticMinByLocale: DEFAULT_SEMANTIC_MIN_BY_LOCALE,
  lexicalMin: 2.0,
  lexicalMinTerms: 2,
  lexicalMinCoverage: 0.8,
  lexicalMinTermsLarge: 3,
  lexicalMinCoverageLarge: 0.6,
  filterTrialBoost: 0.03, // when a drug alias or NCT filter is active, prefer clinical_trial pages slightly
  definitionBoost: 0.01, // definition-style queries ("what is X", "X nedir", ...) prefer dictionary terms
  exonToolBoost: 0.015, // exon deletion/duplication queries prefer Exon Deletion Tool pages
  // Phase 9: bounded intent-aware source selection boosts (never hard filters).
  intentTrialBoost: 0.02,
  intentArticleBoost: 0.012,
  intentCareBoost: 0.01,
  intentDrugTrialBoost: 0.01,
  intentToolBoost: 0.012,
  intentDictionaryBoost: 0.008,
  maxRelatedLinks: 3, // optional verified related links attached to tool results
  // Phase 7 calibration: names/rare acronyms can have slightly lower semantic scores
  // while having exact lexical evidence in title/body. These guards let strong lexical
  // evidence rescue a query/document only within a narrow semantic grace window, so
  // off-topic queries remain empty.
  semanticLexicalGrace: 0.02, // hybrid gate: lexicalGate may pass if topSem >= semanticMin - grace
  lexicalRescueMin: 0.8, // normalized lexical score required to rescue a doc
  lexicalRescueSemanticGrace: 0.05, // rescued doc must be within semanticMin - grace
  titleMatchMaxDocs: 5, // query token in <= N pool titles counts as a rare title match
  titleGateSemanticGrace: 0.08, // rare title match may pass the hybrid gate within this semantic grace
  titleDocSemanticGrace: 0.1, // rare-title-matched doc may be included within this semantic grace
  titleMatchBoost: 0.01, // small ranking boost for docs whose title matches a rare query token
  relativeGap: 0.55,
  maxResults: 5,
};

export class SearchEngine {
  /**
   * @param {object} snapshot { manifest, documents, chunks?, vectors, lexical? }
   * @param {{embedder?: object|null, options?: object}} [deps]
   */
  constructor({ manifest, documents, chunks = null, vectors, lexical = null, excerpts = null }, { embedder = null, options = {} } = {}) {
    this.manifest = manifest;
    this.documents = documents;
    this.vectors = vectors;
    this.excerpts = excerpts;
    this.embedder = embedder;
    this.options = { ...DEFAULT_SEARCH_OPTIONS, ...options };
    this.dimension = manifest.embedding_dim;

    this.docById = new Map();
    this.docIndexById = new Map();
    this.docByUrlKey = new Map();
    this.titleTokensByDoc = new Map();
    documents.forEach((doc, idx) => {
      this.docById.set(doc.document_id, doc);
      this.docIndexById.set(doc.document_id, idx);
      this.docByUrlKey.set(String(doc.url).replace(/\/+$/, ''), doc);
      this.titleTokensByDoc.set(doc.document_id, new Set(tokenize(String(doc.title ?? ''), doc.locale)));
    });

    // Chunk ranges per document (chunks are contiguous per document in all snapshots).
    this.docRanges = new Map();
    const hasRanges = documents.every((d) => Number.isInteger(d.chunk_start) && Number.isInteger(d.chunk_count));
    if (hasRanges) {
      let expectedNext = 0;
      for (const doc of documents) {
        if (doc.chunk_start !== expectedNext) throw new Error(`Non-contiguous chunk_start for ${doc.document_id}`);
        this.docRanges.set(doc.document_id, { start: doc.chunk_start, count: doc.chunk_count });
        expectedNext += doc.chunk_count;
      }
      this.totalChunks = expectedNext;
    } else {
      if (!Array.isArray(chunks)) throw new Error('Snapshot has neither document chunk ranges nor chunks');
      this.totalChunks = chunks.length;
      const temp = new Map();
      chunks.forEach((c, i) => {
        const r = temp.get(c.document_id);
        if (!r) temp.set(c.document_id, { start: i, count: 1, last: i });
        else { r.count++; r.last = i; }
      });
      for (const doc of documents) {
        const r = temp.get(doc.document_id);
        if (!r || r.last - r.start + 1 !== r.count) throw new Error(`Non-contiguous chunks for ${doc.document_id}`);
        this.docRanges.set(doc.document_id, { start: r.start, count: r.count });
      }
    }

    this._chunks = Array.isArray(chunks) ? chunks : null;
    this._chunkIndexById = this._chunks ? new Map(this._chunks.map((c, i) => [c.chunk_id, i])) : null;
    this.chunkDocByIdx = new Array(this.totalChunks);
    for (const doc of documents) {
      const r = this.docRanges.get(doc.document_id);
      for (let i = r.start; i < r.start + r.count; i++) this.chunkDocByIdx[i] = doc.document_id;
    }

    // Per-document guardrail metadata (precomputed at build time for new snapshots).
    this.docMeta = new Map();
    let legacyLexicalText = null; // only used when a document lacks precomputed alias/exon metadata
    if (Array.isArray(chunks) && documents.some((d) => !Array.isArray(d.alias_groups) || !Array.isArray(d.exon_numbers))) {
      legacyLexicalText = new Map(documents.map((d) => [d.document_id, []]));
      chunks.forEach((c) => {
        if (this.docRanges.has(c.document_id)) legacyLexicalText.get(c.document_id).push(c.text);
      });
    }
    for (const doc of documents) {
      const chunkTexts = legacyLexicalText ? legacyLexicalText.get(doc.document_id) : [];
      const exonNumbers = Array.isArray(doc.exon_numbers) ? doc.exon_numbers : extractDocExonNumbers(doc);
      const aliasGroups = Array.isArray(doc.alias_groups) ? doc.alias_groups : detectDrugGroups([doc.source_id, doc.title, doc.description, ...chunkTexts].join(' '));
      this.docMeta.set(doc.document_id, { exonNumbers, aliasGroups });
    }

    // Lexical index: compact precomputed (Phase 3) or legacy in-memory BM25.
    if (lexical && lexical.meta && lexical.buffer) {
      this.compactLexical = new CompactLexicalIndex({ meta: lexical.meta, buffer: lexical.buffer, documents });
      this.bm25 = null;
      this.chunkToDocId = null;
    } else {
      this.compactLexical = null;
      if (!Array.isArray(chunks)) throw new Error('Snapshot needs compact lexical index or chunks');
      this.chunkToDocId = chunks.map((c) => c.document_id);
      this.bm25 = new BM25Index();
      for (const doc of documents) {
        const stopwords = stopwordsForLocale(doc.locale);
        const bm25IndexText = `${doc.title}\n${doc.title}\n${doc.description}\n${(doc.nct_ids || []).join(' ')}`;
        const baseTokens = tokenize(bm25IndexText, doc.locale).filter((t) => !stopwords.has(t));
        const range = this.docRanges.get(doc.document_id);
        for (let idx = range.start; idx < range.start + range.count; idx++) {
          const chunk = chunks[idx];
          const chunkTokens = tokenize(chunk.text, doc.locale).filter((t) => !stopwords.has(t));
          this.bm25.addDocument(chunk.chunk_id, [...baseTokens, ...chunkTokens]);
        }
      }
      this.bm25.finalize();
    }
  }

  get hasEmbedder() {
    return Boolean(this.embedder && typeof this.embedder.embedQueries === 'function');
  }

  get usesCompactLexical() {
    return Boolean(this.compactLexical);
  }

  /**
   * @param {string} rawQuery
   * @param {{locale?: string, limit?: number, mode?: 'hybrid'|'lexical'|'semantic', sourceType?: 'all'|'article'|'clinical_trial'|'dictionary'|'tool', debug?: boolean}} [params]
   */
  async search(rawQuery, { locale = 'en', limit = 5, mode = 'hybrid', sourceType = 'all', debug = false } = {}) {
    const limitNum = Number.isFinite(Number(limit)) ? Math.trunc(Number(limit)) : 5;
    const effectiveLimit = Math.max(1, Math.min(this.options.maxResults, limitNum));
    if (!SUPPORTED_LOCALES.includes(locale)) {
      return { status: 'invalid_request', error: 'unsupported_locale', locale: String(locale), mode, results: [] };
    }
    if (!['hybrid', 'lexical', 'semantic'].includes(mode)) {
      return { status: 'invalid_request', error: 'invalid_mode', locale, mode: String(mode), results: [] };
    }
    if (sourceType !== 'all' && !ALLOWED_SOURCE_TYPES.includes(sourceType)) {
      return { status: 'invalid_request', error: 'invalid_source_type', locale, mode, results: [] };
    }
    const normalized = normalizeQueryInput(rawQuery);
    if (!normalized.ok) {
      return { status: 'invalid_request', error: normalized.error, locale, mode, results: [] };
    }
    const query = normalized.query;
    const intentInfo = classifyQueryIntent(query, locale);
    // Phase 7: lay-phrase expansion for retrieval only (never for answers/guardrails).
    const expandedQuery = expandQuery(query, locale);
    const searchQuery = expandedQuery.query;
    const notices = detectNotices(query);
    const embedderAvailable = this.hasEmbedder;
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
    if (sourceType !== 'all') {
      filters.push({ type: 'sourceType', values: [sourceType] });
      candidateDocs = candidateDocs.filter((d) => d.source_type === sourceType);
    }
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
          sourceType,
          intent: { primary: intentInfo.primary, intents: intentInfo.intents },
          poolSize: pool.length,
          languageFallback,
          thresholds: {
            semanticMin,
            lexicalMin: this.options.lexicalMin,
            lexicalMinTerms: this.options.lexicalMinTerms,
            lexicalMinCoverage: this.options.lexicalMinCoverage,
            lexicalMinTermsLarge: this.options.lexicalMinTermsLarge,
            lexicalMinCoverageLarge: this.options.lexicalMinCoverageLarge,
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
    const allowedChunkIds = this.compactLexical ? null : new Set();
    const allowedChunkIndices = [];
    const allowedDocIndices = new Set();
    for (const doc of pool) {
      allowedDocIndices.add(this.docIndexById.get(doc.document_id));
      const range = this.docRanges.get(doc.document_id);
      for (let idx = range.start; idx < range.start + range.count; idx++) {
        allowedChunkIndices.push(idx);
        if (allowedChunkIds) allowedChunkIds.add(this._chunks[idx].chunk_id);
      }
    }

    // ---- 4) Lexical BM25 scores ----
    const stopwords = stopwordsForLocale(locale);
    const { tokens: queryTokens } = tokenizeQuery(searchQuery, locale, stopwords);
    const lexDocScores = new Map();
    let matchedLexTerms;
    if (this.compactLexical) {
      const byDocIndex = this.compactLexical.search(locale, queryTokens, allowedDocIndices);
      for (const [docIdx, score] of byDocIndex) lexDocScores.set(this.documents[docIdx].document_id, score);
      matchedLexTerms = this.compactLexical.countMatchedTerms(locale, queryTokens, allowedDocIndices);
    } else {
      // Legacy path (Phase 1/2 snapshots without a precomputed lexical index).
      for (const hit of this.bm25.search(queryTokens, { allowedIds: allowedChunkIds, limit: 5000 })) {
        const chunkIdx = this._chunkIndexById.get(hit.id);
        const docId = this._chunks[chunkIdx].document_id;
        const prev = lexDocScores.get(docId) || 0;
        if (hit.score > prev) lexDocScores.set(docId, hit.score);
      }
      matchedLexTerms = this.bm25.countMatchedTerms(queryTokens, allowedChunkIds);
    }

    // ---- 5) Semantic E5 cosine scores (local embedder; falls back to lexical on failure) ----
    const semDocScores = new Map();
    const bestChunkByDoc = new Map();
    if (mode !== 'lexical' && embedderAvailable) {
      try {
        const [queryVector] = await this.embedder.embedQueries([searchQuery]);
        if (!queryVector || queryVector.length !== this.dimension) throw new Error('Unexpected query vector dimension');
        semanticUsed = true;
        const dim = this.dimension;
        const vectors = this.vectors;
        for (const idx of allowedChunkIndices) {
          const docId = this.chunkDocByIdx[idx];
          const offset = idx * dim;
          let score = 0;
          for (let d = 0; d < dim; d++) score += queryVector[d] * vectors[offset + d];
          const prev = semDocScores.get(docId);
          if (prev === undefined || score > prev) {
            semDocScores.set(docId, score);
            bestChunkByDoc.set(docId, idx);
          }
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
    const {
      fusion, lexicalBoostAlpha, rrfK, wLexical, wSemantic, lexicalMin,
      lexicalMinTerms, lexicalMinCoverage, lexicalMinTermsLarge, lexicalMinCoverageLarge,
      filterTrialBoost, definitionBoost, exonToolBoost, maxRelatedLinks, relativeGap,
      semanticLexicalGrace, lexicalRescueMin, lexicalRescueSemanticGrace,
      titleMatchMaxDocs, titleGateSemanticGrace, titleDocSemanticGrace, titleMatchBoost,
      intentTrialBoost, intentArticleBoost, intentCareBoost, intentDrugTrialBoost, intentToolBoost, intentDictionaryBoost,
    } = this.options;
    const hasIdentifierFilter = filters.length > 0;
    // Type-aware ranking cues (Phase 4): prefer the relevant DMDWarrior app page for
    // the query intent, without excluding other sources from the candidate pool.
    const hasTrialPriorityFilter = filters.some((f) => f.type === 'drug' || f.type === 'nct');
    const hasExonFilter = filters.some((f) => f.type === 'exon');
    const definitionIntent = !hasIdentifierFilter && isDefinitionQuery(query);
    const exonToolIntent = hasExonFilter && isExonToolIntent(query);
    const queryTermCount = new Set(queryTokens).size;
    const lexCoverage = queryTermCount > 0 ? matchedLexTerms / queryTermCount : 0;
    const topSem = semRanked[0]?.score ?? null;
    const topLex = lexRanked[0]?.score ?? null;
    const lexicalGate =
      topLex !== null &&
      topLex >= lexicalMin &&
      ((matchedLexTerms >= lexicalMinTerms && lexCoverage >= lexicalMinCoverage) ||
        (matchedLexTerms >= lexicalMinTermsLarge && lexCoverage >= lexicalMinCoverageLarge) ||
        (matchedLexTerms === 1 && queryTermCount === 1));

    // Phase 7: rare query-token matches in page titles are strong entity signals
    // (e.g. "ENDEAVOR", "Ali Taghizadeh", expanded "kabızlık"). Only tokens that
    // occur in at most titleMatchMaxDocs titles of the locale pool qualify.
    const maxTitleDocs = Number.isFinite(titleMatchMaxDocs) ? titleMatchMaxDocs : 5;
    const titleCandidateTokens = new Set([...queryTokens].filter((t) => (
      [...t].length >= 3 || (locale === 'zh' && [...t].length >= 2)
    )));
    const titleTokenCounts = new Map();
    if (titleCandidateTokens.size > 0) {
      for (const doc of pool) {
        const titleTokens = this.titleTokensByDoc.get(doc.document_id);
        if (!titleTokens) continue;
        for (const token of titleCandidateTokens) {
          if (titleTokens.has(token)) titleTokenCounts.set(token, (titleTokenCounts.get(token) || 0) + 1);
        }
      }
    }
    const rareTitleTokens = new Set(
      [...titleTokenCounts.entries()].filter(([, count]) => count > 0 && count <= maxTitleDocs).map(([token]) => token),
    );
    const docHasTitleEvidence = (doc) => {
      if (rareTitleTokens.size === 0) return false;
      const titleTokens = this.titleTokensByDoc.get(doc.document_id);
      if (!titleTokens) return false;
      for (const token of rareTitleTokens) if (titleTokens.has(token)) return true;
      return false;
    };
    // For a title-match gate (not just a boost), require a page title to contain
    // all query tokens; this keeps generic weather/time words from passing the gate.
    const hasFullTitleMatch = queryTokens.length > 0 && pool.some((doc) => {
      const titleTokens = this.titleTokensByDoc.get(doc.document_id);
      if (!titleTokens) return false;
      for (const token of queryTokens) if (!titleTokens.has(token)) return false;
      return true;
    });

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
      // semantic score must clear the calibrated locale floor. Phase 7 adds narrow
      // lexical/title grace windows for names, acronyms and lay phrases.
      const lexicalGracePass =
        fusion === 'weighted' &&
        semanticUsed &&
        lexicalGate &&
        topSem !== null &&
        topSem >= semanticMin - semanticLexicalGrace;
      const titleGracePass =
        fusion === 'weighted' &&
        semanticUsed &&
        hasFullTitleMatch &&
        topSem !== null &&
        topSem >= semanticMin - titleGateSemanticGrace;
      const passes =
        hasIdentifierFilter ||
        (semanticUsed && topSem !== null && topSem >= semanticMin) ||
        lexicalGracePass ||
        titleGracePass ||
        (!semanticUsed && lexicalGate);
      if (passes) {
        const fused = [];
        if (fusion === 'weighted') {
          // Measured fusion (Phase 3): semantic cosine is the primary relevance
          // signal; lexical BM25 adds only a small bounded tie-breaker so noisy
          // lexical hits (e.g. cross-word CJK bigrams) cannot outrank the best
          // semantic matches. Hard identifier filters still restrict the pool.
          const lexDenom = topLex !== null && topLex > 0 ? topLex : 1;
          for (const doc of pool) {
            const id = doc.document_id;
            const sem = semDocScores.get(id);
            const lexNorm = (lexDocScores.get(id) || 0) / lexDenom;
            if (!hasIdentifierFilter && semanticUsed) {
              const semanticPass = (sem ?? -1) >= semanticMin;
              const lexicalRescue =
                lexicalGate &&
                lexNorm >= lexicalRescueMin &&
                (sem ?? -1) >= semanticMin - lexicalRescueSemanticGrace;
              const titleRescue =
                docHasTitleEvidence(doc) &&
                (sem ?? -1) >= semanticMin - titleDocSemanticGrace;
              if (!semanticPass && !lexicalRescue && !titleRescue) continue;
            }
            let typeBoost = 0;
            if (hasTrialPriorityFilter && doc.source_type === 'clinical_trial') typeBoost += filterTrialBoost;
            if (definitionIntent && doc.source_type === 'dictionary') typeBoost += definitionBoost;
            if (exonToolIntent && doc.source_type === 'tool') typeBoost += exonToolBoost;
            // Phase 9: bounded intent-aware source selection (ranking only, never excludes sources).
            if ((intentInfo.primary === 'country_clinical_research' || intentInfo.primary === 'clinical_trial_search' || intentInfo.intents.includes('clinical_trial_search')) && doc.source_type === 'clinical_trial') {
              typeBoost += intentTrialBoost;
            }
            if (intentInfo.intents.includes('research_news') && doc.source_type === 'article') typeBoost += intentArticleBoost;
            if (intentInfo.intents.includes('daily_care') && doc.source_type === 'article') typeBoost += intentCareBoost;
            if (intentInfo.primary === 'drug_treatment_search' && doc.source_type === 'clinical_trial') typeBoost += intentDrugTrialBoost;
            if (intentInfo.primary === 'exon_variant' && !hasExonFilter && doc.source_type === 'tool') typeBoost += intentToolBoost;
            if (intentInfo.primary === 'medical_term' && !definitionIntent && doc.source_type === 'dictionary') typeBoost += intentDictionaryBoost;
            const titleBoost = docHasTitleEvidence(doc) ? titleMatchBoost : 0;
            const score = (sem ?? 0) + lexicalBoostAlpha * lexNorm + typeBoost + titleBoost;
            if (score > 0) fused.push({ id, score });
          }
        } else {
          for (const doc of pool) {
            const id = doc.document_id;
            if (!hasIdentifierFilter && semanticUsed && (semDocScores.get(id) ?? -1) < semanticMin) continue;
            let score = 0;
            if (semRank.has(id)) score += wSemantic / (rrfK + semRank.get(id));
            if (lexRank.has(id)) score += wLexical / (rrfK + lexRank.get(id));
            if (score > 0) fused.push({ id, score });
          }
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

    const results = await Promise.all(finalRanked.slice(0, effectiveLimit).map(async (r) => {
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
      // Phase 9: safe source excerpt from the best-matching verified chunk.
      if (this.excerpts && semanticUsed) {
        const bestChunkIdx = bestChunkByDoc.get(doc.document_id);
        if (Number.isInteger(bestChunkIdx)) {
          try {
            const chunkText = await readExcerptChunk(this.excerpts, bestChunkIdx);
            const excerpt = selectSafeExcerpt(chunkText, queryTokens);
            if (excerpt) result.excerpt = excerpt;
          } catch { /* excerpt is optional; fall back to description */ }
        }
      }
      // Phase 4 app integration fields (only from published, verified source metadata).
      if (doc.trial) {
        const trial = {};
        for (const key of ['studyTitle', 'sponsor', 'status', 'statusUrl']) {
          if (typeof doc.trial[key] === 'string' && doc.trial[key]) trial[key] = doc.trial[key];
        }
        if (Object.keys(trial).length > 0) result.trial = trial;
      }
      if (doc.term?.name) result.termName = doc.term.name;
      if (doc.tool?.relatedLinks?.length) {
        const links = [];
        for (const relatedUrl of doc.tool.relatedLinks) {
          const target = this.docByUrlKey.get(String(relatedUrl).replace(/\/+$/, ''));
          if (!target) continue;
          links.push({ title: target.title, url: target.url, type: target.source_type });
          if (links.length >= (maxRelatedLinks ?? 3)) break;
        }
        if (links.length > 0) result.relatedLinks = links;
      }
      return result;
    }));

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
