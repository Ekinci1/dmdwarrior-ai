/**
 * Phase 9 relevance policy: intent-based source selection, verified country
 * filtering for clinical trials, and verified trial status filtering.
 *
 * Pure functions only; no network/state. The engine applies the returned
 * constraints before relevance scoring/ranking (and still keeps exact
 * identifier guardrails); ranking never generates content.
 */
import { isExonToolIntent, hasClinicalTrialCue } from './intents.js';

export const ACTIVE_TRIAL_STATUSES = ['Recruiting', 'ActiveNotRecruiting', 'EnrollingByInvitation'];
export const RECRUITING_TRIAL_STATUSES = ['Recruiting'];
export const ENROLLING_BY_INVITATION_STATUSES = ['EnrollingByInvitation'];

// Strong news/results cues: these switch to articles + clinical trials even
// when the query also contains a generic trial/phase word.
const STRONG_NEWS_PATTERNS = [
  /\b(?:news|results?|new\s+results?|update|updates|announcement|announced|developments?|breaking|latest\s+results?)\b/i,
  /\b(?:latest|recent|recently)\b.*\b(?:research|news|developments?|updates?)\b/i,
  /\b(?:research|dmd|duchenne)\b.*\b(?:news|updates?|developments?)\b/i,
  /son\s+gel[ıi][şs]meler/i,
  /g[üu]ncel\s+haber/i,
  /haber\p{L}*/iu,
  /\bsonu[çc](?:lar[ıi])?\b/i,
  /最新|新闻|结果|成果|进展|更新/,
  /ताज़ा|नवीनतम|समाचार|अपडेट|परिणाम/,
  /[úu]ltimas?\s+noticias?|novedades|actualizaci[oó]n|resultados?/i,
  /derni[èe]res?\s+(?:actualit[ée]s|nouvelles)|actualit[ée]s|r[ée]sultats?/i,
  /neueste|aktuell|nachrichten|neuigkeiten|ergebnis(?:se)?/i,
  /[úu]ltimas?\s+not[íi]cias|novidades|atualiza[çc][ãa]o|resultados?/i,
  /последн\S*\s+новост\S*|новост\S*|обновлен\S*|результат\S*/i,
  /أحدث\s+الأخبار|آخر\s+الأخبار|أخبار|تحديث|نتائج|نتيجة/,
];

// Invitation-only trials are a distinct verified status (EnrollingByInvitation)
// and must never be presented as openly recruiting/accepting new patients.
const INVITATION_ONLY_PATTERNS = [
  /\benrolling[\s-]*by[\s-]*invitation\b/i,
  /\b(?:only\s+)?by\s+invitation\b/i,
  /\binvitation[\s-]*only\b/i,
  /\bdavet(?:le|iye\s+ile|iyeyle|yoluyla|edilerek|edilen|üzerine)?\b/iu,
  /邀请制|仅限邀请|受邀|邀请/,
  /आमंत्रण|निमंत्रण|आमंत्रित/,
  /\bpor\s+invitaci[oó]n\b|\bs[oó]lo\s+por\s+invitaci[oó]n\b/i,
  /\bsur\s+invitation\b|\buniquement\s+sur\s+invitation\b/i,
  /\bper\s+einladung\b|\bnur\s+auf\s+einladung\b|\bauf\s+einladung\b/i,
  /\bpor\s+convite\b|\bsomente\s+por\s+convite\b|\bapenas\s+por\s+convite\b/i,
  /по\s+приглашению|только\s+по\s+приглашению/i,
  /بدعوة|بالتدعوة|دعوة\s+فقط/,
];

