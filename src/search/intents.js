/**
 * Lightweight query-intent cues used for type-aware ranking (Phase 4).
 * These only adjust ranking among results that already passed the relevance
 * gate and exact-identifier guardrails; they never generate or alter content.
 */
const DEFINITION_PATTERNS = [
  /what\s+(?:is|are|does|do)\b/,
  /\bdefine\b/,
  /\bmeaning\b/,
  /nedir\b/,
  /ne\s+demek/,
  /ne\s+anlama/,
  /tan[ıi]m[ıi]/,
  /qu[eé]\s+es/,
  /significa/,
  /qu['’]est-ce/,
  /signifie/,
  /was\s+ist/,
  /bedeutet/,
  /o\s+que\s+[eé]/,
  /что\s+такое/,
  /означает/,
  /ما\s+هو/,
  /ماذا\s+يعني/,
  /क्या\s+है|क्या\s+मतलब|मतलब/,
  /是什么|什麽是|什么意思|什麼意思|含义|含義/,
];

const EXON_TOOL_PATTERNS = [
  /deletion/,
  /d[eé]l[eé]tion/,
  /dele[cç][aã]o/,
  /delesyon|silinme|silmesi|silinmesi/,
  /duplication|duplikasyon|d[uú]plicaci[oó]n/,
  /缺失|重复|重複/,
  /делец|дуплик/,
  /حذف|تكرار/,
  /डिलीशन|डुप्लिकेशन/,
];

export function isDefinitionQuery(query) {
  const q = String(query ?? '').toLowerCase();
  return DEFINITION_PATTERNS.some((re) => re.test(q));
}

export function isExonToolIntent(query) {
  const q = String(query ?? '').toLowerCase();
  return EXON_TOOL_PATTERNS.some((re) => re.test(q));
}
