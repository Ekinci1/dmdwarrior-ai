/**
 * Source-grounded multilingual abbreviation / acronym intelligence (Phase 9 fix).
 *
 * Extraction uses only published Dictionary metadata and chunk text:
 *  - a term name that itself carries a parenthetical abbreviation;
 *  - a published term name immediately followed by a parenthetical abbreviation
 *    or abbreviation list (supports local and English forms);
 *  - explicit abbreviation labels in the published text;
 *  - a generated initialism from the published term name only when that exact
 *    uppercase token also occurs as a standalone token in the published text.
 *
 * No hardcoded abbreviation-to-term map is used. Matching is case-insensitive,
 * bidirectional (abbreviation -> term document and published term phrase ->
 * abbreviation-bearing document), context-disambiguated, and returns an
 * ambiguity signal instead of guessing when multiple verified senses remain.
 */
import { foldToken, foldText, tokenize } from './text.js';
import { stopwordsForLocale } from './stopwords.js';
import { isBackgroundToken, tokensRelated } from './query-focus.js';

const ABBR_TOKEN_RE = /^[\p{L}][\p{L}\p{N}-]{1,9}$/u;
const CONNECTORS = new Set([
  'of', 'and', 'the', 'for', 'in', 'on', 'to', 'with', 'from', 'by', 'at', 'as', 'or', 'a', 'an',
  'de', 'del', 'la', 'las', 'los', 'les', 'des', 'du', 'der', 'die', 'das', 'und',
  've', 'vb', 'y', 'e', 'o', 'u', 'en', 'et', 'na', 'no', 'do', 'da', 'dos', 'das',
  'van', 'von', 'zu', 'im', 'am', 'bei', 'für', 'mit', 'из', 'и', 'в', 'на', 'по', 'с', 'для', 'к', 'о', 'от', 'до',
]);

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeSourceText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[’‘]/g, "'")
    .replace(/[‐‑‒–—]/g, '-');
}