// Publicly recruiting / open patient acceptance cues -> verified Recruiting only.
const RECRUITING_PATTERNS = [
  /\b(?:recruit(?:ing|ment|s)?|enroll(?:ing|ment|s)?|accepting\s+(?:new\s+)?(?:patients|participants)|open\s+(?:for\s+)?(?:enrollment|recruitment)|seeking\s+participants)\b/i,
  /\bhasta\s+(?:alan|al[ıi]yor|al[ıi]m[ıi]|kabul\s+ed(?:en|iyor|er|ilir)|arayan)\b/i,
  /\bkay[ıi]t\s+(?:yapan|alan|kabul\s+eden)\b/i,
  /\bkat[ıi]l[ıi]mc[ıi]\s+(?:arayan|alan)\b/i,
  /招募|入组|正在招募|受试者招募|接受患者|接收患者/,
  /भर्ती|नामांकन|प्रतिभागी\s+(?:खोज|चाहिए)|रोगी\s+(?:भर्ती|स्वीकार)/,
  /\breclut(?:ando|amiento|ar)\b|\binscrip(?:riendo|ci[oó]n)\b|\bacept(?:ando|an|ar)\s+(?:nuevos\s+)?pacientes\b/i,
  /\brecrut(?:ant|ement|er)\b|\binscription\b|\bacceptant\s+des\s+patients\b/i,
  /\brekrutier\w*\b|\beinschlie[ßs]ung\b|\bteilnehmer\s+(?:gesucht|werden\s+gesucht)\b|\bnimmt\b[^.!?\n]{0,40}\bpatienten\b[^.!?\n]{0,20}\bauf\b|\bpatienten\b[^.!?\n]{0,60}\baufnehm\w*|\baufnahme\s+von\s+patienten\b/i,
  /\brecrut(?:ando|amento|ar)\b|\binscri[çc][ãa]o\b|\baceit(?:ando|am|ar)\s+(?:novos\s+)?pacientes\b/i,
  /набор\S*|набира\S*|принима\S*\s+пациент\S*|включение\s+пациент\S*/i,
  /(?:التجنيد|يجند|تجنيد|استقطاب|يقبل\s+المرضى|تقبل\s+المرضى|مفتوح\s+للتسجيل|قيد\s+التسجيل)/,
];

const ACTIVE_PATTERNS = [
  /\b(?:active|currently\s+(?:active|ongoing|open)|ongoing|currently\s+open)\b/i,
  /\baktif\b|\bdevam\s+eden\b|\bg[üu]ncel\b|\ba[çc][ıi]k\s+(?:ara[şs]t[ıi]rma|çal[ıi][şs]ma|deneme)/i,
  /进行中|活跃|正在|当前/,
  /सक्रिय|चालू|जारी|वर्तमान/,
  /\bactivos?\b|\ben\s+curso\b|\bactuales?\b|\babiertos?\b/i,
  /\bactifs?\b|\ben\s+cours\b|\bactuels?\b|\bouverts?\b/i,
  /\baktiv\w*\b|\blaufend\w*\b|\baktuell\w*\b|\boffen\w*\b/i,
  /\bativos?\b|\bem\s+andamento\b|\batuais?\b|\babertos?\b/i,
  /активн\S*|идущ\S*|текущ\S*|проводим\S*|открыт\S*/i,
  /(?:نشط|نشطة|جارية|الحالية|مفتوحة|قيد\s+التنفيذ)/,
];

function matches(patterns, text) {
  return patterns.some((re) => re.test(text));
}

/** Explicit trial query words (used to distinguish trial search from soft news cues). */
export function hasExplicitTrialWords(query) {
  return hasClinicalTrialCue(query);
}

/** Strong news/results query cues. */
export function hasStrongNewsCue(query) {
  return matches(STRONG_NEWS_PATTERNS, String(query ?? ''));
}

/** Status intent from explicit active/recruiting/invitation words. */
export function detectTrialStatusIntent(query) {
  const q = String(query ?? '');
  return {
    enrollingByInvitation: matches(INVITATION_ONLY_PATTERNS, q),
    recruiting: matches(RECRUITING_PATTERNS, q),
    active: matches(ACTIVE_PATTERNS, q),
  };
}

/**
 * Allowed verified trial statuses for explicit status queries.
 * - "enrolling by invitation"/invitation-only -> EnrollingByInvitation only
 * - "recruiting"/"accepting patients" (open patient acceptance) -> Recruiting only
 * - "active"/"ongoing" -> all active statuses (including ActiveNotRecruiting)
 */
export function allowedTrialStatuses(query) {
  const { enrollingByInvitation, recruiting, active } = detectTrialStatusIntent(query);
  if (enrollingByInvitation) return [...ENROLLING_BY_INVITATION_STATUSES];
  if (recruiting) return [...RECRUITING_TRIAL_STATUSES];
  if (active) return [...ACTIVE_TRIAL_STATUSES];
  return null;
}

