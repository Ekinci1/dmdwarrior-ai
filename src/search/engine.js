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
import { SUPPORTED_LOCALES, normalizeQueryInput, tokenize, tokenizeQuery, foldToken } from './text.js';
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
import { resolveSearchPolicy, docVerifiedCountries, PATIENT_STORY_DOC_RE } from './source-policy.js';
import { expandQuery } from './expansions.js';
import { analyzeQueryFocus, createFocusMatcher, titleSpecificityPenalty, stripDomainPhrases } from './query-focus.js';
import { analyzeQueryConcepts, createConceptMatcher, combineFamilyEvidence } from './concepts.js';
import { readExcerptDocumentChunks, selectAnswerPassage, detectMedicalContextQuery, detectNonDosingMedicalContextQuery } from './excerpts.js';
import { buildAbbreviationIndex, matchQueryAbbreviations } from './abbreviations.js';
import { ALLOWED_SOURCE_TYPES } from './text.js';

export { ALLOWED_SOURCE_TYPES };

/**
 * Verified content date for chronological result ranking (Phase 9). Only
 * source-provided published/updated dates are used; index build time,
 * last_verified_at, crawl time or snapshot activation are never used.
 * Returns epoch ms or null for undated content.
 */
export function verifiedDocDateMs(doc) {
  for (const value of [doc?.modified_at, doc?.published_at]) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const ms = Date.parse(value.trim());
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

function tokensLooselyEqual(a, b) {
  if (a === b) return true;
  if (a.length < 3 || b.length < 3) return false;
  return a.startsWith(b) || b.startsWith(a);
}

// Natural-language interrogatives ask for the single best direct answer rather
// than a list of related sources; short keyword/listing queries (e.g. "exon
// skipping", "DMD nutrition") may return several tightly tied direct sources.
const INTERROGATIVE_QUERY_RE = /[?¿؟？]|\b(?:what|how|why|when|where|which|who|can|could|is|are|does|do|should|did|will|would)\b|(?:nedir|nasıl|nasil|neden|niçin|nicin|hangi|neler|nelere|kim|kaç)\b|(?:qué|cuál|cómo|quién|cuándo|dónde)\b|(?:qu'est-ce|comment|pourquoi|quel|quelle|quels|quelles|quand|où|qui)\b|(?:was|wie|warum|wann|wo|wer|welche|welcher|welches)\b|(?:o que|como|qual|quais|quem|onde|quando|por que)\b|(?:что|как|почему|когда|где|кто|какой|какая|какое|какие)\b|(?:ما|ماذا|كيف|لماذا|متى|أين|هل|أي)\b|(?:क्या|कैसे|क्यों|कब|कहाँ|कौन)\b|(?:什么|怎么|为什么|何时|哪里|哪个|是否|哪些|如何|吗)/iu;

/**
 * When a patient-story query names a person (e.g. "Aziz'in hikayesi"), keep
 * only story articles matching the named person. Name detection is generic:
 * query tokens that match some but not all story candidates (title,
 * description or stable source slug) identify a person; no URL/name hardcoding.
 */
export function filterPatientStoriesByPerson(storyDocs, queryTokens, locale = 'en', tokenizer = tokenize) {
  if (storyDocs.length <= 1) return storyDocs;
  // Use title + stable source slug (not free-text descriptions) so generic
  // words like "patients" in one translated description cannot be mistaken
  // for a person's name.
  const docTokens = storyDocs.map((d) => new Set([
    ...tokenizer(String(d.title ?? ''), locale),
    ...tokenizer(String(d.source_id ?? ''), 'en'),
  ]));
  const tokenMatchesDoc = (set, qt) => {
    for (const t of set) if (tokensLooselyEqual(t, qt)) return true;
    return false;
  };
  const nameTokens = queryTokens.filter((qt) => {
    if (!qt || qt.length < 2) return false;
    const df = docTokens.filter((set) => tokenMatchesDoc(set, qt)).length;
    return df > 0 && df < storyDocs.length;
  });
  if (nameTokens.length === 0) return storyDocs;
  const scored = storyDocs.map((doc, i) => ({
    doc,
    hits: nameTokens.filter((qt) => tokenMatchesDoc(docTokens[i], qt)).length,
  }));
  const maxHits = Math.max(...scored.map((s) => s.hits));
  if (maxHits <= 0) return storyDocs;
  return scored.filter((s) => s.hits === maxHits).map((s) => s.doc);
}

/**
 * Deterministic language-independent ordering for verified country clinical
 * trial listings: newest verified date first, then stable trial identity
 * (NCT id / source slug), never locale-specific relevance score. Deduplicates
 * by trial translation group so the same NCT cannot appear twice.
 */
export function orderVerifiedCountryTrials(docs) {
  const seen = new Set();
  const unique = [];
  for (const doc of docs) {
    const key = doc.translation_group_id || doc.source_id || doc.document_id;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(doc);
  }
  const identity = (doc) => doc.trial?.nctIds?.[0] || (doc.nct_ids || [])[0] || doc.source_id || doc.document_id;
  return unique.sort((a, b) => {
    const da = verifiedDocDateMs(a);
    const db = verifiedDocDateMs(b);
    if (da !== null && db === null) return -1;
    if (da === null && db !== null) return 1;
    if (da !== null && db !== null && da !== db) return db - da;
    const ka = String(identity(a));
    const kb = String(identity(b));
    if (ka !== kb) return ka < kb ? -1 : 1;
    return a.document_id < b.document_id ? -1 : a.document_id > b.document_id ? 1 : 0;
  });
}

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
  // Phase 9 chronology: before newest-first date ordering, keep only results
  // close to the top relevance score (or with rare title/entity evidence).
  // This prevents newer, only loosely related pages from burying the strongest
  // matches while still sorting the relevant set chronologically.
  chronologyRelevanceMargin: 0.01,
  // Phase 9 answer quality: bounded rerank scan + focus-aware relevance-first cutoff.
  rerankScanLimit: 40,
  focusRelativeFloor: 0.9,
  shortEntityFocusFloor: 0.7,
  shortEntityMaxTokens: 2,
  focusMinScore: 0.1,
  conceptMinEvidence: 0.3,
  conceptTitleTieMargin: 0.93,
  conceptVectorCacheMax: 512,
  conceptScanLimit: 20,
  semanticWeightRerank: 0.5,
  lexicalWeightRerank: 0.08,
  focusWeightRerank: 0.55,
  contextWeightRerank: 0.04,
  abbreviationBoost: 0.32,
  abbreviationExpansionBoost: 0.06,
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
    documents.forEach((doc, idx) => {
      this.docById.set(doc.document_id, doc);
      this.docIndexById.set(doc.document_id, idx);
      this.docByUrlKey.set(String(doc.url).replace(/\/+$/, ''), doc);
    });

    // Chunk ranges per document (chunks are contiguous per document in all snapshots).
    this.docRanges = new Map();
    // Bounded cache of canonical concept vectors only (never raw user queries).
    this._conceptVectorCache = new Map();
    this._conceptVectorCacheModel = null;
    // Lazily built, snapshot-local abbreviation indexes (per locale).
    this._abbreviationIndexCache = new Map();
    this._abbreviationIndexPromises = new Map();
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
   * Build (once per locale per snapshot) an abbreviation index from published
   * Dictionary term names and chunk text. Chunk text is read from this engine's
   * own excerpts sidecar (file-backed in production) or legacy chunks.
   */
  async _abbreviationIndexFor(locale) {
    if (this._abbreviationIndexCache.has(locale)) return this._abbreviationIndexCache.get(locale);
    if (this._abbreviationIndexPromises.has(locale)) return this._abbreviationIndexPromises.get(locale);
    const promise = (async () => {
      const dictDocs = this.documents.filter((doc) => doc.locale === locale && doc.source_type === 'dictionary' && doc.term?.name);
      const textsByDoc = new Map();
      if (this.excerpts && Array.isArray(this.excerpts.offsets)) {
        try {
          const scanned = await readExcerptDocumentChunks(this.excerpts, dictDocs);
          for (const [docId, texts] of scanned) {
            textsByDoc.set(docId, texts.filter((text) => typeof text === 'string'));
          }
        } catch { /* fall back to metadata-only extraction */ }
      } else if (Array.isArray(this._chunks)) {
        for (const doc of dictDocs) {
          const range = this.docRanges.get(doc.document_id);
          if (!range) continue;
          const texts = [];
          for (let i = range.start; i < range.start + range.count; i++) {
            if (this._chunks[i]?.text) texts.push(this._chunks[i].text);
          }
          textsByDoc.set(doc.document_id, texts);
        }
      }
      return buildAbbreviationIndex({ documents: dictDocs, locale, textsByDoc });
    })();
    this._abbreviationIndexPromises.set(locale, promise);
    try {
      const index = await promise;
      this._abbreviationIndexCache.set(locale, index);
      return index;
    } catch {
      return buildAbbreviationIndex({ documents: [], locale, textsByDoc: new Map() });
    } finally {
      this._abbreviationIndexPromises.delete(locale);
    }
  }

  conceptCacheStats() {
    return { size: this._conceptVectorCache.size, max: this.options.conceptVectorCacheMax, modelKey: this._conceptVectorCacheModel };
  }

  /**
   * Return canonical concept vectors, embedding only cache misses. Keys include
   * locale and embedding model/dimension; the cache is cleared when the model
   * key changes and never stores raw query text.
   */
  async _conceptVectorsFor(texts, locale) {
    const modelKey = `${this.embedder?.modelId || this.manifest?.embedding_model || 'model'}:${this.dimension}`;
    if (this._conceptVectorCacheModel !== modelKey) {
      this._conceptVectorCache.clear();
      this._conceptVectorCacheModel = modelKey;
    }
    const keys = texts.map((text) => `${modelKey}:${locale}:${String(text).normalize('NFKC').toLowerCase()}`);
    const out = new Array(keys.length);
    const missingIdx = [];
    const missingTexts = [];
    keys.forEach((key, i) => {
      if (this._conceptVectorCache.has(key)) out[i] = this._conceptVectorCache.get(key);
      else { missingIdx.push(i); missingTexts.push(texts[i]); }
    });
    if (missingTexts.length > 0) {
      const embedded = await this.embedder.embedQueries(missingTexts);
      const max = Math.max(1, Number(this.options.conceptVectorCacheMax) || 512);
      missingIdx.forEach((originalIdx, j) => {
        const vec = embedded[j];
        if (!vec) return;
        if (!this._conceptVectorCache.has(keys[originalIdx]) && this._conceptVectorCache.size >= max) {
          const oldest = this._conceptVectorCache.keys().next().value;
          if (oldest !== undefined) this._conceptVectorCache.delete(oldest);
        }
        const safeVec = vec instanceof Float32Array ? vec : Float32Array.from(vec);
        this._conceptVectorCache.set(keys[originalIdx], safeVec);
        out[originalIdx] = safeVec;
      });
    }
    return out.filter(Boolean);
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
    const definitionLookup = isDefinitionQuery(query, locale);
    // Phase 7: lay-phrase expansion for retrieval only (never for answers/guardrails).
    const expandedQuery = expandQuery(query, locale);
    const searchQuery = expandedQuery.query;
    const stopwords = stopwordsForLocale(locale);
    const baseQuery = tokenizeQuery(query, locale, stopwords);
    const queryFocus = analyzeQueryFocus(expandedQuery.expanded ? searchQuery : query, locale, baseQuery.tokens);
    const conceptInfo = analyzeQueryConcepts(query, locale);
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

    // ---- 1b) Intent-based source/country/status constraints (Phase 9 relevance) ----
    const policy = resolveSearchPolicy({ intentInfo, query, explicitSourceType: sourceType });
    if (policy.sourceTypes) {
      filters.push({ type: 'intent_source', values: policy.sourceTypes, reason: policy.reason });
      candidateDocs = candidateDocs.filter((d) => policy.sourceTypes.includes(d.source_type));
    }
    if (policy.countries && policy.countries.length > 0) {
      filters.push({ type: 'country', values: policy.countries });
      candidateDocs = candidateDocs.filter((d) => d.source_type !== 'clinical_trial' || docVerifiedCountries(d).some((c) => policy.countries.includes(c)));
    }
    if (policy.statuses && policy.statuses.length > 0) {
      filters.push({ type: 'status', values: policy.statuses });
      candidateDocs = candidateDocs.filter((d) => d.source_type !== 'clinical_trial' || policy.statuses.includes(d.trial?.status));
    }
    if (policy.reason === 'patient_story') {
      const storyDocs = candidateDocs.filter((d) => PATIENT_STORY_DOC_RE.test(`${d.title}\n${d.source_id}`));
      if (storyDocs.length > 0) {
        filters.push({ type: 'story_topic', values: ['patient_story'] });
        const baseQueryTokens = tokenizeQuery(query, locale, stopwordsForLocale(locale)).tokens;
        const personDocs = filterPatientStoriesByPerson(storyDocs, baseQueryTokens, locale);
        if (personDocs.length !== storyDocs.length) filters.push({ type: 'story_person', values: baseQueryTokens });
        candidateDocs = personDocs;
      }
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
    const hasIdentifierFilterEarly = filters.some((f) => f.type === 'nct' || f.type === 'exon' || f.type === 'drug');
    const countryListingEarly = policy.reason === 'country_clinical_research'
      && Array.isArray(policy.countries) && policy.countries.length > 0
      && Array.isArray(policy.sourceTypes) && policy.sourceTypes.length === 1 && policy.sourceTypes[0] === 'clinical_trial';
    // Concept mode is additive to hybrid retrieval. It is disabled for exact
    // identifier guardrails, chronological news, patient-story policy and
    // verified country listings, which have their own ordering contracts.
    const conceptModeEarly = conceptInfo.hasConcepts
      && !hasIdentifierFilterEarly
      && policy.reason !== 'research_news'
      && policy.reason !== 'patient_story'
      && !countryListingEarly;
    const conceptMode = conceptModeEarly;
    const debugInfo = debug
      ? {
          query,
          filters,
          sourceType,
          concept: {
            families: conceptInfo.families,
            positive: conceptInfo.positiveConceptIds,
            negated: conceptInfo.negatedConceptIds,
            vector_queries: conceptInfo.vectorQueries,
          },
          policy: { source_types: policy.sourceTypes, countries: policy.countries, statuses: policy.statuses, reason: policy.reason },
          intent: { primary: intentInfo.primary, intents: intentInfo.intents, countries: intentInfo.countries || [] },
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

    // ---- 2b) Source-grounded abbreviation / expansion evidence ----
    // Only published Dictionary metadata/chunks feed this index. Exact identifier
    // queries keep their own guardrails and are never rerouted by abbreviations.
    let abbreviationMatches = new Map();
    const abbreviationEnabled = !hasIdentifierFilterEarly
      && (sourceType === 'all' || sourceType === 'dictionary')
      && policy.reason !== 'patient_story'
      && policy.reason !== 'research_news'
      && !countryListingEarly;
    if (abbreviationEnabled && (this.excerpts || this._chunks || pool.some((d) => d.source_type === 'dictionary' && d.term?.name))) {
      const indexLocale = pool[0]?.locale || locale;
      let abbrevIndex;
      try { abbrevIndex = await this._abbreviationIndexFor(indexLocale); } catch { /* optional */ }
      if (abbrevIndex && abbrevIndex.entries.length > 0) {
        const allowedDocIds = new Set(pool.map((d) => d.document_id));
        const result = matchQueryAbbreviations({
          query,
          locale: indexLocale,
          index: abbrevIndex,
          allowedDocIds,
          focusTokens: queryFocus.focusTokens,
          definitionLookup,
        });
        if (result.ambiguous.length > 0) {
          if (debug) {
            debugInfo.abbreviation = {
              matches: [],
              ambiguous: result.ambiguous,
              gets_clarification: true,
            };
          }
          return emptyResponse({
            mode: actualMode,
            debug: debug ? { abbreviation: { matches: [], ambiguous: result.ambiguous, gets_clarification: true } } : {},
          });
        }
        abbreviationMatches = result.matches;
        if (debug) {
          debugInfo.abbreviation = {
            matches: [...abbreviationMatches.entries()].map(([id, evidence]) => ({ id, ...evidence })),
            ambiguous: [],
          };
        }
      }
    }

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

    // ---- 4b) Concept canonical lexical evidence (retrieval-only, no index change) ----
    const conceptLexDocScores = new Map();
    if (conceptMode && conceptInfo.conceptLexTokens.length > 0) {
      if (this.compactLexical) {
        const byDocIndex = this.compactLexical.search(locale, conceptInfo.conceptLexTokens, allowedDocIndices);
        for (const [docIdx, score] of byDocIndex) conceptLexDocScores.set(this.documents[docIdx].document_id, score);
      } else {
        for (const hit of this.bm25.search(conceptInfo.conceptLexTokens, { allowedIds: allowedChunkIds, limit: 5000 })) {
          const chunkIdx = this._chunkIndexById.get(hit.id);
          const docId = this._chunks[chunkIdx].document_id;
          const prev = conceptLexDocScores.get(docId) || 0;
          if (hit.score > prev) conceptLexDocScores.set(docId, hit.score);
        }
      }
    }
    const topConceptLex = conceptLexDocScores.size > 0 ? Math.max(...conceptLexDocScores.values()) : null;
    const conceptLexGate = conceptMode && topConceptLex !== null && topConceptLex > 0;

    // ---- 5) Semantic E5 cosine scores (local embedder; falls back to lexical on failure) ----
    const semDocScores = new Map();
    if (mode !== 'lexical' && embedderAvailable) {
      try {
        const [queryVector] = await this.embedder.embedQueries([searchQuery]);
        if (!queryVector || queryVector.length !== this.dimension) throw new Error('Unexpected query vector dimension');
        semanticUsed = true;
        const dim = this.dimension;
        const vectors = this.vectors;
        const scoreWithVector = (vec) => {
          if (!vec || vec.length !== dim) return;
          for (const idx of allowedChunkIndices) {
            const docId = this.chunkDocByIdx[idx];
            const offset = idx * dim;
            let score = 0;
            for (let d = 0; d < dim; d++) score += vec[d] * vectors[offset + d];
            const prev = semDocScores.get(docId);
            if (prev === undefined || score > prev) semDocScores.set(docId, score);
          }
        };
        scoreWithVector(queryVector);
        // Conditional canonical concept vector support: only needed when the
        // raw query semantic top is not already comfortably above threshold.
        // The cache stores canonical concept vectors only (bounded, model-keyed).
        if (conceptMode && conceptInfo.vectorQueries.length > 0) {
          const rawTopSem = semDocScores.size > 0 ? Math.max(...semDocScores.values()) : 0;
          if (rawTopSem < semanticMin + 0.02) {
            try {
              const extraVectors = await this._conceptVectorsFor(conceptInfo.vectorQueries.slice(0, 3), locale);
              for (const vec of extraVectors) scoreWithVector(vec);
            } catch { /* concept vectors are optional; raw semantic stays valid */ }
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

    // ---- 6) Relevance-first candidate reranking (Phase 9 answer quality) ----
    const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const semRanked = [...pool]
      .filter((d) => semDocScores.has(d.document_id))
      .map((d) => ({ id: d.document_id, score: semDocScores.get(d.document_id) }))
      .sort((a, b) => b.score - a.score || byId(a, b));
    const lexRanked = [...pool]
      .filter((d) => (lexDocScores.get(d.document_id) || 0) > 0)
      .map((d) => ({ id: d.document_id, score: lexDocScores.get(d.document_id) }))
      .sort((a, b) => b.score - a.score || byId(a, b));
    const {
      fusion, lexicalMin,
      lexicalMinTerms, lexicalMinCoverage, lexicalMinTermsLarge, lexicalMinCoverageLarge,
      filterTrialBoost, definitionBoost, exonToolBoost, maxRelatedLinks, relativeGap,
      semanticLexicalGrace, lexicalRescueMin, lexicalRescueSemanticGrace,
      titleGateSemanticGrace,
      intentTrialBoost, intentArticleBoost, intentCareBoost, intentDrugTrialBoost, intentToolBoost, intentDictionaryBoost,
      rerankScanLimit, focusRelativeFloor, focusMinScore, shortEntityFocusFloor, shortEntityMaxTokens,
      conceptMinEvidence, conceptScanLimit,
      semanticWeightRerank, lexicalWeightRerank, focusWeightRerank, contextWeightRerank,
      abbreviationBoost, abbreviationExpansionBoost,
    } = this.options;
    // Only exact identifier guardrails (NCT/exon/drug) are self-validating and may
    // bypass the semantic/lexical relevance gate.
    const hasIdentifierFilter = filters.some((f) => f.type === 'nct' || f.type === 'exon' || f.type === 'drug');
    // Verified country clinical-research queries are deterministic listings of
    // verified trials for that country (+ optional verified status filter):
    // identical NCT sets/order across all 10 languages, regardless of E5 locale.
    const verifiedCountryTrialListing = !hasIdentifierFilter
      && policy.reason === 'country_clinical_research'
      && Array.isArray(policy.sourceTypes) && policy.sourceTypes.length === 1 && policy.sourceTypes[0] === 'clinical_trial';
    const chronologicalNews = !hasIdentifierFilter && !verifiedCountryTrialListing && policy.reason === 'research_news';
    const hasTrialPriorityFilter = filters.some((f) => f.type === 'drug' || f.type === 'nct');
    const hasExonFilter = filters.some((f) => f.type === 'exon');
    const definitionIntent = !hasIdentifierFilter && !chronologicalNews && isDefinitionQuery(query, locale);
    const exonToolIntent = hasExonFilter && isExonToolIntent(query);
    const queryTermCount = new Set(queryTokens).size;
    const lexCoverage = queryTermCount > 0 ? matchedLexTerms / queryTermCount : 0;
    const topSem = semRanked[0]?.score ?? null;
    const topLex = lexRanked[0]?.score ?? null;
    const countryTrialPolicy = policy.reason === 'country_clinical_research'
      && Array.isArray(policy.countries) && policy.countries.length > 0
      && Array.isArray(policy.sourceTypes) && policy.sourceTypes.length === 1 && policy.sourceTypes[0] === 'clinical_trial';
    const policySemanticFloor = countryTrialPolicy ? semanticMin - lexicalRescueSemanticGrace : semanticMin;
    const lexicalGate =
      topLex !== null &&
      topLex >= lexicalMin &&
      ((matchedLexTerms >= lexicalMinTerms && lexCoverage >= lexicalMinCoverage) ||
        (matchedLexTerms >= lexicalMinTermsLarge && lexCoverage >= lexicalMinCoverageLarge) ||
        (matchedLexTerms === 1 && queryTermCount === 1));
    const medicalContext = detectMedicalContextQuery(query);
    const dictionaryMedicalContext = detectNonDosingMedicalContextQuery(query);
    const chunkTextsById = new Map();
    const focusTokenWeights = new Map();
    if (queryFocus.hasFocus) {
      for (const token of queryFocus.focusTokens) {
        const singleFocus = { hasFocus: true, focusTokens: [token], phrases: [], allTokens: [token] };
        const singleMatcher = createFocusMatcher(singleFocus, new Map([[token, 1]]), locale);
        let df = 0;
        for (const doc of pool) {
          if (singleMatcher.scoreText(String(doc.title ?? '')).matchedTokens > 0) df++;
        }
        focusTokenWeights.set(token, Math.log((pool.length + 1) / (df + 1)) + 1);
      }
    }
    const focusMatcher = createFocusMatcher(queryFocus, focusTokenWeights, locale);
    const contextTokens = [...new Set(baseQuery.tokens)];
    const contextMatcher = contextTokens.length > 0
      ? createFocusMatcher({ hasFocus: true, focusTokens: contextTokens, phrases: [], allTokens: contextTokens }, new Map(contextTokens.map((t) => [t, 1])), locale)
      : null;
    const conceptMatcher = conceptMode ? createConceptMatcher(conceptInfo, locale) : null;
    const conceptTitleCache = new Map();
    const conceptTitleFor = (doc) => {
      let ev = conceptTitleCache.get(doc.document_id);
      if (!ev) {
        ev = conceptMatcher.scoreText(String(doc.title ?? ''), { title: true });
        conceptTitleCache.set(doc.document_id, ev);
      }
      return ev;
    };
    if (debug) {
      Object.assign(debugInfo, {
        lexicalGate, lexCoverage, topSem, topLex,
        conceptMode, conceptLexGate, topConceptLex,
        queryFocus: { tokens: queryFocus.focusTokens, phrases: queryFocus.phrases.map((p) => p.join(' ')) },
        chronological_intent: chronologicalNews,
        medical_context: medicalContext,
      });
    }

    const queryNumbers = new Set((String(query).match(/\d{1,3}/g) || []).map(Number));
    const titleEvidenceCache = new Map();
    const titleEvidenceFor = (doc) => {
      let ev = titleEvidenceCache.get(doc.document_id);
      if (!ev) {
        ev = focusMatcher.scoreText(String(doc.title ?? ''), { includePhrases: true });
        titleEvidenceCache.set(doc.document_id, ev);
      }
      return ev;
    };
    const extraNumberPenaltyFor = (doc) => {
      if (queryNumbers.size > 0) return 0;
      const nums = String(doc.source_id ?? '').match(/\d{1,3}/g) || [];
      if (nums.length === 0) return 0;
      return Math.min(0.04, new Set(nums).size * 0.012);
    };
    const exactTierFor = (doc) => {
      if (nctIds.length > 0) return (doc.nct_ids || []).some((n) => nctIds.includes(n)) ? 2 : 0;
      if (drugGroups.length > 0) return 2;
      if (exonRanges.length > 0 && exonRanges.every((r) => r.start === r.end)) {
        const text = `${doc.source_id || ''} ${doc.title || ''}`;
        const matches = [...text.matchAll(/(?:exon|ekzon|ekson|ex[oó]n|эксон|إكسون|اكسون|外显子|एक्सॉन)[\s_-]*(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?/gi)];
        let tier = 0;
        for (const r of exonRanges) {
          if (matches.some((m) => Number(m[1]) === r.start && (!m[2] || Number(m[2]) === r.start))) { tier = 2; break; }
          if (matches.some((m) => Number(m[1]) === r.start || Number(m[2]) === r.start)) tier = Math.max(tier, 1);
          else if ((this.docMeta.get(doc.document_id)?.exonNumbers || []).includes(r.start)) tier = Math.max(tier, 1);
        }
        return tier;
      }
      return 0;
    };
    const typeBoostFor = (doc) => {
      let b = 0;
      if (hasTrialPriorityFilter && doc.source_type === 'clinical_trial') b += filterTrialBoost;
      if (definitionIntent && doc.source_type === 'dictionary') b += definitionBoost + 0.012;
      if (exonToolIntent && doc.source_type === 'tool') b += exonToolBoost + 0.02;
      if ((intentInfo.primary === 'country_clinical_research' || intentInfo.primary === 'clinical_trial_search' || intentInfo.intents.includes('clinical_trial_search')) && doc.source_type === 'clinical_trial') {
        b += intentTrialBoost;
      }
      if (intentInfo.intents.includes('research_news') && doc.source_type === 'article') b += intentArticleBoost;
      if (intentInfo.intents.includes('daily_care') && doc.source_type === 'article') b += intentCareBoost;
      if (intentInfo.primary === 'drug_treatment_search' && doc.source_type === 'clinical_trial') b += intentDrugTrialBoost;
      if (intentInfo.primary === 'exon_variant' && !hasExonFilter && doc.source_type === 'tool') b += intentToolBoost;
      if (intentInfo.primary === 'medical_term' && !definitionIntent && doc.source_type === 'dictionary') b += intentDictionaryBoost;
      if (!definitionIntent && !hasIdentifierFilter && !chronologicalNews && doc.source_type === 'article') b += 0.03;
      return b;
    };

    const hasDomainContext = medicalContext || conceptInfo.hasConcepts
      || stripDomainPhrases(query, locale) !== query
      || policy.reason === 'patient_story'
      || intentInfo.primary !== 'general_duchenne_info';
    const lexicalGracePass =
      fusion === 'weighted'
      && semanticUsed
      && lexicalGate
      && topSem !== null
      && topSem >= semanticMin - semanticLexicalGrace
      // Generic off-topic queries can share a word with a DMD news article
      // (e.g. "price"); only medical/DMD/concept queries get lexical grace.
      && hasDomainContext;
    const titleGracePass = !conceptMode
      && fusion === 'weighted'
      && semanticUsed
      && topSem !== null
      && topSem >= semanticMin - titleGateSemanticGrace
      && pool.some((doc) => {
        const ev = titleEvidenceFor(doc);
        return ev.matchedTokens > 0 && (ev.phraseHit || ev.fraction >= 0.5);
      });
    const conceptGatePass = conceptMode
      && ((topSem !== null && topSem >= semanticMin - lexicalRescueSemanticGrace) || conceptLexGate);
    const abbreviationGatePass = abbreviationMatches.size > 0;
    const passes =
      hasIdentifierFilter
      || (semanticUsed && topSem !== null && topSem >= policySemanticFloor)
      || lexicalGracePass
      || titleGracePass
      || (!semanticUsed && lexicalGate)
      || (actualMode === 'lexical' && lexicalGate)
      || conceptGatePass
      || abbreviationGatePass;

    let finalRanked = [];
    if (verifiedCountryTrialListing) {
      const listingDocs = orderVerifiedCountryTrials(pool);
      finalRanked = listingDocs.map((doc) => ({
        id: doc.document_id,
        score: semDocScores.get(doc.document_id) ?? lexDocScores.get(doc.document_id) ?? 0,
      }));
      if (debug) {
        Object.assign(debugInfo, {
          verified_country_trial_listing: true,
          listing_ids: finalRanked.map((r) => r.id),
        });
      }
    } else if (passes) {
      const preliminary = new Map();
      const emptyTitleEvidence = { fraction: 0, matchedTokens: 0, phraseHit: false, matches: [] };
      for (const doc of pool) {
        // Concept mode never uses the legacy bag-of-tokens title evidence;
        // skipping it avoids tokenizing ~900 titles per concept query.
        const titleEv = conceptMode ? emptyTitleEvidence : titleEvidenceFor(doc);
        const semVal = semDocScores.get(doc.document_id);
        const lexScore = lexDocScores.get(doc.document_id) || 0;
        const rawLexNorm = topLex !== null && topLex > 0 ? lexScore / topLex : 0;
        const conceptLexScore = conceptLexDocScores.get(doc.document_id) || 0;
        const conceptLexNorm = topConceptLex !== null && topConceptLex > 0 ? conceptLexScore / topConceptLex : 0;
        const lexNorm = Math.max(rawLexNorm, conceptLexNorm);
        const abbreviationEvidence = abbreviationMatches.get(doc.document_id) || null;
        const abbreviationWeight = abbreviationEvidence
          ? (abbreviationEvidence.direction === 'abbreviation' ? abbreviationBoost : abbreviationExpansionBoost)
          : 0;
        const semOkForScan = semanticUsed && semVal !== undefined && semVal >= policySemanticFloor - 0.10;
        const potential = hasIdentifierFilter
          || Boolean(abbreviationEvidence)
          || (!conceptMode && titleEv.matchedTokens > 0)
          || semOkForScan
          || (lexScore > 0 && (lexicalGate || actualMode === 'lexical' || chronologicalNews || countryTrialPolicy))
          || (conceptLexScore > 0 && (conceptMode || chronologicalNews || countryTrialPolicy))
          || chronologicalNews;
        if (!potential) continue;
        const basePrelimFocus = conceptMode ? 0 : 0.72 * titleEv.fraction + (titleEv.phraseHit ? 0.10 : 0);
        const prelimFocus = abbreviationEvidence ? Math.max(basePrelimFocus, 0.9) : basePrelimFocus;
        const prelimScore = semanticWeightRerank * (semVal ?? 0)
          + lexicalWeightRerank * lexNorm
          + focusWeightRerank * prelimFocus
          + typeBoostFor(doc)
          + abbreviationWeight
          + exactTierFor(doc) * 0.5;
        preliminary.set(doc.document_id, { doc, titleEv, semVal, lexScore, lexNorm, conceptLexScore, rawLexNorm, prelimScore, abbreviationEvidence });
      }
      const prelimList = [...preliminary.values()].sort((a, b) => b.prelimScore - a.prelimScore || (a.doc.document_id < b.doc.document_id ? -1 : 1));
      const scanLimit = Number.isFinite(rerankScanLimit) ? Math.max(1, Math.trunc(rerankScanLimit)) : 48;
      const effectiveScanLimit = conceptMode
        ? Math.min(scanLimit, Number.isFinite(conceptScanLimit) ? Math.max(1, Math.trunc(conceptScanLimit)) : scanLimit)
        : scanLimit;
      const scanMap = new Map();
      for (const item of prelimList.slice(0, effectiveScanLimit)) scanMap.set(item.doc.document_id, item.doc);
      if (queryFocus.hasFocus || conceptMode) {
        const bySemantic = [...prelimList].sort((a, b) => (b.semVal ?? -1) - (a.semVal ?? -1));
        for (const item of bySemantic.slice(0, effectiveScanLimit)) scanMap.set(item.doc.document_id, item.doc);
      }
      if (conceptMode) {
        const byConceptLex = prelimList
          .filter((item) => item.conceptLexScore > 0)
          .sort((a, b) => b.conceptLexScore - a.conceptLexScore);
        for (const item of byConceptLex.slice(0, effectiveScanLimit)) scanMap.set(item.doc.document_id, item.doc);
      }
      if (!conceptMode) {
        for (const item of prelimList) {
          if (item.titleEv.matchedTokens > 0 || item.abbreviationEvidence) scanMap.set(item.doc.document_id, item.doc);
        }
      }
      const scanDocs = [...scanMap.values()];
      if (this.excerpts && scanDocs.length > 0) {
        const scanned = await readExcerptDocumentChunks(this.excerpts, scanDocs);
        for (const [docId, texts] of scanned) chunkTextsById.set(docId, texts);
      }
      const conceptChunkScanIds = new Set();
      if (conceptMode) {
        for (const item of prelimList.slice(0, 8)) conceptChunkScanIds.add(item.doc.document_id);
        const byConceptSem = [...prelimList].sort((a, b) => (b.semVal ?? -1) - (a.semVal ?? -1));
        for (const item of byConceptSem.slice(0, 8)) conceptChunkScanIds.add(item.doc.document_id);
      }
      const scored = [];
      for (const item of prelimList) {
        const { doc, titleEv, semVal, lexScore, lexNorm, conceptLexScore, abbreviationEvidence } = item;
        if (!scanMap.has(doc.document_id)) continue;
        // For concept queries the concept matcher replaces bag-of-tokens focus,
        // so skip the legacy focus chunk/description tokenization entirely.
        const descEv = conceptMode ? { fraction: 0, matchedTokens: 0, phraseHit: false, matches: [] } : focusMatcher.scoreText(String(doc.description ?? ''));
        const chunkTexts = chunkTextsById.get(doc.document_id) || [];
        let chunkEv = { fraction: 0, matchedTokens: 0, phraseHit: false, matches: [] };
        if (!conceptMode && queryFocus.hasFocus && chunkTexts.length > 0) {
          for (const text of chunkTexts) {
            if (!text) continue;
            const ev = focusMatcher.scoreText(text);
            if (ev.fraction > chunkEv.fraction) chunkEv = ev;
          }
        }
        let focusScore = 0;
        if (!conceptMode && queryFocus.hasFocus) {
          // Direct title match is the strongest on-topic signal; description and
          // chunk evidence refine it without letting a generic definition title
          // outrank the focused guide page.
          focusScore = 0.45 * titleEv.fraction + 0.15 * descEv.fraction + 0.20 * chunkEv.fraction;
          if (titleEv.phraseHit) focusScore += 0.08;
          if (descEv.phraseHit) focusScore += 0.03;
          if (chunkEv.phraseHit) focusScore += 0.04;
          focusScore -= extraNumberPenaltyFor(doc);
          if (doc.source_type === 'dictionary' || doc.source_type === 'tool') {
            focusScore -= titleSpecificityPenalty(doc.title, queryFocus, locale);
          }
          focusScore = Math.max(0, Math.min(0.96, focusScore));
          if (abbreviationEvidence) focusScore = Math.max(focusScore, 0.9);
        }
        let conceptFamilies = [];
        let conceptBest = 0;
        let conceptTitleHit = false;
        let conceptDescHit = false;
        let conceptChunkHit = false;
        if (conceptMode && conceptMatcher) {
          const conceptTitleEv = conceptTitleFor(doc);
          const descConceptEv = conceptMatcher.scoreText(String(doc.description ?? ''));
          const hasTitleDescConcept = conceptInfo.families.some((root) => conceptTitleEv.families[root] || descConceptEv.families[root]);
          // Chunk concept scanning is a bounded fallback only for candidates
          // without title/description concept evidence; expected concept docs
          // normally carry the concept in their title or description.
          const chunkConceptEv = (!hasTitleDescConcept && conceptChunkScanIds.has(doc.document_id) && chunkTexts.length > 0)
            ? conceptMatcher.scoreText(chunkTexts.filter(Boolean).join('\n'))
            : { families: {}, anyHit: false };
          const singleFamilyQuery = conceptInfo.families.length === 1;
          conceptFamilies = conceptInfo.families.map((root) => ({
            root,
            ...combineFamilyEvidence(conceptTitleEv, descConceptEv, chunkConceptEv, root, { singleFamily: singleFamilyQuery }),
          }));
          conceptBest = conceptFamilies.reduce((max, f) => Math.max(max, f.score), 0);
          conceptTitleHit = conceptFamilies.some((f) => f.titleHit);
          conceptDescHit = conceptFamilies.some((f) => f.descHit);
          conceptChunkHit = conceptFamilies.some((f) => f.chunkHit);
          // Concept evidence replaces bag-of-head-tokens focus for concept queries.
          focusScore = conceptBest;
        }
        const exactTier = exactTierFor(doc);
        const contextCoverage = contextMatcher ? contextMatcher.scoreText(String(doc.title ?? '')).fraction : 0;
        const abbreviationWeight = abbreviationEvidence
          ? (abbreviationEvidence.direction === 'abbreviation' ? abbreviationBoost : abbreviationExpansionBoost)
          : 0;
        const score = semanticWeightRerank * (semVal ?? 0)
          + lexicalWeightRerank * lexNorm
          + focusWeightRerank * focusScore
          + contextWeightRerank * contextCoverage
          + typeBoostFor(doc)
          + abbreviationWeight
          + exactTier * 0.5;
        const hasFocusEvidence = abbreviationEvidence
          ? true
          : (conceptMode
            ? conceptFamilies.some((f) => f.hit)
            : titleEv.matchedTokens > 0 || descEv.matchedTokens > 0 || chunkEv.matchedTokens > 0);
        const conceptDirect = conceptMode && conceptBest >= conceptMinEvidence
          && (conceptTitleHit || conceptDescHit || conceptChunkHit);
        const titleCoverage = queryFocus.focusTokens.length > 0
          ? titleEv.matchedTokens / queryFocus.focusTokens.length
          : 0;
        const directBase = abbreviationEvidence
          ? true
          : (conceptMode ? conceptDirect
            : (exactTier > 0 || titleEv.fraction >= 0.5 || titleEv.phraseHit
              || (doc.source_type === 'article' && titleCoverage >= 0.5)));
        const articleChunkDirect = conceptMode
          ? doc.source_type === 'article' && conceptChunkHit && conceptBest >= conceptMinEvidence
          : doc.source_type === 'article' && chunkEv.fraction >= 0.5;
        const semanticOk = semanticUsed
          && semVal !== undefined
          && (semVal >= semanticMin
            || (lexicalGate && lexNorm >= lexicalRescueMin && semVal >= semanticMin - lexicalRescueSemanticGrace)
            || (conceptMode && conceptBest >= conceptMinEvidence && (semVal >= semanticMin - lexicalRescueSemanticGrace || conceptLexGate))
            || (chronologicalNews && semVal >= policySemanticFloor - 0.02)
            || (countryTrialPolicy && semVal >= policySemanticFloor));
        const lexicalOk = actualMode === 'lexical' && (lexScore > 0 || (conceptMode && conceptLexScore > 0));
        scored.push({
          id: doc.document_id, doc, score, focusScore, exactTier,
          titleEv, descEv, chunkEv, hasFocusEvidence, directBase, articleChunkDirect, semVal, abbreviationEvidence,
          semanticPass: semanticOk || lexicalOk, lexicalOk,
          conceptFamilies, conceptBest, conceptTitleHit, conceptDescHit, conceptChunkHit, conceptDirect,
          rawLexNorm: item.rawLexNorm, effectiveLexNorm: lexNorm, conceptLexScore,
        });
      }
      const anyFocusEvidence = queryFocus.hasFocus && scored.some((s) => s.hasFocusEvidence);
      const hasStrongTitleDirect = scored.some((s) => s.hasFocusEvidence && s.directBase);
      const isDirectCandidate = (s) => s.directBase || (!hasStrongTitleDirect && s.articleChunkDirect);
      const hasDirectWithEvidence = queryFocus.hasFocus && anyFocusEvidence
        && scored.some((s) => s.hasFocusEvidence && isDirectCandidate(s));
      const eligible = scored.filter((s) => {
        if (conceptMode) {
          return s.conceptDirect && s.conceptBest >= conceptMinEvidence
            && (s.semanticPass || s.conceptBest >= 0.5);
        }
        if (hasIdentifierFilter) return true;
        if (chronologicalNews) return s.semanticPass || (queryFocus.hasFocus && s.hasFocusEvidence);
        if (queryFocus.hasFocus && anyFocusEvidence) {
          if (!s.hasFocusEvidence || s.focusScore < focusMinScore) return false;
          if (hasDirectWithEvidence && !isDirectCandidate(s)) return false;
          return s.titleEv.matchedTokens > 0 || s.descEv.matchedTokens > 0 || s.semanticPass || (s.semVal ?? 0) >= policySemanticFloor - 0.08;
        }
        return s.semanticPass || (queryFocus.hasFocus && s.hasFocusEvidence);
      });
      const shortEntityQuery = queryFocus.hasFocus
        && queryFocus.focusTokens.length === 1
        && baseQuery.tokens.length <= (shortEntityMaxTokens ?? 2)
        && !/[?¿؟？]/u.test(query);
      let kept = eligible;
      if (kept.length > 0 && !hasIdentifierFilter && !conceptMode) {
        const topScore = Math.max(...kept.map((s) => s.score));
        if (chronologicalNews) {
          const floor = topScore * Math.min(relativeGap ?? 0.55, 0.72);
          kept = kept.filter((s) => s.score >= floor);
        } else if (queryFocus.hasFocus && anyFocusEvidence) {
          // Patient-story listings are already narrowed to story articles (and
          // to a specific person when one is named); do not discard one of two
          // genuine stories because its semantic score is lower.
          const floor = topScore * (policy.reason === 'patient_story'
            ? 0
            : shortEntityQuery ? shortEntityFocusFloor : focusRelativeFloor);
          kept = kept.filter((s) => s.score >= floor);
        } else if (queryFocus.hasFocus) {
          const floor = topScore * 0.92;
          kept = kept.filter((s) => s.score >= floor);
        } else {
          const floor = topScore * Math.max(relativeGap ?? 0.55, 0.78);
          kept = kept.filter((s) => s.score >= floor);
        }
      }
      const dateMsForDoc = (doc) => verifiedDocDateMs(doc);
      if (chronologicalNews) {
        kept.sort((a, b) => {
          const da = dateMsForDoc(a.doc);
          const db = dateMsForDoc(b.doc);
          if ((da !== null) !== (db !== null)) return da !== null ? -1 : 1;
          if (da !== null && db !== null && da !== db) return db - da;
          if (b.score !== a.score) return b.score - a.score;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
      } else if (hasIdentifierFilter) {
        kept.sort((a, b) => {
          if (b.exactTier !== a.exactTier) return b.exactTier - a.exactTier;
          if (b.score !== a.score) return b.score - a.score;
          const da = dateMsForDoc(a.doc);
          const db = dateMsForDoc(b.doc);
          if (da !== null && db !== null && da !== db) return db - da;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
      } else {
        kept.sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          const da = dateMsForDoc(a.doc);
          const db = dateMsForDoc(b.doc);
          if (da !== null && db !== null && da !== db) return db - da;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
      }
      // Never repeat the same verified NCT across multiple result cards.
      const deduped = [];
      const seenNct = new Set();
      for (const s of kept) {
        const doc = this.docById.get(s.id);
        const ncts = Array.isArray(doc?.nct_ids) ? doc.nct_ids : [];
        if (ncts.some((n) => seenNct.has(n))) continue;
        for (const n of ncts) seenNct.add(n);
        deduped.push(s);
      }
      kept = deduped;
      if (conceptMode && kept.length > 0) {
        // Preserve the best source for every concept family in the query instead
        // of letting the highest-scoring family drop the others. Within a family
        // the best-scoring direct source wins; a future specific dictionary can
        // still outrank the parent guide normally.
        const selected = [];
        const add = (s) => { if (s && !selected.includes(s)) selected.push(s); };
        for (const root of conceptInfo.families) {
          let best = null;
          let bestFam = null;
          for (const s of kept) {
            const fam = s.conceptFamilies.find((f) => f.root === root);
            if (!fam || fam.score < conceptMinEvidence) continue;
            if (!best) { best = s; bestFam = fam; continue; }
            const better = (fam.canonicalTitleHit && !bestFam.canonicalTitleHit)
              || (fam.canonicalTitleHit === bestFam.canonicalTitleHit
                && fam.canonicalTitleStandalone && !bestFam.canonicalTitleStandalone)
              || (fam.canonicalTitleHit === bestFam.canonicalTitleHit
                && fam.canonicalTitleStandalone === bestFam.canonicalTitleStandalone
                && fam.titleHit && !bestFam.titleHit)
              || (fam.canonicalTitleHit === bestFam.canonicalTitleHit
                && fam.canonicalTitleStandalone === bestFam.canonicalTitleStandalone
                && fam.titleHit === bestFam.titleHit && s.score > best.score);
            if (better) { best = s; bestFam = fam; }
          }
          add(best);
        }
        if (selected.length === 0) add(kept[0]);
        selected.sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          const da = dateMsForDoc(a.doc);
          const db = dateMsForDoc(b.doc);
          if (da !== null && db !== null && da !== db) return db - da;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
        kept = selected.slice(0, 5);
      }
      const preLimitTop = kept.slice(0, 30).map((s) => ({
        id: s.id, score: +s.score.toFixed(4), focus: +s.focusScore.toFixed(3),
        title_focus: +s.titleEv.fraction.toFixed(3), description_focus: +s.descEv.fraction.toFixed(3),
        chunk_focus: +s.chunkEv.fraction.toFixed(3), exact_tier: s.exactTier,
        concept: conceptMode ? +s.conceptBest.toFixed(3) : undefined,
        phrase: Boolean(s.titleEv.phraseHit), direct: s.directBase || s.articleChunkDirect,
        abbreviation: s.abbreviationEvidence ? `${s.abbreviationEvidence.direction}:${s.abbreviationEvidence.key}` : undefined,
      }));
      if (!conceptMode) {
        if (definitionIntent && kept.length > 1) {
          kept = kept.slice(0, 1);
        } else if (!chronologicalNews && !hasIdentifierFilter && queryFocus.hasFocus
          && !shortEntityQuery && policy.reason !== 'patient_story' && kept.length > 1) {
          // Keep a small set only when several equally strong direct answers are
          // tightly tied for a keyword/listing query (e.g. generic "exon
          // skipping" returns related guides). Natural-language questions and a
          // single clear best direct answer still suppress padding.
          const topScore = kept[0].score;
          const tightDirect = kept.filter((s) => isDirectCandidate(s) && s.hasFocusEvidence
            && (s.titleEv.fraction >= 0.5 || s.exactTier > 0)
            && s.focusScore >= 0.6 && s.score >= topScore * 0.96);
          kept = !INTERROGATIVE_QUERY_RE.test(query) && tightDirect.length > 1
            ? tightDirect
            : kept.slice(0, 1);
        }
      }
      finalRanked = kept.map((s) => ({
        id: s.id,
        score: s.score,
        focusScore: s.focusScore,
        exactTier: s.exactTier,
        titleFocus: s.titleEv.fraction,
        descriptionFocus: s.descEv.fraction,
        chunkFocus: s.chunkEv.fraction,
      }));
      if (debug) {
        debugInfo.rerank = {
          focus_tokens: queryFocus.focusTokens,
          focus_weights: Object.fromEntries(focusTokenWeights),
          any_focus_evidence: anyFocusEvidence,
          scored_count: scored.length,
          kept_count: kept.length,
          pre_limit_top: preLimitTop,
          top: finalRanked.slice(0, 10).map((r) => ({
            id: r.id, score: +r.score.toFixed(4), focus: +r.focusScore.toFixed(3),
            title_focus: +r.titleFocus.toFixed(3), chunk_focus: +r.chunkFocus.toFixed(3), exact_tier: r.exactTier,
          })),
        };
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
          reason: passes ? 'relevance_gate' : 'relevance_gate',
        },
      });
    }

    const selectedDocs = finalRanked.slice(0, effectiveLimit).map((r) => this.docById.get(r.id)).filter(Boolean);
    if (this.excerpts && semanticUsed && selectedDocs.length > 0) {
      const missingChunks = selectedDocs.filter((doc) => !chunkTextsById.has(doc.document_id));
      if (missingChunks.length > 0) {
        try {
          const extra = await readExcerptDocumentChunks(this.excerpts, missingChunks);
          for (const [docId, texts] of extra) chunkTextsById.set(docId, texts);
        } catch { /* excerpt is optional */ }
      }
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
      // Phase 9: safe answer passage from all verified chunks of this source.
      // Chronological news / verified country trial lists are multi-card
      // listings, not a single direct answer; skip passage selection there.
      if (this.excerpts && semanticUsed && !chronologicalNews && !verifiedCountryTrialListing) {
        const chunkTexts = chunkTextsById.get(doc.document_id) || [];
        if (chunkTexts.length > 0) {
          const abbreviationEvidence = abbreviationMatches.get(doc.document_id) || null;
          let excerptFocus = queryFocus;
          if (abbreviationEvidence?.direction === 'expansion' && abbreviationEvidence.abbreviation) {
            const abbreviationToken = foldToken(abbreviationEvidence.abbreviation);
            if (abbreviationToken && !queryFocus.focusTokens.includes(abbreviationToken)) {
              const focusTokens = [...queryFocus.focusTokens, abbreviationToken];
              excerptFocus = {
                ...queryFocus,
                focusTokens,
                allTokens: [...new Set([...queryFocus.allTokens, abbreviationToken])],
                hasFocus: true,
              };
            }
          }
          const excerpt = selectAnswerPassage(chunkTexts, excerptFocus, {
            locale,
            tokenWeights: focusTokenWeights,
            medicalContext: doc.source_type === 'dictionary' ? dictionaryMedicalContext : medicalContext,
            definitionQuery: definitionIntent,
            fallbackTokens: baseQuery.tokens,
          });
          if (excerpt) result.excerpt = excerpt;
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
        fusedScores: finalRanked.slice(0, 150),
        returned: [...usedIds],
      };
    }
    return response;
  }
}