function normalizePhrase(value) {
  return foldText(String(value ?? ''))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function cleanAbbreviation(raw) {
  const token = String(raw ?? '').trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if (!ABBR_TOKEN_RE.test(token)) return null;
  const upper = (token.match(/\p{Lu}/gu) || []).length;
  const digits = (token.match(/\d/g) || []).length;
  if (upper < 2 && !(upper >= 1 && digits >= 1)) return null;
  return token;
}

function abbreviationTokensFromGroup(group) {
  const out = [];
  const re = /(?<![\p{L}\p{N}])([\p{Lu}][\p{Lu}\p{N}-]{1,9})(?![\p{L}\p{N}])/gu;
  for (const match of normalizeSourceText(group).matchAll(re)) {
    const token = cleanAbbreviation(match[1]);
    if (token && !out.includes(token)) out.push(token);
  }
  return out;
}

function initialismCandidates(termName) {
  const words = normalizeSourceText(termName)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const significant = words.filter((word) => !CONNECTORS.has(word.toLowerCase()));
  if (significant.length < 2) return [];
  let candidate = '';
  for (const word of significant) {
    const first = [...word][0];
    if (!/^[A-Z]$/.test(first)) return [];
    candidate += first;
  }
  return /^[A-Z]{2,10}$/.test(candidate) ? [candidate] : [];
}

/**
 * Extract verified abbreviation entries for one published Dictionary document.
 * @param {{ term?: { name?: string }, description?: string, locale?: string, document_id?: string }} doc
 * @param {string[]} chunkTexts
 * @returns {Array<{ abbreviation: string, expansion: string, methods: string[] }>}
 */
export function extractDocumentAbbreviations(doc, chunkTexts = []) {
  const termName = String(doc?.term?.name ?? '').trim();
  if (!termName) return [];
  const found = new Map();
  const add = (rawAbbr, expansion, method) => {
    const abbr = cleanAbbreviation(rawAbbr);
    if (!abbr) return;
    const exp = String(expansion ?? '').trim().replace(/\s+/g, ' ');
    if (!exp) return;
    if (foldToken(abbr) === foldToken(exp)) return;
    const existing = found.get(abbr);
    if (!existing) found.set(abbr, { abbreviation: abbr, expansion: exp, methods: [method] });
    else if (!existing.methods.includes(method)) existing.methods.push(method);
  };

  let baseTerm = termName;
  const nameParen = termName.match(/^(.*?)\s*[（(]\s*([\p{L}][\p{L}\p{N}-]{1,9})\s*[)）]\s*$/u);
  if (nameParen && nameParen[1].trim()) {
    baseTerm = nameParen[1].trim();
    add(nameParen[2], baseTerm, 'term_name_paren');
  }
  const terms = [...new Set([termName, baseTerm].filter(Boolean))];
  const termNorms = terms
    .map((term) => normalizeSourceText(term).replace(/\s+/g, ' ').trim().toLowerCase())
    .filter(Boolean);
  const maxTermLen = termNorms.reduce((n, term) => Math.max(n, term.length), 0);
  const normalizedTexts = [String(doc?.description ?? ''), ...(Array.isArray(chunkTexts) ? chunkTexts : [])]
    .filter((text) => typeof text === 'string' && text)
    .map(normalizeSourceText);
  const parenRe = /[（(]([^()（）]{1,160})[)）]/gu;
  for (const normalizedText of normalizedTexts) {
    for (const match of normalizedText.matchAll(parenRe)) {
      const prefix = normalizedText
        .slice(Math.max(0, match.index - (maxTermLen + 12)), match.index)
        .replace(/[\s:：\-–—]+$/u, '')
        .toLowerCase();
      if (!termNorms.some((term) => prefix.endsWith(term))) continue;
      for (const abbr of abbreviationTokensFromGroup(match[1])) add(abbr, baseTerm, 'term_parenthetical');
    }
  }
  const normalizedFullText = normalizedTexts.join('\n');
  const labelRe = /(?:Abbreviation|Abbrev\.?|缩写|縮寫|Abkürzung|Abréviation|Abreviatura|Abbreviazione|Сокращение|Сокр\.|संक्षेप|اختصار)\s*[:：]\s*([A-Za-zА-Яа-яЁё0-9-]{2,10})/giu;
  for (const match of normalizedFullText.matchAll(labelRe)) add(match[1], baseTerm, 'abbreviation_label');

  for (const candidate of initialismCandidates(baseTerm)) {
    const tokenRe = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(candidate)}(?![\\p{L}\\p{N}])`, 'gu');
    if (tokenRe.test(normalizedFullText)) add(candidate, baseTerm, 'term_initialism');
  }

  return [...found.values()];
}

/**
 * Build a locale-scoped abbreviation index from published Dictionary documents.
 * @param {{ documents: object[], locale: string, textsByDoc?: Map<string, string[]> }} params
 */
export function buildAbbreviationIndex({ documents = [], locale = 'en', textsByDoc = new Map() } = {}) {
  const stopwords = stopwordsForLocale(locale);
  const byAbbr = new Map();
  const byDoc = new Map();
  const entries = [];
  const docTokensById = new Map();
  const docTextById = new Map();
  for (const doc of documents) {
    if (!doc || doc.source_type !== 'dictionary' || doc.locale !== locale) continue;
    const termName = String(doc.term?.name ?? '').trim();
    if (!termName) continue;
    const texts = textsByDoc.get(doc.document_id) || [];
    const extracted = extractDocumentAbbreviations(doc, texts);
    const docEntries = [];
    for (const item of extracted) {
      const key = foldToken(item.abbreviation);
      if (!key || key.length < 2) continue;
      if (stopwords.has(key) || isBackgroundToken(key, locale)) continue;
      const entry = {
        abbreviation: item.abbreviation,
        key,
        expansion: item.expansion,
        expansionPhrase: normalizePhrase(item.expansion),
        expansionTokens: [...new Set(tokenize(item.expansion, locale).map((t) => foldToken(t)).filter((t) => t && !stopwords.has(t)))],
        methods: item.methods,
        document_id: doc.document_id,
        locale,
      };
      docEntries.push(entry);
      entries.push(entry);
      if (!byAbbr.has(key)) byAbbr.set(key, []);
      byAbbr.get(key).push(entry);
    }
    if (docEntries.length > 0) byDoc.set(doc.document_id, docEntries);
    const docText = [termName, doc.title, doc.description].filter(Boolean).join(' ');
    docTextById.set(doc.document_id, docText);
    docTokensById.set(doc.document_id, [...new Set(tokenize(docText, locale).map((t) => foldToken(t)))]);
  }
  return { locale, byAbbr, byDoc, entries, docTokensById, docTextById };
}

function scoreContextForDoc(docId, contextTokens, index, locale) {
  if (!contextTokens || contextTokens.length === 0) return 0;
  const docTokens = index.docTokensById.get(docId) || [];
  if (docTokens.length === 0) return 0;
  let score = 0;
  for (const token of contextTokens) {
    if (docTokens.some((dt) => tokensRelated(dt, token, locale))) score += 1;
  }
  return score;
}

/**
 * Match a query against the locale abbreviation index and return evidence by doc.
 * @returns {{ matches: Map<string, {direction:'abbreviation'|'expansion', abbreviation:string, expansion:string, key:string}>, ambiguous: Array<object> }}
 */
export function matchQueryAbbreviations({
  query,
  locale = 'en',
  index,
  allowedDocIds = null,
  focusTokens = [],
  definitionLookup = false,
} = {}) {
  const matches = new Map();
  const ambiguous = [];
  if (!index) return { matches, ambiguous };
  const stopwords = stopwordsForLocale(locale);
  const rawTokens = [...String(query ?? '').matchAll(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu)].map((m) => m[0]);
  const allowed = (docId) => !allowedDocIds || allowedDocIds.has(docId);
  const queryAbbrKeys = new Set();
  for (const raw of rawTokens) {
    const key = foldToken(raw);
    if (key && index.byAbbr.has(key) && !stopwords.has(key) && !isBackgroundToken(key, locale)) queryAbbrKeys.add(key);
  }
  const contextTokens = focusTokens.filter((t) => !queryAbbrKeys.has(t) && !isBackgroundToken(t, locale) && !stopwords.has(t));
  // An abbreviation mentioned inside a longer natural-language question (e.g.
  // a drug news query containing FDA/IND) is context, not the asked-about term.
  const incidentalAbbreviationContext = !definitionLookup && contextTokens.length > 3;

  for (const raw of rawTokens) {
    const key = foldToken(raw);
    if (!key || !index.byAbbr.has(key)) continue;
    if (stopwords.has(key) || isBackgroundToken(key, locale)) continue;
    if (incidentalAbbreviationContext) continue;
    const len = [...key].length;
    if (len < 2) continue;
    const rawUpper = /\p{Lu}/u.test(raw) && raw === raw.toUpperCase();
    if (len <= 2 && !(rawUpper || definitionLookup || focusTokens.length <= 2)) continue;
    let entries = index.byAbbr.get(key).filter((e) => allowed(e.document_id));
    if (entries.length === 0) continue;
    const grouped = new Map();
    for (const entry of entries) {
      if (!grouped.has(entry.document_id)) grouped.set(entry.document_id, []);
      grouped.get(entry.document_id).push(entry);
    }
    if (grouped.size > 1) {
      const scored = [...grouped.entries()]
        .map(([docId, docEntries]) => ({ docId, docEntries, score: scoreContextForDoc(docId, contextTokens, index, locale) }))
        .sort((a, b) => b.score - a.score || (a.docId < b.docId ? -1 : 1));
      const topScore = scored[0].score;
      const secondScore = scored[1]?.score ?? -1;
      if (topScore > 0 && topScore > secondScore) {
        entries = scored.filter((item) => item.score === topScore).flatMap((item) => item.docEntries);
      } else {
        ambiguous.push({
          abbreviation: key,
          senses: entries.map((e) => ({ document_id: e.document_id, expansion: e.expansion })),
          context_tokens: contextTokens,
        });
        continue;
      }
    }
    for (const entry of entries) {
      if (!matches.has(entry.document_id)) {
        matches.set(entry.document_id, {
          direction: 'abbreviation',
          abbreviation: entry.abbreviation,
          expansion: entry.expansion,
          key,
        });
      }
    }
  }

  // Bidirectional: a query containing the verified published expansion phrase
  // also activates that abbreviation-bearing Dictionary document.
  const queryPhrase = normalizePhrase(query);
  if (queryPhrase) {
    for (const entry of index.entries) {
      if (!allowed(entry.document_id)) continue;
      if (!entry.expansionPhrase || [...entry.expansionPhrase].length < 3) continue;
      if (!queryPhrase.includes(entry.expansionPhrase)) continue;
      if (!matches.has(entry.document_id)) {
        matches.set(entry.document_id, {
          direction: 'expansion',
          abbreviation: entry.abbreviation,
          expansion: entry.expansion,
          key: entry.key,
        });
      }
    }
  }
  return { matches, ambiguous };
}
