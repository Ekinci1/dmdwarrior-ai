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

function normalizeLocaleKey(locale) {
  const raw = String(locale ?? '').trim().toLowerCase();
  if (CONSTIPATION_CANONICAL[raw]) return raw;
  const base = raw.split(/[-_]/)[0];
  return CONSTIPATION_CANONICAL[base] ? base : 'en';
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
  if (!matchesConstipation) return { query, expanded: false, extraTerms: [] };
  const canonical = CONSTIPATION_CANONICAL[localeKey];
  // Only skip expansion when the canonical term is actually present as a word
  // (not merely a substring of an inflected form such as Russian "запором").
  const escaped = canonical.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const alreadyPresent = new RegExp(`(^|[^\\p{L}])${escaped}($|[^\\p{L}])`, 'iu').test(query);
  if (alreadyPresent) return { query, expanded: false, extraTerms: [] };
  return { query: `${query} ${canonical}`, expanded: true, extraTerms: [canonical] };
}
