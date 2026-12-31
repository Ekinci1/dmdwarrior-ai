/**
 * Phase 8 pure conversation helpers:
 *   - source-grounded brief replies from API results (no generative model)
 *   - temporary follow-up context resolution (client memory only)
 *
 * No DOM, storage, network or logging access here.
 */
import {
  ALLOWED_RESULT_TYPES,
  RESULT_LIMIT,
  isSafeResultUrl,
  mapResults,
  message,
  normalizeLocale,
} from './ui-core.js';

export const SNIPPET_MAX_CODE_POINTS = 240;
export const MAX_CONTEXT_QUERY_CODE_POINTS = 250;

const QUESTION_MARK_RE = /[?¿؟？]/gu;

/** Trim, collapse whitespace and remove trailing question punctuation. */
export function cleanQueryText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/gu, ' ').trim().replace(/[\s?¿؟？!.,;:،؛]+$/u, '').trim();
}

/**
 * Truncate a published source description without inventing or rewriting text.
 * Prefers a sentence boundary, then a word boundary; never splits a token when
 * a boundary is available. Returns exact source wording plus an ellipsis.
 */
export function truncateSourceSnippet(text, max = SNIPPET_MAX_CODE_POINTS) {
  if (typeof text !== 'string') return '';
  const normalized = text.replace(/\s+/gu, ' ').trim();
  if (!normalized) return '';
  const chars = Array.from(normalized);
  const limit = Number.isInteger(max) && max > 0 ? max : SNIPPET_MAX_CODE_POINTS;
  if (chars.length <= limit) return normalized;
  const window = chars.slice(0, Math.max(1, limit - 1));
  const candidate = window.join('');
  // Prefer the last sentence end that still leaves a meaningful excerpt.
  const sentenceMatches = [...candidate.matchAll(/[.!?。！？؟…](?=\s|$)/gu)];
  if (sentenceMatches.length > 0) {
    const last = sentenceMatches[sentenceMatches.length - 1];
    const end = last.index + last[0].length;
    if (end >= Math.min(60, Math.floor(limit * 0.4))) {
      return `${candidate.slice(0, end).trim()}…`;
    }
  }
  const lastSpace = candidate.lastIndexOf(' ');
  if (lastSpace > 0) return `${candidate.slice(0, lastSpace).trim()}…`;
  return `${candidate.trim()}…`;
}

/**
 * Build the deterministic assistant reply shown for a search response.
 * Only the best result's published description is quoted; source cards are the
 * sanitized API results (max 5). No synthesis across unrelated sources.
 */
export function buildAssistantReply(response, locale = 'en', messages = {}, options = {}) {
  const normalizedLocale = normalizeLocale(locale);
  const notices = Array.isArray(response?.notices)
    ? response.notices.filter((notice) => typeof notice === 'string')
    : [];
  const medicalAdvice = notices.includes('medical_advice');
  const modelFallback = response?.modelFallback === true;
  const rawResults = Array.isArray(response?.results) ? response.results : [];
  const models = mapResults(rawResults, normalizedLocale, messages).slice(0, RESULT_LIMIT);
  const hasResults = response?.status !== 'no_results' && models.length > 0;

  if (!hasResults) {
    return {
      kind: 'no_results',
      intro: message(messages, 'assistantNoResults'),
      snippet: '',
      snippetSourceId: null,
      models: [],
      followUps: [],
      notices,
      medicalAdvice,
      modelFallback,
    };
  }

  const primary = models[0];
  const excerpt = typeof primary.excerpt === 'string' && primary.excerpt.trim() ? primary.excerpt : '';
  // Contextual answer: only a verified answer passage from the best source is
  // quoted. Never present a generic article description as the answer; when no
  // safe direct passage exists, direct the user to the best matching source.
  const snippet = excerpt ? truncateSourceSnippet(excerpt) : '';
  const followUps = buildFollowUpSuggestions({
    response,
    results: rawResults,
    locale: normalizedLocale,
    messages,
    query: options?.query || '',
  });
  return {
    kind: 'ok',
    intro: message(messages, snippet ? 'answerLead' : 'answerNoPassage'),
    bestSourceLabel: message(messages, 'bestMatchingSource'),
    snippet,
    snippetSourceId: snippet ? primary.id : null,
    snippetFromExcerpt: Boolean(excerpt && snippet),
    models,
    followUps,
    notices,
    medicalAdvice,
    modelFallback,
  };
}

