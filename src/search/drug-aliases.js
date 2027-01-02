/**
 * Source-grounded multilingual drug alias recognition (Phase 9 final fix).
 *
 * Verified aliases are derived only from published Dictionary documents:
 *  - a parenthetical term-name pair such as "Brand (Generic)" (ASCII/fullwidth
 *    brackets, optional multi-alias lists) in a drug-context entry;
 *  - an explicit marketed/brand name cue in the published description or chunk
 *    text (localized cues in all 10 supported languages);
 *  - alias lists that immediately follow a known term/brand name in published
 *    text (for example "Brand (Generic, localized)").
 *
 * No drug-specific alias mapping or unpublished research code is hardcoded.
 * Matching is case-insensitive and bidirectional (brand/localized -> dictionary
 * term and generic/localized -> brand-bearing dictionary entry).
 */
import { foldText, foldToken, tokenize } from './text.js';
import { stopwordsForLocale } from './stopwords.js';
import { tokensRelated } from './query-focus.js';

const MAX_ALIAS_CODE_POINTS = 60;

function codePointLength(value) {
  return [...String(value ?? '')].length;
}

function cleanAlias(raw) {
  let value = String(raw ?? '')
    .normalize('NFKC')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  value = value.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').trim();
  if (!value) return null;
  const len = codePointLength(value);
  if (len < 2 || len > MAX_ALIAS_CODE_POINTS) return null;
  const letters = value.match(/\p{L}/gu) || [];
  if (letters.length < 2) return null;
  // Reject short all-caps abbreviations (BMD, AE, FDA, ITT, ...), while keeping
  // real brand names such as AGAMREE (7 letters) and alphanumeric codes.
  if (/^[\p{Lu}\d-]{2,5}$/u.test(value) && !/\d/.test(value)) return null;
  if (value.split(/\s+/).length > 4) return null;
  return value;
}

