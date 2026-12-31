/**
 * Query expansion for colloquial/lay health phrases (Phase 7 regression).
 *
 * Real parents often search in plain language (e.g. Turkish "oğlum kabız oldu",
 * English "my son is constipated"). Appending the published canonical term for
 * the requested locale improves both lexical matching and cross-lingual E5
 * retrieval without generating or altering any answer text. Expansion never
 * touches exact identifiers (NCT/exon/drug) and only activates for curated
 * lay-term patterns.
 */
const CONSTIPATION_CANONICAL = {
  en: 'constipation',
  tr: 'kabızlık',
  zh: '便秘',
  hi: 'कब्ज',
  es: 'estreñimiento',
  fr: 'constipation',
  de: 'verstopfung',
  pt: 'constipação',
  ru: 'запор',
  ar: 'الإمساك',
};

const CONSTIPATION_PATTERNS = [
  /\bkab[ıi]z/iu, // Turkish kabız / kabızlık / kabızlığın
  /constipat/iu, // English/French constipated/constipation
  /constip[ée]/iu, // French constipé/constipée
  /constipa[cç][aã]o/iu, // Portuguese constipação
  /estre[ñn]i/iu, // Spanish estreñido/estreñimiento
  /verstopf/iu, // German verstopft/Verstopfung
  /запор/iu, // Russian запор/запором
  /إمساك/u, // Arabic إمساك/الإمساك
  /便秘/u, // Chinese constipation
  /कब्ज/u, // Hindi कब्ज
];

// Lay swimming verbs/adjectives often differ lexically from the published
// hydrotherapy terminology (e.g. French "nager" vs "natation", Spanish "nadar"
// vs "natación"). Append the published canonical terms for retrieval only.
const SWIMMING_CANONICAL = {
  en: ['hydrotherapy', 'swimming'],
  tr: ['hidroterapi', 'yüzme'],
  zh: ['水疗法', '游泳'],
  hi: ['हाइड्रोथेरेपी', 'तैराकी'],
  es: ['hidroterapia', 'natación'],
  fr: ['hydrothérapie', 'natation'],
  de: ['Hydrotherapie', 'Schwimmen'],
  pt: ['hidroterapia', 'natação'],
  ru: ['гидротерапия', 'плавание'],
  ar: ['العلاج المائي', 'السباحة'],
};

const SWIMMING_PATTERNS = [
  /\bswim(?:ming|s)?\b/iu,
  /\b(?:yüz|yuz)(?:me|mek|ebilir|abilir|er|ar|üyor|uyor|ıyor|iyor|dürme|durma)\p{L}*/iu,
  /游泳/u,
  /तैर/u,
  /\b(?:nadar|nadando|nataci[oó]n)\b/iu,
  /\b(?:nager|nage|natation)\b/iu,
  /\bschwimm\p{L}*/iu,
  /\b(?:nadar|nadando|nata[çc][ãa]o)\b/iu,
  /плава\p{L}*|плавание/iu,
  /السباحة|سباحة|يسبح|سباح/u,
];

function normalizeLocaleKey(locale) {
  const raw = String(locale ?? '').trim().toLowerCase();
  if (CONSTIPATION_CANONICAL[raw]) return raw;
  const base = raw.split(/[-_]/)[0];
  return CONSTIPATION_CANONICAL[base] ? base : 'en';
}

function hasStandaloneTerm(query, term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}])${escaped}($|[^\\p{L}])`, 'iu').test(query);
}

/**
 * Expand a query for retrieval only. Returns the original query when no rule applies.
 * @returns {{ query: string, expanded: boolean, extraTerms: string[] }}
 */
export function expandQuery(query, locale = 'en') {
  if (typeof query !== 'string' || !query.trim()) return { query: String(query ?? ''), expanded: false, extraTerms: [] };
  const localeKey = normalizeLocaleKey(locale);
  const matchesConstipation = CONSTIPATION_PATTERNS.some((re) => re.test(query))
    // Portuguese "constipado" = constipated; Spanish "constipado" means a cold, so only expand it for pt.
    || (localeKey === 'pt' && /constipad/iu.test(query));
  if (matchesConstipation) {
    const canonical = CONSTIPATION_CANONICAL[localeKey];
    // Only skip expansion when the canonical term is actually present as a word
    // (not merely a substring of an inflected form such as Russian "запором").
    if (hasStandaloneTerm(query, canonical)) return { query, expanded: false, extraTerms: [] };
    return { query: `${query} ${canonical}`, expanded: true, extraTerms: [canonical] };
  }
  if (SWIMMING_PATTERNS.some((re) => re.test(query))) {
    const terms = SWIMMING_CANONICAL[localeKey].filter((term) => !hasStandaloneTerm(query, term));
    if (terms.length === 0) return { query, expanded: false, extraTerms: [] };
    return { query: `${query} ${terms.join(' ')}`, expanded: true, extraTerms: terms };
  }
  return { query, expanded: false, extraTerms: [] };
}