/**
 * Deterministic, localized follow-up suggestions (max 3) derived ONLY from
 * verified result metadata (ids/types/terms) plus non-personal topic cues.
 * Never uses personal/health details and never generates a medical answer.
 */
export function buildFollowUpSuggestions({ response = null, results = null, locale = 'en', messages = {}, query = '' } = {}) {
  const normalizedLocale = normalizeLocale(locale);
  const rawResults = Array.isArray(results) ? results : (Array.isArray(response?.results) ? response.results : []);
  const models = mapResults(rawResults, normalizedLocale, messages);
  if (models.length === 0) return [];
  // Personal/health queries never seed suggestions.
  if (typeof query === 'string' && query.trim() && isPersonalHealthQuery(query)) return [];
  const templates = messages && typeof messages.followUpTemplates === 'object' && messages.followUpTemplates ? messages.followUpTemplates : null;
  if (!templates) return [];
  const out = [];
  const push = (key, vars = {}) => {
    const text = message(templates, key, vars).trim();
    if (text && !out.includes(text) && out.length < 3) out.push(text);
  };

  const evidence = models.map((m) => `${m.id} ${m.termName} ${m.title} ${m.type}`).join(' ').toLowerCase();
  const exonSkipping = /exon[-_ ]?skipping|ekzon[-_ ]?atlama|外显子跳跃|एक्सॉन\s+स्किपिंग|пропуск\w*\s+экзон|تخطي\s+الإكسون/.test(evidence);
  const exonEvidence = /exon|ekzon|ex[oó]n|эксон|إكسون|اكسون|外显子|एक्सॉन/.test(evidence)
    || models.some((m) => /exon|ekzon|ex[oó]n|эксон|إكسون|اكسون|外显子|एक्सॉन/i.test(`${m.title} ${m.id}`));
  const careEvidence = /constipation|kabız|kabızlık|estreñimiento|constipation|verstopfung|constipa|запор|إمساك|便秘|कब्ज|daily\s+care|günlük\s+bakım/.test(evidence);
  const trialEvidence = models.some((m) => m.type === 'clinical_trial');

  let exonNumber = null;
  const combined = models.map((m) => `${m.title} ${m.id} ${m.termName}`).join(' ');
  const exonMatch = combined.match(/(?:exon|ekzon|ex[oó]n|эксон|إكسون|اكسون|外显子|एक्सॉन)[\s_-]*(\d{1,2})/i);
  if (exonMatch) exonNumber = exonMatch[1];
  if (!exonNumber && typeof query === 'string' && query.trim()) {
    const queryMatch = query.match(/(?:exon|ekzon|ex[oó]n|эксон|إكسون|اكسون|外显子|एक्सॉन)[\s_-]*(\d{1,2})/i);
    if (queryMatch) exonNumber = queryMatch[1];
  }
  if (!exonNumber && exonSkipping) exonNumber = '44';

  if (exonSkipping) {
    push('exonVariant', { exon: exonNumber || '44' });
    push('exonTherapies');
    push('exonTrials');
  } else if (exonEvidence) {
    push('exonVariant', { exon: exonNumber || '44' });
    push('exonTrials');
    if (trialEvidence) push('trialRecruiting');
  } else if (trialEvidence) {
    push('trialRecruiting');
  } else if (careEvidence) {
    push('dailyCare');
  }
  return out;
}

// ---------------------------------------------------------------------------
// Personal / health information guard
// ---------------------------------------------------------------------------