/**
 * Resolve source/country/status constraints for a query.
 * @param {{intentInfo: object, query: string, explicitSourceType?: string}} params
 * @returns {{sourceTypes: string[]|null, countries: string[]|null, statuses: string[]|null, reason: string}}
 */
export function resolveSearchPolicy({ intentInfo, query, explicitSourceType = 'all' }) {
  const intents = new Set(intentInfo.intents || []);
  const exactNct = intentInfo.exact?.nct?.length || 0;
  const exactExons = intentInfo.exact?.exons?.length || 0;
  const countries = Array.isArray(intentInfo.countries) ? intentInfo.countries : [];
  const q = String(query ?? '');
  const strongNews = hasStrongNewsCue(q);
  const explicitTrialWords = hasExplicitTrialWords(q);
  const diagnosis = (sourceTypes, reason, { applyCountries = false, applyStatuses = false } = {}) => ({
    sourceTypes,
    countries: applyCountries && countries.length > 0 ? countries : null,
    statuses: applyStatuses ? allowedTrialStatuses(q) : null,
    reason,
  });

  const trialContext = intents.has('clinical_trial_search') || intents.has('country_clinical_research') || exactNct > 0;

  // API caller explicitly selected a source type: honour that contract, but still
  // apply verified country/status constraints when the query is clearly asking
  // about trials (country/status filters only affect clinical_trial documents).
  if (explicitSourceType && explicitSourceType !== 'all') {
    return {
      sourceTypes: null,
      countries: trialContext && countries.length > 0 ? countries : null,
      statuses: trialContext ? allowedTrialStatuses(q) : null,
      reason: 'explicit_source_type',
    };
  }

  // 1) Exact NCT always clinical trials only.
  if (exactNct > 0) return diagnosis(['clinical_trial'], 'exact_nct');

  // 2) Explicit exon deletion/duplication analysis (unless it is clearly a trial query).
  if (intents.has('exon_variant') && (isExonToolIntent(q) || exactExons > 0)) {
    if (intents.has('clinical_trial_search') && explicitTrialWords) {
      return diagnosis(['clinical_trial'], 'exon_trial_query', { applyCountries: true, applyStatuses: true });
    }
    return diagnosis(['tool'], 'exon_variant_tool');
  }

  // 3) Definition / medical term queries -> Duchenne Dictionary.
  if (intents.has('medical_term')) return diagnosis(['dictionary'], 'medical_term');

  // 4) Patient stories -> related articles only.
  if (intents.has('patient_story')) return diagnosis(['article'], 'patient_story');

  // 5) Research/news/results or treatment news -> articles + clinical trials.
  //    A bare "latest" on an explicit clinical-trial query does not switch to news.
  if (strongNews || (intents.has('research_news') && !explicitTrialWords && !intents.has('clinical_trial_search'))) {
    return diagnosis(['article', 'clinical_trial'], 'research_news');
  }

  // 6) Clear clinical trial / country clinical research queries -> clinical trials only.
  if (intents.has('country_clinical_research') || intents.has('clinical_trial_search')) {
    return diagnosis(['clinical_trial'], intents.has('country_clinical_research') ? 'country_clinical_research' : 'clinical_trial_search', {
      applyCountries: true,
      applyStatuses: true,
    });
  }

  // 7) Daily care -> guides/articles.
  if (intents.has('daily_care')) return diagnosis(['article'], 'daily_care');

  // 8) Drug/treatment searches -> related articles + clinical trials.
  if (intents.has('drug_treatment_search') || intents.has('exact_drug_treatment')) {
    return diagnosis(['article', 'clinical_trial'], 'drug_treatment');
  }

  return { sourceTypes: null, countries: null, statuses: null, reason: 'general' };
}

/** Verified countries for a clinical trial document (never inferred from titles). */
export function docVerifiedCountries(doc) {
  const arr = doc?.trial?.countries;
  return Array.isArray(arr) ? arr.filter((c) => typeof c === 'string') : [];
}

// Patient-story articles are narrowed to story-titled posts across locales (the
// Aziz and Mark Penzes pages etc.). Only applied when the pool is non-empty.
export const PATIENT_STORY_DOC_RE = /(?:(?<![\p{L}])(?:story|stories)(?![\p{L}])|hik[âa]ye|öykü|historia|histoire|geschichte|hist[óo]ria|истори|قصة|قصص|حكاية|故事|कहानी|कहानिय)/iu;