function aliasKey(alias) {
  return foldText(alias).replace(/[\u2018\u2019'`]/g, '').replace(/\s+/g, ' ').trim();
}

function addAlias(target, raw, listName, method) {
  const alias = cleanAlias(raw);
  if (!alias) return;
  const key = aliasKey(alias);
  if (!key) return;
  let existing = target.find((item) => aliasKey(item.alias) === key);
  if (!existing) {
    existing = { alias, key, methods: [], roles: [] };
    target.push(existing);
  }
  if (!existing.methods.includes(method)) existing.methods.push(method);
  if (!existing.roles.includes(listName)) existing.roles.push(listName);
}

function parseTermAliases(termName) {
  const value = String(termName ?? '').normalize('NFKC').trim();
  const match = value.match(/^(.+?)\s*[（(]\s*(.+?)\s*[)）]\s*$/u);
  if (!match) return null;
  const rawBase = match[1].trim();
  // A branded product term is a single Latin name (optionally with a number,
  // e.g. "Brand 51"); multi-word ordinary terminology is not treated as a drug.
  if (!/^[\p{Script=Latin}][\p{L}\p{N}'-]*(?:\s+\d+)?$/u.test(rawBase)) return null;
  const base = cleanAlias(rawBase);
  if (!base) return null;
  const items = match[2]
    .split(/[,，、;；]/u)
    .map((part) => cleanAlias(part))
    .filter(Boolean);
  if (items.length === 0) return null;
  const unique = new Set([base, ...items].map(aliasKey));
  if (unique.size < 2) return null;
  return { base, items };
}

// Generic drug-context cues used only to guard parenthetical term-name pairs
// against ordinary medical terms (e.g. "Muscle fiber (Myofiber)"). Explicit
// marketed-as cues do not need this guard because the cue itself is the source
// relationship.
const DRUG_CONTEXT_RE = /(?:medic(?:ine|ation|inal)|drug|pharmac|oral|inhibit\w*|hdac|deacetyl\w*|dose|dosage|tablet|capsule|infusion|medicament\w*|medicamento\w*|farmaco\w*|arznei\w*|medikament\w*|hemm\w*|ilac\w*|ila[cç]\w*|iltac\w*|inhib\w*|m[eé]dicament\w*|m[eé]dicamente\w*|пероральн\w*|лекарств\w*|препарат\w*|ингибит\w*|ингибитор\w*|دواء|فموي|مثبط|दवा|दवाई|मौखिक|निरोधक|药|药品|药物|口服|抑制)/iu;

function hasDrugContext(doc) {
  const description = String(doc?.description ?? '');
  const definition = String(doc?.term?.definition ?? '');
  return DRUG_CONTEXT_RE.test(`${description}\n${definition}`);
}

const BRAND_CUE_PATTERNS = [
  /(?:marketed|sold|commerciali[sz]ed|available|distributed)\s+(?:as|under\s+(?:the\s+)?(?:brand|trade|commercial)\s+name)\s+([\p{Lu}][\p{L}\p{N}-]{2,}(?:\s+[A-Z0-9-]{1,})?)/giu,
  /(?:comercializad[ao]|vendid[ao])\s+como\s+([\p{Lu}][\p{L}\p{N}-]{2,}(?:\s+[A-Z0-9-]{1,})?)/giu,
  /commercialis[ée]e?\s+(?:sous\s+le\s+nom(?:\s+d['’])?|comme)\s+([\p{Lu}][\p{L}\p{N}-]{2,}(?:\s+[A-Z0-9-]{1,})?)/giu,
  /unter\s+dem\s+(?:Marken|Handels)namen\s+([\p{Lu}][\p{L}\p{N}-]{2,})/giu,
  /als\s+([\p{Lu}][\p{L}\p{N}-]{2,})\s+vermarktet/giu,
  /([\p{Lu}][\p{L}\p{N}-]{2,}(?:\s+[A-Z0-9-]{1,})?)\s+ad[ıi]yla\s+pazarlan/giu,
  /以\s*([\p{Lu}][\p{L}\p{N}-]{2,})\s*为(?:商品名|商标|商号)/gu,
  /([\p{Lu}][\p{L}\p{N}-]{2,})\s+नाम\s+से\s+(?:विपणित|विक्रय|बाजार)/gu,
  /(?:под|с)\s+(?:торговым\s+)?названием\s+([\p{Lu}][\p{L}\p{N}-]{2,})/giu,
  /(?:ي[\u064B-\u065F]*س[\u064B-\u065F]*و[\u064B-\u065F]*ق|ي[\u064B-\u065F]*ب[\u064B-\u065F]*اع)[^.\n]{0,40}?باسم\s+([\p{Lu}][\p{L}\p{N}-]{2,})/gu,
];
const BRAND_CUE_PATTERNS_BY_LOCALE = {
  en: [0], es: [1], pt: [1], fr: [2], de: [3, 4], tr: [5], zh: [6], hi: [7], ru: [8], ar: [9],
};

function extractBrandCueAliases(text, locale = 'en') {
  const found = [];
  const indexes = BRAND_CUE_PATTERNS_BY_LOCALE[locale] || BRAND_CUE_PATTERNS.map((_, i) => i);
  for (const index of indexes) {
    const pattern = BRAND_CUE_PATTERNS[index];
    pattern.lastIndex = 0;
    for (const match of String(text ?? '').matchAll(pattern)) {
      if (match[1]) found.push(match[1].trim());
    }
  }
  return found;
}

const CUE_HINTS_BY_LOCALE = {
  en: ['marketed as', 'sold as', 'commercialized as', 'commercialised as', 'available as', 'distributed as', 'under the brand', 'under the trade'],
  es: ['comercializad', 'vendid'],
  pt: ['comercializad', 'vendid'],
  fr: ['commercialis'],
  de: ['vermarktet', 'markenname', 'handelsname'],
  tr: ['pazarlan', 'adıyla'],
  zh: ['商品名', '商标', '商号'],
  hi: ['विपणित', 'विक्रय', 'बाजार'],
  ru: ['названием'],
  ar: ['باسم'],
};

function hasLocaleCueHint(text, locale) {
  const hints = CUE_HINTS_BY_LOCALE[locale] || null;
  if (!hints) return true;
  const lower = String(text ?? '').normalize('NFKC').toLowerCase();
  return hints.some((hint) => lower.includes(hint));
}

function extractParentheticalAliasLists(text, knownAliases, locale) {
  const found = [];
  const source = String(text ?? '').normalize('NFKC');
  const knownKeys = knownAliases.map((alias) => aliasKey(alias)).filter(Boolean);
  if (knownKeys.length === 0) return found;
  const stopwords = stopwordsForLocale(locale);
  const parenRe = /([\p{L}\p{N}][\p{L}\p{N}\s'’ -]{0,60}?)\s*[（(]\s*([^()（）]{1,120}?)\s*[)）]/gu;
  for (const match of source.matchAll(parenRe)) {
    const prefix = match[1].trim();
    const prefixKey = aliasKey(prefix);
    if (!knownKeys.some((known) => prefixKey === known
      || prefixKey.endsWith(` ${known}`)
      || (/[\p{Script=Han}]/u.test(known) && prefixKey.endsWith(known)))) continue;
    for (const part of match[2].split(/[,，、;；]/u)) {
      const alias = cleanAlias(part);
      if (!alias) continue;
      if (/[\p{Script=Han}]/u.test(alias)) {
        if (codePointLength(alias) <= 20) found.push(alias);
        continue;
      }
      const tokens = tokenize(alias, locale).map((token) => foldToken(token)).filter(Boolean);
      if (tokens.length === 0) continue;
      if (tokens.some((token) => stopwords.has(token))) continue;
      if (tokens.length > 3) continue;
      found.push(alias);
    }
  }
  return found;
}

/**
 * Extract verified drug aliases for one published Dictionary document.
 * @param {{ term?: { name?: string, definition?: string }, description?: string, locale?: string }} doc
 * @param {string[]} chunkTexts
 * @returns {{ aliases: Array<{alias:string,key:string,methods:string[],roles:string[]}>, brandAliases: string[], genericAliases: string[], methods: string[] }}
 */
export function extractDocumentDrugAliases(doc, chunkTexts = []) {
  const termName = String(doc?.term?.name ?? '').trim();
  if (!termName) return { aliases: [], brandAliases: [], genericAliases: [], methods: [] };
  const locale = String(doc?.locale ?? 'en');
  const chunks = Array.isArray(chunkTexts) ? chunkTexts.filter((text) => typeof text === 'string' && text) : [];
  const allText = [doc?.title, doc?.description, ...chunks].filter(Boolean).join('\n');
  const aliases = [];
  const brandAliases = [];
  const genericAliases = [];
  const methods = new Set();

  const parsed = parseTermAliases(termName);
  const hasContext = parsed ? hasDrugContext(doc) : false;

  if (parsed && hasContext) {
    const baseIsLatinTitle = /^[\p{Script=Latin}][\p{L}\p{N} -]*$/u.test(parsed.base);
    const baseRole = baseIsLatinTitle ? 'brand' : 'generic';
    addAlias(aliases, parsed.base, baseRole, 'term_name_parenthetical');
    if (baseRole === 'brand') brandAliases.push(parsed.base); else genericAliases.push(parsed.base);
    for (const item of parsed.items) {
      addAlias(aliases, item, 'generic', 'term_name_parenthetical');
      genericAliases.push(item);
    }
    methods.add('term_name_parenthetical');
  } else {
    addAlias(aliases, termName, 'generic', 'term_name');
    genericAliases.push(termName);
    methods.add('term_name');
  }

  if (hasLocaleCueHint(allText, locale)) {
    const cueAliases = extractBrandCueAliases(allText, locale);
    for (const alias of cueAliases) {
      addAlias(aliases, alias, 'brand', 'brand_name_cue');
      brandAliases.push(alias);
      methods.add('brand_name_cue');
    }
  }

  // Additional alias lists in published text that directly follow a known name.
  // Only run the parenthetical scan after a verified drug context/name has
  // already produced at least two aliases (keeps extraction fast and precise).
  const known = aliases.map((item) => item.alias);
  if (known.length >= 2 && (aliases.length >= 2) && /[（(]/.test(allText)) {
    for (const alias of extractParentheticalAliasLists(allText, known, locale)) {
      addAlias(aliases, alias, 'generic', 'published_parenthetical');
      genericAliases.push(alias);
      methods.add('published_parenthetical');
    }
  }

  const uniqueAliases = [];
  const seen = new Set();
  for (const item of aliases) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    uniqueAliases.push(item);
  }
  const uniqStrings = (arr) => [...new Map(arr.filter(Boolean).map((a) => [aliasKey(a), cleanAlias(a)]).filter(([, a]) => a)).values()];
  const brand = uniqStrings(brandAliases);
  const generic = uniqStrings(genericAliases);
  const isDrugAlias = uniqueAliases.length >= 2 && brand.length >= 1 && generic.length >= 1;
  if (!isDrugAlias) return { aliases: [], brandAliases: [], genericAliases: [], methods: [] };
  return {
    aliases: uniqueAliases.filter((item) => brand.some((value) => aliasKey(value) === item.key) || generic.some((value) => aliasKey(value) === item.key)),
    brandAliases: brand,
    genericAliases: generic,
    methods: [...methods],
  };
}

function aliasTokens(alias, locale) {
  return [...new Set(tokenize(alias, locale).map((token) => foldToken(token)).filter(Boolean))];
}

/**
 * Build a locale-scoped drug alias index from published Dictionary documents.
 * @param {{documents: object[], locale: string, textsByDoc?: Map<string, string[]>}} params
 */
export function buildDrugAliasIndex({ documents = [], locale = 'en', textsByDoc = new Map() } = {}) {
  const entries = [];
  const byDoc = new Map();
  const byAliasKey = new Map();
  // Published translation-group term names (metadata only, all locales) are
  // also verified aliases of the same Dictionary entity. This lets a Latin INN
  // query resolve in locales whose page uses only the localized term (and vice
  // versa) without any hardcoded cross-language drug map.
  const docsByTranslationGroup = new Map();
  for (const doc of documents) {
    if (!doc || doc.source_type !== 'dictionary' || !doc.term?.name || !doc.translation_group_id) continue;
    if (!docsByTranslationGroup.has(doc.translation_group_id)) docsByTranslationGroup.set(doc.translation_group_id, []);
    docsByTranslationGroup.get(doc.translation_group_id).push(doc);
  }
  for (const doc of documents) {
    if (!doc || doc.source_type !== 'dictionary' || doc.locale !== locale) continue;
    const termName = String(doc.term?.name ?? '');
    const texts = textsByDoc.get(doc.document_id) || [];
    const hasParentheticalTerm = /[（(]/.test(termName);
    if (!hasParentheticalTerm) {
      const docText = [doc.title, doc.description, ...texts].filter(Boolean).join('\n');
      if (!hasLocaleCueHint(docText, locale)) continue;
    }
    const extracted = extractDocumentDrugAliases(doc, texts);
    if (extracted.aliases.length < 2) continue;
    const entry = {
      entity_id: doc.translation_group_id || doc.source_id || doc.document_id,
      slug: doc.source_id || doc.document_id,
      document_id: doc.document_id,
      locale,
      aliases: extracted.aliases.map((item) => item.alias),
      aliasKeys: extracted.aliases.map((item) => item.key),
      brandAliases: [...extracted.brandAliases],
      genericAliases: [...extracted.genericAliases],
      methods: [...extracted.methods],
    };
    const linkedDocs = docsByTranslationGroup.get(doc.translation_group_id) || [];
    for (const other of linkedDocs) {
      const otherTerm = String(other.term?.name ?? '').trim();
      if (!otherTerm) continue;
      const parsedOther = parseTermAliases(otherTerm);
      const candidates = parsedOther ? [parsedOther.base, ...parsedOther.items] : [otherTerm];
      for (const raw of candidates) {
        const alias = cleanAlias(raw);
        const key = alias ? aliasKey(alias) : null;
        if (!alias || !key || entry.aliasKeys.includes(key)) continue;
        entry.aliases.push(alias);
        entry.aliasKeys.push(key);
        const isBrand = entry.brandAliases.some((brand) => aliasKey(brand) === key);
        if (isBrand) {
          if (!entry.brandAliases.some((brand) => aliasKey(brand) === key)) entry.brandAliases.push(alias);
        } else if (!entry.genericAliases.some((generic) => aliasKey(generic) === key)) {
          entry.genericAliases.push(alias);
        }
        if (!entry.methods.includes('translation_group_term')) entry.methods.push('translation_group_term');
      }
    }
    entries.push(entry);
    byDoc.set(doc.document_id, entry);
    for (const key of entry.aliasKeys) {
      if (!byAliasKey.has(key)) byAliasKey.set(key, []);
      byAliasKey.get(key).push(entry);
    }
  }
  return { locale, entries, byDoc, byAliasKey };
}

function isHanChar(ch) {
  return /\p{Script=Han}/u.test(ch);
}

function boundaryAllowed(ch) {
  if (!ch) return true;
  if (isHanChar(ch)) return true;
  return !/[\p{L}\p{N}]/u.test(ch);
}

/**
 * True when a query/text mentions one verified alias (case-insensitive,
 * tolerant of Chinese particles adjacent to a Latin brand name, and light
 * inflection for alphabetic languages).
 */
export function textMentionsAlias(text, alias, locale = 'en') {
  const source = foldText(String(text ?? '')).replace(/[\u2018\u2019'`]/g, '').replace(/\s+/g, ' ');
  const target = aliasKey(alias);
  if (!source || !target) return false;
  const hasHan = /[\p{Script=Han}]/u.test(target);
  let from = 0;
  while (from <= source.length) {
    const idx = source.indexOf(target, from);
    if (idx < 0) break;
    const before = idx > 0 ? [...source.slice(0, idx)].slice(-1)[0] : '';
    const after = [...source.slice(idx + target.length)].slice(0, 1)[0] || '';
    if (hasHan || (boundaryAllowed(before) && boundaryAllowed(after))) return true;
    from = idx + Math.max(1, target.length);
  }
  // Light inflection fallback for single-token alphabetic names (e.g. Russian
  // case endings) and multi-word alias token sequences.
  const aliasTokens = tokenize(alias, locale).map((token) => foldToken(token)).filter(Boolean);
  if (aliasTokens.length === 0) return false;
  const textTokens = tokenize(text, locale).map((token) => foldToken(token)).filter(Boolean);
  if (aliasTokens.length === 1) {
    const a = aliasTokens[0];
    if ([...a].length < 4) return false;
    return textTokens.some((token) => tokensRelated(token, a, locale));
  }
  for (let i = 0; i + aliasTokens.length <= textTokens.length; i++) {
    let ok = true;
    for (let j = 0; j < aliasTokens.length; j++) {
      if (!tokensRelated(textTokens[i + j], aliasTokens[j], locale)) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

/**
 * Match a query against the locale drug alias index.
 * @returns {{matches: Map<string, object>, entities: object[], ambiguous: object[]}}
 */
export function matchQueryDrugAliases({ query, locale = 'en', index, allowedDocIds = null } = {}) {
  const matches = new Map();
  const entities = [];
  const ambiguous = [];
  if (!index) return { matches, entities, ambiguous };
  const allowed = (docId) => !allowedDocIds || allowedDocIds.has(docId);
  for (const entry of index.entries) {
    if (!allowed(entry.document_id)) continue;
    const matchedAliases = entry.aliases.filter((alias) => textMentionsAlias(query, alias, locale));
    if (matchedAliases.length === 0) continue;
    const evidence = {
      entity_id: entry.entity_id,
      slug: entry.slug,
      document_id: entry.document_id,
      aliases: entry.aliases,
      brandAliases: entry.brandAliases,
      genericAliases: entry.genericAliases,
      matchedAliases,
      methods: entry.methods,
    };
    matches.set(entry.document_id, evidence);
    entities.push(evidence);
  }
  return { matches, entities, ambiguous };
}

/**
 * True when text mentions at least one verified alias. The text is normalized
 * and tokenized at most once, so callers can validate a document against all
 * aliases of an entity efficiently.
 */
export function textMentionsAnyAlias(text, aliases, locale = 'en', { tokenFallback = true } = {}) {
  const folded = foldText(String(text ?? '')).replace(/[\u2018\u2019'`]/g, '').replace(/\s+/g, ' ');
  if (!folded) return false;
  const aliasStrings = [...new Set((aliases || []).map((alias) => String(alias ?? '').trim()).filter(Boolean))];
  if (aliasStrings.length === 0) return false;
  for (const alias of aliasStrings) {
    const target = aliasKey(alias);
    if (!target) continue;
    const hasHan = /[\p{Script=Han}]/u.test(target);
    let from = 0;
    while (from <= folded.length) {
      const idx = folded.indexOf(target, from);
      if (idx < 0) break;
      const before = idx > 0 ? [...folded.slice(0, idx)].slice(-1)[0] : '';
      const after = [...folded.slice(idx + target.length)].slice(0, 1)[0] || '';
      if (hasHan || (boundaryAllowed(before) && boundaryAllowed(after))) return true;
      from = idx + Math.max(1, target.length);
    }
  }
  if (!tokenFallback) return false;
  const textTokens = tokenize(text, locale).map((token) => foldToken(token)).filter(Boolean);
  if (textTokens.length === 0) return false;
  for (const alias of aliasStrings) {
    const aliasTokens = tokenize(alias, locale).map((token) => foldToken(token)).filter(Boolean);
    if (aliasTokens.length === 0) continue;
    if (aliasTokens.length === 1) {
      const a = aliasTokens[0];
      if ([...a].length < 4) continue;
      if (textTokens.some((token) => tokensRelated(token, a, locale))) return true;
      continue;
    }
    for (let i = 0; i + aliasTokens.length <= textTokens.length; i++) {
      let ok = true;
      for (let j = 0; j < aliasTokens.length; j++) {
        if (!tokensRelated(textTokens[i + j], aliasTokens[j], locale)) { ok = false; break; }
      }
      if (ok) return true;
    }
  }
  return false;
}

export function drugAliasTokens(aliases, locale = 'en') {
  const tokens = [];
  const seen = new Set();
  for (const alias of aliases || []) {
    for (const token of aliasTokens(alias, locale)) {
      if (!token || seen.has(token)) continue;
      seen.add(token);
      tokens.push(token);
    }
  }
  return tokens;
}

export { aliasKey as drugAliasKey, cleanAlias as cleanDrugAlias };