const PERSONAL_PATTERNS = [
  // English: personal pronouns, family/patient references, symptoms, genetic tests/results
  /(?<![\p{L}])(?:my|our|mine|ours|i|i'm|i’m|i've|i’ve|me|myself|we|son|daughter|child|kid|baby|boy|girl|patient|brother|sister|mother|father|wife|husband|carrier|prenatal)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:i\s+have|i\s+am|we\s+have|genetic\s+test|gene\s+test|dna\s+test|test\s+result|mutation\s+result|genetic\s+result|diagnos\w*|symptom\w*|constipat\w*|fever|pain|dose|dosage)(?![\p{L}])/iu,
  // Turkish: possessives/family, symptoms, personal genetic tests/results, possessive disease forms
  /(?<![\p{L}])(?:ben|benim|bana|bende|beni|biz|bizim|bizde)(?![\p{L}])|oğlum|oğlumda|oğluma|oğlumun|oğlun|kızım|kızımda|kızıma|kızımın|kızın|çocuğum|çocuğumda|çocuğuma|çocuğun|bebeğim|bebeğimde|bebeğin|hastam|hastamda|eşim|kardeşim|annem|babam|kabız|kabızlık|semptom|belirti|ağrı|ateş|ishal|öksürük|doktor|tanı|teşhis|genetik\s+test|gen\s+testi|dna\s+testi|test\s+sonucum|sonucum|taşıyıcı|taşıyıcıyım|delesyonum|mutasyonum|hastayım/iu,
  // Chinese: personal/family, symptoms, genetic testing/results
  /我的|我们|我|儿子|女儿|孩子|宝宝|患者|便秘|症状|诊断|医生|发烧|疼痛|基因检测|基因测试|遗传检测|携带者|检测结果|检查结果|突变结果/u,
  // Hindi: personal/family, symptoms, genetic testing/results
  /मेरा|मेरी|मेरे|मैं|मुझे|मुझमें|हमारा|हमारी|हमारे|हम|बेटा|बेटी|बच्चा|बच्चे|बच्ची|मरीज|लक्षण|कब्ज|दर्द|बुखार|डॉक्टर|जांच|परीक्षण|निदान|आनुवंशिक\s+परीक्षण|जेनेटिक\s+परीक्षण|जेनेटिक\s+टेस्ट|वाहक|रिपोर्ट|परिणाम/u,
  // Spanish: possessives, first-person health, family, symptoms, genetic tests
  /(?<![\p{L}])(?:mi|mis|mío|mía|yo|tengo|tenemos|padezco|soy|somos|hijo|hija|niño|niña|bebé|paciente|nuestro|nuestra|nuestros|nuestras|portador|portadora)(?![\p{L}])|síntoma|síntomas|estreñid\w*|estreñimiento|dolor|fiebre|médico|doctor|diagnóstico|prueba\s+genética|test\s+genético|estudio\s+genético/iu,
  // French: possessives, first-person, family, symptoms, genetic tests
  /(?<![\p{L}])(?:mon|ma|mes|mien|mienne|je|j'ai|j’ai|nous|notre|nos|fils|fille|enfant|bébé|patient|patiente|porteur|porteuse)(?![\p{L}])|symptôme|symptômes|constip\w*|douleur|fièvre|médecin|diagnostic|test\s+génétique|test\s+adn|analyse\s+génétique|je\s+suis/iu,
  // German: possessives, first-person, family, symptoms, genetic tests
  /(?<![\p{L}])(?:mein|meine|meinen|meinem|meiner|ich|habe|haben|wir|unser|unsere|unseren|sohn|tochter|kind|baby|patient|patientin|träger|trägerin)(?![\p{L}])|symptom|symptome|verstopft|verstopfung|schmerz|fieber|arzt|ärztin|diagnose|gentest|genetischer\s+test|genetische\s+untersuchung/iu,
  // Portuguese: possessives, first-person, family, symptoms, genetic tests
  /(?<![\p{L}])(?:meu|minha|meus|minhas|eu|tenho|temos|filho|filha|criança|bebê|paciente|nosso|nossa|nossos|nossas|portador|portadora)(?![\p{L}])|sintoma|sintomas|constipa\w*|prisão\s+de\s+ventre|dor|febre|médico|médica|diagnóstico|teste\s+genético|exame\s+genético/iu,
  // Russian: first-person/family, symptoms, genetic tests/results
  /(?<![\p{L}])(?:я|меня|мне|мной|мой|моя|моё|мое|мои|мы|наш|наша|наше|наши|сын|дочь|ребёнок|ребенок|малыш|пациент|пациентка|носитель)(?![\p{L}])|у\s+меня|симптом|запор|температура|врач|диагноз|генетический\s+тест|генетический\s+анализ|анализ\s+днк|результат\s+анализа/iu,
  // Russian standalone words that need strict token boundaries
  /(?<![\p{L}])боль(?![\p{L}])/iu,
  // Arabic: personal/family, symptoms, genetic tests/results
  /ابني|ابنتي|ولدي|بنتي|طفلي|أطفالي|أنا|انا|عندي|لدي|لي|مريض|مريضتي|حالتي|أعراض|اعراض|إمساك|امساك|ألم|الم|حمى|طبيب|تشخيص|فحص جيني|اختبار جيني|تحليل جيني|حامل|نتيجة|تقرير/u,
];

