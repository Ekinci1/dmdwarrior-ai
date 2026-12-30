/**
 * Exact-identifier detection for search guardrails:
 *  - NCT trial numbers
 *  - exon numbers / ranges (multilingual keywords)
 *  - curated drug/trial alias groups (prototype list derived from sampled DMDWarrior pages)
 *
 * IMPORTANT: This list is a Phase 1 prototype. Before production (Phase 3) it must be
 * reviewed editorially and extended from the full published corpus.
 */
import { foldText } from './text.js';

export const DRUG_ALIAS_GROUPS = [
  { id: 'wve-n531', defs: ['wve[\\s-]?n531', 'forward[\\s-]?53'] },
  { id: 'aoc-1044', defs: ['aoc[\\s-]?1044', 'safari[\\s-]?44', 'delpacibart[\\s-]?zotadirsen'] },
  { id: 'elevidys', defs: ['elevidys', 'delandistrogene(?:[\\s-]+moxeparvovec)?', 'srp[\\s-]?9001'] },
  {
    id: 'viltolarsen',
    defs: ['viltolarsen[a-z]*', 'viltepso', 'ns[\\s-]?065', 'ncnp[\\s-]?01', 'вилтоларсен[\\p{L}]*'],
  },
];

const ALIAS_PATTERNS = DRUG_ALIAS_GROUPS.map((group) => ({
  id: group.id,
  patterns: group.defs.map((def) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${def})(?![\\p{L}\\p{N}])`, 'giu')),
}));

/** Return ids of drug/trial alias groups mentioned in the given text. */
export function detectDrugGroups(text) {
  const folded = foldText(text);
  const hits = [];
  for (const group of ALIAS_PATTERNS) {
    if (group.patterns.some((re) => { re.lastIndex = 0; return re.test(folded); })) hits.push(group.id);
  }
  return hits;
}

/** Extract 8-digit NCT ids written as NCT########, NCT ######## or NCT-########. */
export function extractNctIds(text) {
  const ids = new Set();
  for (const m of String(text).matchAll(/NCT[\s-]*(\d{8})/gi)) ids.add(`NCT${m[1]}`);
  return [...ids];
}

// Exon keyword in the 10 supported languages; allows common suffixes/prefixes.
const EXON_KEYWORD = [
  'exons?',
  'ekzons?',
  '[eé]x[oóô]n(?:es|s)?',
  'экзон[\\p{L}]*',
  '(?:ال)?[إأا]?كسون(?:ات)?',
  '外显子',
  'एक्सॉन',
  'एक्सोन',
].join('|');

const EXON_PATTERN = new RegExp(`(?:${EXON_KEYWORD})[\\s-]*(?:no\\.?|number|numaras[ıi]|numaral[ıi])?[\\s:#-]*(\\d{1,2})(?:\\s*[-–/]\\s*(\\d{1,2}))?`, 'giu');

/**
 * Extract exon numbers/ranges mentioned in a text.
 * @returns {{start:number,end:number}[]}
 */
export function extractExonRanges(text) {
  const ranges = [];
  const s = String(text ?? '').normalize('NFC');
  let m;
  EXON_PATTERN.lastIndex = 0;
  while ((m = EXON_PATTERN.exec(s)) !== null) {
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || a > 79) continue;
    if (b < 1 || b > 79) {
      ranges.push({ start: a, end: a });
      continue;
    }
    ranges.push({ start: Math.min(a, b), end: Math.max(a, b) });
  }
  return ranges;
}

/**
 * Exon numbers that identify a document (from its stable slug first, then title).
 * Deliberately does NOT scan full body text so a page is not tagged with every
 * exon it happens to mention.
 */
export function extractDocExonNumbers(doc) {
  const fromSlug = extractExonRanges(String(doc.source_id ?? '').replace(/-/g, ' '));
  const ranges = fromSlug.length > 0 ? fromSlug : extractExonRanges(doc.title ?? '');
  const nums = new Set();
  for (const r of ranges) for (let n = r.start; n <= r.end; n++) nums.add(n);
  return [...nums].sort((a, b) => a - b);
}

export function docMatchesExonRanges(docExonNumbers, ranges) {
  if (!ranges || ranges.length === 0) return false;
  return docExonNumbers.some((n) => ranges.some((r) => n >= r.start && n <= r.end));
}
