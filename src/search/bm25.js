/**
 * Okapi BM25 over an in-memory inverted index. Deterministic and dependency-free.
 */
export class BM25Index {
  constructor({ k1 = 1.2, b = 0.75 } = {}) {
    this.k1 = k1;
    this.b = b;
    this.postings = new Map(); // term -> Map(docId -> tf)
    this.docLengths = new Map();
    this.totalLength = 0;
    this.N = 0;
    this.avgdl = 0;
    this.finalized = false;
  }

  /** Add a document (chunk) with pre-tokenized terms (stopwords already removed). */
  addDocument(docId, tokens) {
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    for (const [term, freq] of tf) {
      let posting = this.postings.get(term);
      if (!posting) {
        posting = new Map();
        this.postings.set(term, posting);
      }
      posting.set(docId, freq);
    }
    this.docLengths.set(docId, tokens.length);
    this.totalLength += tokens.length;
    this.N++;
    this.finalized = false;
  }

  finalize() {
    this.avgdl = this.N > 0 ? this.totalLength / this.N : 0;
    this.finalized = true;
  }

  idf(term) {
    const df = this.postings.get(term)?.size ?? 0;
    if (df === 0) return 0;
    return Math.log(1 + (this.N - df + 0.5) / (df + 0.5));
  }

  /**
   * Number of distinct query terms that occur in at least one allowed document.
   * Used by the lexical-only fallback gate to avoid single generic-word matches.
   */
  countMatchedTerms(queryTokens, allowedIds = null) {
    let count = 0;
    for (const term of new Set(queryTokens)) {
      const posting = this.postings.get(term);
      if (!posting) continue;
      if (!allowedIds) {
        count++;
        continue;
      }
      for (const docId of posting.keys()) {
        if (allowedIds.has(docId)) {
          count++;
          break;
        }
      }
    }
    return count;
  }

  /**
   * Score documents for a tokenized query.
   * @param {string[]} queryTokens
   * @param {{allowedIds?: Set<string>|null, limit?: number}} [options]
   * @returns {Array<{id:string, score:number}>} sorted desc, score > 0
   */
  search(queryTokens, { allowedIds = null, limit = 50 } = {}) {
    if (!this.finalized) this.finalize();
    if (this.N === 0 || queryTokens.length === 0) return [];
    const qtf = new Map();
    for (const t of queryTokens) qtf.set(t, (qtf.get(t) || 0) + 1);
    const scores = new Map();
    const avgdl = this.avgdl || 1;
    for (const [term, qCount] of qtf) {
      const posting = this.postings.get(term);
      if (!posting) continue;
      const idf = this.idf(term);
      for (const [docId, tf] of posting) {
        if (allowedIds && !allowedIds.has(docId)) continue;
        const dl = this.docLengths.get(docId) || 1;
        const denom = tf + this.k1 * (1 - this.b + (this.b * dl) / avgdl);
        const s = idf * ((tf * (this.k1 + 1)) / denom) * (1 + Math.log(qCount));
        scores.set(docId, (scores.get(docId) || 0) + s);
      }
    }
    return [...scores.entries()]
      .map(([id, score]) => ({ id, score }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
      .slice(0, limit);
  }
}