/**
 * Detect personal / health details that must never be forwarded to the next
 * query through follow-up context.
 */
export function isPersonalHealthQuery(query) {
  if (typeof query !== 'string' || !query.trim()) return false;
  return PERSONAL_PATTERNS.some((pattern) => pattern.test(query));
}

// ---------------------------------------------------------------------------
// Follow-up context resolution
// ---------------------------------------------------------------------------

const FOLLOW_UP_PATTERNS = {
  en: [
    /^(?:and\s+)?what\s+about(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^(?:and\s+)?how\s+about(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^what\s+of(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^same\s+for(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^what\s+else\s+(?:about\s+)?/iu,
    /^(?:and|also|plus|then|so)(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
  ],
  tr: [
    /^peki\s+ya(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^peki(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^ya(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^ve(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^ayrıca(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^bir\s+de(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^sonra(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^öyleyse(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^peki\s+ya$/iu,
  ],
  zh: [
    /^(?:那么|那|还有|另外|以及|并且|而且|可是|但是|关于|至于|再说)/u,
  ],
  hi: [
    /^(?:तो|और|फिर|इसके\s+बारे\s+में|उसके\s+बारे\s+में|के\s+बारे\s+में|इसी\s+तरह|और\s+क्या)(?=$|[\s,.:;!?।])[\s,.:;!?।\-–—]*/u,
  ],
  es: [
    /^(?:y\s+)?(?:qué|que)\s+pasa\s+con(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^(?:y\s+)?(?:qué|que)\s+hay\s+de(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^y\s+sobre(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^(?:y|e|también|además|sobre|acerca\s+de)(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
  ],
  fr: [
    /^et\s+qu['’]en\s+est-il\s+de(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^qu['’]en\s+est-il\s+de(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^(?:et\s+)?quoi\s+de(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^à\s+propos\s+de(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^(?:et|aussi|puis)(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
  ],
  de: [
    /^(?:und\s+)?was\s+ist\s+mit(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^(?:und\s+)?was\s+wäre\s+mit(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^(?:und\s+)?wie\s+wäre\s+es\s+mit(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^(?:und|auch|außerdem|desweiteren|dann)(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
  ],
  pt: [
    /^e\s+quanto\s+ao?(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^quanto\s+ao?(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^e\s+sobre(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^que\s+tal(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^(?:e|também|além\s+disso|sobre)(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
  ],
  ru: [
    /^а\s+что\s+нас[чщ][её]т(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^а\s+как\s+нас[чщ][её]т(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^что\s+нас[чщ][её]т(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^а\s+что\s+с(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^что\s+с(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
    /^(?:а|и|также|ещё|еще)(?=$|[\s,.:;!?])[\s,.:;!?\-–—]*/iu,
  ],
  ar: [
    /^(?:و\s*)?ماذا\s+عن(?=$|[\s,.:;!?،؛؟])[\s,.:;!?،؛؟\-–—]*/u,
    /^(?:و\s*)?ماذا\s+بشأن(?=$|[\s,.:;!?،؛؟])[\s,.:;!?،؛؟\-–—]*/u,
    /^(?:و\s*)?بخصوص(?=$|[\s,.:;!?،؛؟])[\s,.:;!?،؛؟\-–—]*/u,
    /^(?:و|أيضا|أيضًا|ثم)(?=$|[\s,.:;!?،؛؟])[\s,.:;!?،؛؟\-–—]*/u,
  ],
};

const AMBIGUOUS_REPLY = new Set([
  'it', 'that', 'this', 'them', 'those', 'these', 'one', 'same', 'that one', 'this one',
  'bu', 'şu', 'o', 'bunu', 'şunu', 'onu', 'bunlar', 'onlar', 'aynı',
  '这个', '那个', '它', '这些', '那些', '同样', '这个呢', '那个呢',
  'यह', 'वह', 'इसे', 'उसे', 'उसी', 'ये', 'वे',
  'eso', 'esto', 'aquello', 'ese', 'esa', 'lo mismo', 'eso mismo',
  'ça', 'cela', 'ceci', 'celui-là', 'celle-là', 'pareil', 'la même chose',
  'das', 'dies', 'jenes', 'es', 'dasselbe', 'das gleiche',
  'isso', 'isto', 'aquilo', 'esse', 'essa', 'o mesmo', 'a mesma coisa',
  'это', 'то', 'он', 'она', 'оно', 'они', 'тот же', 'то же самое', 'это самое',
  'هذا', 'هذه', 'ذلك', 'تلك', 'هو', 'هي', 'نفسه', 'نفسها', 'نفس الشيء',
]);

const STOP_ONLY_WORDS = new Set([
  'about', 'for', 'of', 'on', 'in', 'to', 'the', 'a', 'an',
  'hakkında', 'için', 'ile', 've', 'ya', 'peki', 'ne', 'dair',
  '关于', '关于它', '的', '呢', '还有',
  'के', 'बारे', 'में', 'के बारे में',
  'sobre', 'de', 'para', 'acerca', 'con',
  'à', 'propos', 'de', 'sur', 'pour', 'et',
  'über', 'von', 'mit', 'und', 'zu',
  'sobre', 'de', 'para', 'com', 'e',
  'о', 'про', 'насчёт', 'насчет', 'с', 'и', 'а',
  'عن', 'بشأن', 'بخصوص', 'و', 'في', 'من',
]);

const LEADING_PUNCT_RE = /^[\s¿¡،؛؟!.,:;…\-–—]+/u;
const TRAILING_PUNCT_RE = /[\s?¿؟？!.,;:،؛。！？…]+$/u;

const TOPIC_PREFIX_PATTERNS = [
  /^(?:what|which|who|where|when|why|how)\s+(?:is|are|was|were|does|do|did|can|could|should|would)\s+/iu,
  /^(?:what|which|who|where|when|why|how)\s+/iu,
  /^(?:tell\s+me\s+about|explain|define|describe)\s+/iu,
  /^(?:nedir|ne\s+demek|ne\s+anlama\s+gelir)\s+/iu,
  /^(?:什么是|请问|介绍一下|解释一下|说明一下)/u,
  /^(?:क्या\s+है|क्या\s+हैं|क्या\s+मतलब\s+है)\s*/u,
  /^(?:qué\s+es|que\s+es|qué\s+son|que\s+son|cómo\s+funciona|como\s+funciona|qué\s+significa|que\s+significa)\s+/iu,
  /^(?:qu['’]est-ce\s+que|qu['’]est\s+ce\s+que|que\s+veut\s+dire|c['’]est\s+quoi|comment\s+fonctionne)\s+/iu,
  /^(?:was\s+ist|was\s+sind|was\s+bedeutet|wie\s+funktioniert)\s+/iu,
  /^(?:o\s+que\s+é|o\s+que\s+e|o\s+que\s+são|o\s+que\s+sao|como\s+funciona|qual\s+é|qual\s+e)\s+/iu,
  /^(?:что\s+такое|что\s+значит|как\s+работает|расскажи\s+о|объясни)\s+/iu,
  /^(?:ما\s+هو|ما\s+هي|ما\s+معنى|كيف\s+يعمل|اشرح)\s+/u,
];

const TOPIC_SUFFIX_PATTERNS = [
  /\s+(?:nedir|ne\s+demek|ne\s+anlama\s+gelir|nasıl\s+çalışır|nasıl\s+işler)$/iu,
  /(?:是什么|是什么意思|怎么样|如何运作|怎么运作|呢)$/u,
  /\s+(?:क्या\s+है|क्या\s+हैं|क्या\s+मतलब\s+है)$/u,
  /\s+(?:qué\s+es|que\s+es|qué\s+son|que\s+son|cómo\s+funciona|como\s+funciona)$/iu,
  /\s+(?:qu['’]est-ce\s+que|qu['’]est\s+ce\s+que|que\s+veut\s+dire)$/iu,
  /\s+(?:was\s+ist|was\s+sind|was\s+bedeutet)$/iu,
  /\s+(?:o\s+que\s+é|o\s+que\s+e|o\s+que\s+são|o\s+que\s+sao)$/iu,
  /\s+(?:что\s+такое|что\s+значит)$/iu,
  /\s+(?:ما\s+هو|ما\s+هي|ما\s+معنى)$/u,
];

function normalizeFollowUpInput(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/gu, ' ').trim().replace(LEADING_PUNCT_RE, '');
}

function stripTrailingPunctuation(value) {
  return String(value ?? '').replace(/\s+/gu, ' ').trim().replace(TRAILING_PUNCT_RE, '').trim();
}

/**
 * Extract topic keywords from a previous non-personal query. Personal/health
 * information is rejected before this helper is called.
 */
export function extractTopicTerms(query, locale = 'en') {
  if (typeof query !== 'string') return '';
  const normalizedLocale = normalizeLocale(locale);
  let text = stripTrailingPunctuation(query);
  if (!text) return '';
  for (const pattern of TOPIC_PREFIX_PATTERNS) {
    const next = text.replace(pattern, '').trim();
    if (next !== text) {
      text = next;
      break;
    }
  }
  for (const pattern of TOPIC_SUFFIX_PATTERNS) {
    const next = text.replace(pattern, '').trim();
    if (next !== text) {
      text = next;
      break;
    }
  }
  text = stripTrailingPunctuation(text);
  if (!text) return '';
  const chars = Array.from(text);
  if (chars.length <= 120) return text;
  const shortened = chars.slice(0, 120).join('');
  const lastSpace = shortened.lastIndexOf(' ');
  const result = lastSpace > 20 ? shortened.slice(0, lastSpace) : shortened;
  void normalizedLocale;
  return result.trim();
}

function safeEndWithExactContent(topicTerms, content, max = MAX_CONTEXT_QUERY_CODE_POINTS) {
  const cleanTopic = stripTrailingPunctuation(topicTerms || '');
  const cleanContent = stripTrailingPunctuation(content || '');
  if (!cleanTopic) return cleanContent;
  if (!cleanContent) return '';
  const combined = `${cleanTopic} ${cleanContent}`;
  if (Array.from(combined).length <= max) return combined;
  const contentChars = Array.from(cleanContent);
  const allowance = max - contentChars.length - 1;
  if (allowance <= 0) return cleanContent;
  const topicChars = Array.from(cleanTopic).slice(0, allowance);
  let prefix = topicChars.join('').trim();
  const lastSpace = prefix.lastIndexOf(' ');
  if (lastSpace > 0) prefix = prefix.slice(0, lastSpace).trim();
  if (!prefix) return cleanContent;
  return `${prefix} ${cleanContent}`;
}

function getLastTopic(lastTopicOrHistory) {
  if (Array.isArray(lastTopicOrHistory)) {
    if (lastTopicOrHistory.length === 0) return null;
    const last = lastTopicOrHistory[lastTopicOrHistory.length - 1];
    if (!last || typeof last !== 'object') return null;
    return last.lastTopic && typeof last.lastTopic === 'object' ? last.lastTopic : last;
  }
  if (lastTopicOrHistory && typeof lastTopicOrHistory === 'object') return lastTopicOrHistory;
  return null;
}

/**
 * Detect and optionally strip a localized follow-up opener.
 * @returns {{isFollowUp:boolean, content:string}}
 */
export function parseFollowUpQuery(query, locale = 'en') {
  const normalizedLocale = normalizeLocale(locale);
  const cleaned = normalizeFollowUpInput(query);
  if (!cleaned) return { isFollowUp: false, content: '' };
  const patterns = FOLLOW_UP_PATTERNS[normalizedLocale] || FOLLOW_UP_PATTERNS.en;
  for (const pattern of patterns) {
    const match = cleaned.match(pattern);
    if (!match) continue;
    let content = cleaned.slice(match[0].length).trim();
    if (normalizedLocale === 'zh') {
      content = content.replace(/呢[\s?？!！。]*$/u, '').trim();
    }
    content = stripTrailingPunctuation(content);
    return { isFollowUp: true, content };
  }
  // Chinese suffix particle "…呢?" is a common follow-up form; only treat it as
  // a follow-up when there is no question word that introduces a new topic.
  if (normalizedLocale === 'zh' && /呢[\s?？!！。]*$/u.test(cleaned)) {
    const stem = cleaned.replace(/呢[\s?？!！。]*$/u, '').trim();
    if (stem && !/什么|如何|为什么|为何|哪|谁|几|多少|是否|能否|可以|怎么/u.test(stem) && Array.from(stem).length <= 30) {
      return { isFollowUp: true, content: stripTrailingPunctuation(stem) };
    }
  }
  return { isFollowUp: false, content: stripTrailingPunctuation(cleaned) };
}

function isAmbiguousFollowUpContent(content) {
  const normalized = stripTrailingPunctuation(String(content || '')).toLowerCase().replace(QUESTION_MARK_RE, '').trim();
  if (!normalized) return true;
  if (AMBIGUOUS_REPLY.has(normalized)) return true;
  if (STOP_ONLY_WORDS.has(normalized)) return true;
  const words = normalized.split(/\s+/u);
  if (words.length > 0 && words.every((word) => STOP_ONLY_WORDS.has(word) || AMBIGUOUS_REPLY.has(word))) return true;
  return false;
}

/**
 * Resolve the effective query for a new user message.
 *
 * @param {object|Array|null} lastTopicOrHistory lastTopic object or history array
 * @param {string} currentQuery raw user message
 * @param {string} locale internal locale
 * @returns {{action:'search'|'clarify', query:string, usedContext:boolean, contentType:string}}
 */
export function resolveFollowUp(lastTopicOrHistory, currentQuery, locale = 'en') {
  const normalizedLocale = normalizeLocale(locale);
  const raw = typeof currentQuery === 'string' ? currentQuery.replace(/\s+/gu, ' ').trim() : '';
  const parsed = parseFollowUpQuery(raw, normalizedLocale);
  if (!parsed.isFollowUp) {
    return { action: 'search', query: raw, usedContext: false, contentType: 'direct' };
  }
  const content = parsed.content;
  if (isAmbiguousFollowUpContent(content)) {
    return { action: 'clarify', query: '', usedContext: false, contentType: 'ambiguous' };
  }
  const hasExactNct = /NCT\d{8}/iu.test(content);
  if (hasExactNct) {
    return { action: 'search', query: content, usedContext: false, contentType: 'exact_identifier' };
  }
  const lastTopic = getLastTopic(lastTopicOrHistory);
  const topicTerms = typeof lastTopic?.topicTerms === 'string' ? lastTopic.topicTerms.trim() : '';
  if (!topicTerms) {
    // A previous personal/health message (topicTerms === null) must not leak
    // into the follow-up. If there is no previous turn at all, ask for clarity.
    if (lastTopic) {
      return { action: 'search', query: content, usedContext: false, contentType: 'standalone' };
    }
    return { action: 'clarify', query: '', usedContext: false, contentType: 'no_context' };
  }
  const query = safeEndWithExactContent(topicTerms, content);
  return { action: 'search', query, usedContext: true, contentType: 'followup' };
}

/**
 * Build the in-memory lastTopic object after a completed search.
 * Never returns personal/health text as reusable context.
 */
export function buildLastTopic({
  originalQuery,
  effectiveQuery,
  response,
  locale = 'en',
  messages = {},
  usedContext = false,
} = {}) {
  const normalizedLocale = normalizeLocale(locale);
  const original = typeof originalQuery === 'string' ? originalQuery.trim() : '';
  const effective = typeof effectiveQuery === 'string' ? effectiveQuery.trim() : '';
  const personal = isPersonalHealthQuery(original) || isPersonalHealthQuery(effective);
  const models = mapResults(Array.isArray(response?.results) ? response.results : [], normalizedLocale, messages);
  const resultIds = models.map((model) => model.id);
  const type = models[0]?.type || null;
  let topicTerms = null;
  if (!personal) {
    const termName = typeof models[0]?.termName === 'string' ? models[0].termName.trim() : '';
    if (termName) topicTerms = termName;
    else topicTerms = extractTopicTerms(usedContext ? effective : original, normalizedLocale) || null;
  }
  return {
    query: original,
    locale: normalizedLocale,
    resultIds,
    type,
    topicTerms,
    personal,
  };
}

/** True when at least one mapped result has one of the allowed source types. */
export function hasAllowedSourceTypes(models) {
  if (!Array.isArray(models) || models.length === 0) return false;
  return models.every((model) => model && ALLOWED_RESULT_TYPES.includes(model.type) && isSafeResultUrl(model.url));
}
