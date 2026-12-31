/**
 * Multilingual normalization and tokenization (no external NLP dependency).
 * Uses Unicode normalization, script-aware folding and Intl.Segmenter word
 * boundaries (ICU dictionary segmentation for Chinese, Thai, etc.).
 */
export const SUPPORTED_LOCALES = ['en', 'tr', 'zh', 'hi', 'es', 'fr', 'de', 'pt', 'ru', 'ar'];
export const ALLOWED_SOURCE_TYPES = ['article', 'clinical_trial', 'dictionary', 'tool'];
export const MAX_QUERY_CODE_POINTS = 250;

const LATIN_MAP = { ı: 'i', İ: 'i', ł: 'l', đ: 'd', ð: 'd', ø: 'o', ß: 'ss', æ: 'ae', œ: 'oe', þ: 'th' };

/** Validate and normalize a user query. Length is measured in Unicode code points. */
export function normalizeQueryInput(raw) {
  if (typeof raw !== 'string') return { ok: false, error: 'invalid_type' };
  const cleaned = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .normalize('NFC');
  const codePoints = [...cleaned];
  if (codePoints.length === 0) return { ok: false, error: 'empty_query' };
  if (codePoints.length > MAX_QUERY_CODE_POINTS) return { ok: false, error: 'query_too_long' };
  return { ok: true, query: cleaned };
}

export function normalizeForIndex(text) {
  return String(text ?? '').normalize('NFKC').toLowerCase();
}

/** Fold accents/diacritics for Latin-script tokens only (keeps Devanagari/Arabic/Cyrillic intact). */
export function foldToken(token) {
  let t = normalizeForIndex(token);
  if (!/\p{Script=Latin}/u.test(t)) return t;
  t = [...t].map((ch) => LATIN_MAP[ch] ?? ch).join('');
  return t.normalize('NFD').replace(/\p{M}+/gu, '').normalize('NFC');
}

/** Fold a full string for phrase/alias matching. */
export function foldText(text) {
  return normalizeForIndex(text)
    .replace(/[ıİŁłĐđÐðØøßÆæŒœÞþ]/g, (ch) => LATIN_MAP[ch] ?? ch)
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .normalize('NFC')
    .replace(/[’'`]/g, '')
    .replace(/[‐‑‒–—−]/g, '-');
}

const segmenters = new Map();
function segmenterFor(locale) {
  const key = SUPPORTED_LOCALES.includes(locale) ? locale : 'en';
  if (!segmenters.has(key)) {
    segmenters.set(key, new Intl.Segmenter(key, { granularity: 'word' }));
  }
  return segmenters.get(key);
}

/**
 * Tokenize text for BM25. Adds compact identifier forms (e.g. `wve n531` ->
 * `wven531`) and Chinese character bigrams *within* ICU word segments. Bigrams are
 * deliberately not generated across word boundaries (avoids matches such as "是什"
 * from "什么是" that made off-topic Chinese queries look relevant).
 * @returns {string[]}
 */
export function tokenize(text, locale = 'en') {
  const norm = normalizeForIndex(text);
  const tokens = [];
  const seg = segmenterFor(locale);
  for (const part of seg.segment(norm)) {
    if (!part.isWordLike) continue;
    const folded = foldToken(part.segment);
    tokens.push(folded);
    if (/\p{Script=Han}/u.test(part.segment) && [...part.segment].length > 1) {
      const chars = [...part.segment];
      for (let i = 0; i < chars.length - 1; i++) tokens.push(chars[i] + chars[i + 1]);
    }
  }
  // Compact compound identifiers: WVE-N531 -> wven531, ENTR-601-44 -> entr60144.
  for (const m of norm.matchAll(/[a-z0-9]+(?:[-/][a-z0-9]+)+/g)) {
    const compact = m[0].replace(/[-/]/g, '');
    if (/[a-z]/.test(compact) && /\d/.test(compact)) tokens.push(compact);
  }
  // NCT identifiers written with spaces/dashes: "NCT 04906460" -> nct04906460.
  for (const m of norm.matchAll(/nct[\s-]*(\d{8})/g)) tokens.push(`nct${m[1]}`);
  return tokens;
}

/** Tokenize a query and drop stopwords (falls back to all tokens if everything is a stopword). */
export function tokenizeQuery(query, locale, stopwords) {
  // Query-only normalization of English possessives ("Aziz's" -> "aziz") so
  // names match the indexed title token without altering document tokenization.
  const rawAll = tokenize(query, locale);
  const all = rawAll.map((t) => (/^\p{L}{2,}['’]s$/u.test(t) ? t.replace(/['’]s$/u, '') : t));
  if (!stopwords) return { tokens: all, all };
  const tokens = all.filter((t) => !stopwords.has(t));
  return { tokens: tokens.length > 0 ? tokens : all, all };
}
