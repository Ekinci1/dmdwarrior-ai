/**
 * Query focus extraction and language-tolerant token matching (Phase 9 answer quality).
 *
 * Pure, deterministic, dependency-free. Separates topic-bearing query tokens
 * from generic Duchenne/background vocabulary so common words (DMD, Duchenne,
 * patients, children, "can", etc.) cannot dominate relevance. Supports light
 * inflection/typo-tolerant comparison without altering exact identifier
 * guardrails or the indexed tokenizer.
 */
import { foldToken, foldText, tokenize } from './text.js';
import { stopwordsForLocale } from './stopwords.js';

const BACKGROUND_WORDS = {
  en: 'dmd duchenne muscular dystrophy dystrophies disease disorder condition patient patients child children kid kids boy boys people person family families can could possible safe safer risk riskier option options recommended recommend help helps way ways good best available use using should does do what how why when which the a an for with about in to of on at from by or and managed manage happens happen guidance advice information shows show works work take taking give giving eating eat need needs get gets make makes affect affects means mean called known used treatment treatments therapy therapies medication medications medicine medicines care gene genes fda ind expedited pilot program programs',
  tr: 'dmd duchenne kas hastalik hastaligi hasta hastalar hastalari hastalarin hastalarda cocuk cocuklar cocugu cocuklarda olabilir olur mumkun mi mu musun musunuz nasil nedir ne neden niye nelere neler hangi hangileri icin bir ve ile da de ki kadar gibi daha en cok her secenek secenekler guvenli riskli onerilir onerilen onerilenler iyi yardim yardimci etkiler olmali yonetilir yonetimi yonetim alirken alinmali alinir dikkat edilmeli edilir edilmesi gerekir gerekli yapilmali yapilir yapilmasi kullanilmali kullanilir kullanmali kullanmaliyim anlama anlami anlamina gelir geliyor demek denir hakkinda ilgili konusunda durumunda durumda gore sonra once bilgi bilgiler oneri oneriler',
  es: 'dmd duchenne muscular distrofia enfermedad trastorno paciente pacientes nino ninos nina ninas hijo hijos puede pueden es son que como para con un una el la los las de del en se al por sobre entre seguro segura riesgo riesgoso opcion opciones recomendado recomendada recomendaciones recomendacion recomienda recomiendan recomendar ayuda sirve ocurre afecta significa existe existen hay guia informacion disponible precauciones precaucion maneja manejar manejo bueno mejor',
  fr: 'dmd duchenne musculaire dystrophie maladie trouble patient patients enfant enfants garcon garcons fils peut peuvent est sont que quoi comment pourquoi pour avec un une le la les des de du en sur entre sûr sure risque risqué option options recommandé recommandée recommandations recommandation aide bon meilleur arrive affecte signifie existe guident guider attention precautions precaution traitement quelles quelle quels quel dois doit utiliser t mises jour atteint atteints atteinte gerer soigner contre',
  de: 'dmd duchenne muskel dystrophie muskeldystrophie krankheit erkrankung patient patienten kind kinder kindern junge jungen sohn kann konnen ist sind was wie fur mit ein eine einen einem einer der die das den dem des bei von zu aus auf im am sicher risiko riskant riskanter option optionen empfohlen empfehlungen empfehlung hilfe hilft gut beste gibt gelten passiert beeinflusst bedeutet behandelt behandeln vorsichtsmassnahmen vorsichtsmassnahme',
  pt: 'dmd duchenne muscular distrofia doenca transtorno paciente pacientes crianca criancas menino meninos filho filhos pode podem e sao que como para com um uma o a os as de do da em no na ao seguro segura risco arriscado opcao opcoes recomendado recomendada recomendacoes recomendacao ajuda ocorre afeta significa existem existe orientacoes orientacao disponivel precaucoes precaucao manejada maneja manejar bom melhor',
  ru: 'dmd дмд дюшенна дюшенн мышечной мышечная мышечную дистрофии дистрофия дистрофией заболевание болезнь болезни болезнью пациент пациенты пациентов пациентам пациентом ребенок ребенка дети детей детям мальчик мальчику мальчики может могут можно что как для при с у в на о и по от до из какие какое какая какой такое такой такая такие ли меры предосторожности предосторожность нужны нужно следует безопасно безопасный риск рискованно вариант варианты рекомендуется рекомендуются рекомендуется рекомендуют рекомендации рекомендация помощь помогает хороший лучший происходит влияет означает служит доступно советы совет справляться делать принимать моему сыну дочери опаснее',
  ar: 'dmd دوشين ضمور العضلي العضلات مرض المرضى مرضي المرضي الاطفال اطفال الطفل طفل طفلي يمكن هل ما ماذا كيف في من علي على مع عن الى إلى و أو او هو هي الذي التي آمن خطر خطورة خيار خيارات موصى يساعد مساعدة أفضل إرشادات ارشادات نصائح متاح متاحة يحدث يؤثر يعني لمرضى للمرضى احتياطات الاحتياطات اللازم اللازمة مصاب المصاب المصابين توجد ب ل ك التعامل تعامل ابني يعاني أكثر',
  hi: 'dmd ड्यूशेन ड्यूचेन मस्कुलर डिस्ट्रॉफी रोग रोगों रोगियों मरीजों मरीज बच्चे बच्चों बच्चा बेटा बेटे बेटी लड़के लड़का सकते सकता सकती है हैं था थी थे का की के को में से पर क्या कैसे क्यों कौन कौनसी कौनसा सुरक्षित जोखिम विकल्प सुझाव मदद अच्छा सबसे वाले वाला वाली जा किया करें करता करती करते होता होती होते प्रबंधन सलाह नहीं सी मेरे जुड़ी लेनी चाहिए मतलब अर्थ मेरा पीड़ित जीन थेरेपी fda ind एक्सपेडाइटेड पायलट प्रोग्राम भरा अधिक',
  zh: 'dmd 患者 病人 儿童 孩子 小孩 男孩 可以 能 是否 什么 怎么 如何 的 了 在 有 吗 哪些 哪种 是什么 为 对于 与 和 及 或 以及 安全 风险 选择 推荐 帮助 办法 最好 有效 患 儿 中的 时 需要 注意 建议 处理 最新 新闻 进展 发生 影响 意味 意味着 方法 怎么办 分享 通过 做 我的 儿子 女儿 意思 基因 治疗 疗法',
};

const BACKGROUND_BY_LOCALE = Object.fromEntries(
  Object.entries(BACKGROUND_WORDS).map(([locale, words]) => [
    locale,
    [...new Set(words.split(/\s+/).filter(Boolean).map((w) => foldToken(w)))],
  ]),
);

const TR_SUFFIXES = [
  'larinda', 'lerinde', 'larindan', 'lerinden', 'larin', 'lerin', 'lari', 'leri', 'larla', 'lerle',
  'abilir', 'ebilir', 'iyor', 'uyor', 'uyor', 'mek', 'mak', 'meli', 'mali', 'mis', 'mus', 'miz', 'muz',
  'erek', 'arak', 'ince', 'inca', 'dik', 'dik', 'tik', 'tir', 'dir', 'dur', 'dur', 'siz', 'suz',
  'lar', 'ler', 'dan', 'den', 'tan', 'ten', 'da', 'de', 'ta', 'te', 'ya', 'ye', 'yi', 'yu',
  'im', 'um', 'in', 'un', 'si', 'su', 'la', 'le', 'ca', 'ce', 'ki', 'me', 'ma',
  'i', 'u',
];

const LATIN_SUFFIXES = [
  'ations', 'ation', 'ments', 'ment', 'nesses', 'ness', 'ities', 'ity', 'ingly', 'edly',
  'ing', 'ed', 'ies', 'es', 's', 'ion', 'ions', 'ical', 'ic', 'ous', 'ive',
];

function stripOneSuffix(token, suffixes, { minRoot = 3, minToken = 4 } = {}) {
  if (token.length < minToken) return token;
  for (const suffix of suffixes) {
    if (suffix.length === 1 && token.length < 6) continue;
    const rootLen = token.length - suffix.length;
    // Keep noun lemmas ending in -un/-in (e.g. Turkish "sorun") from being
    // reduced to an ambiguous 3-letter root; genitive/possessive forms still
    // reach the same stem through their own suffix (sorunu -> sorun).
    if ((suffix === 'un' || suffix === 'in') && rootLen === 3) continue;
    const needsLongRoot = suffix === 'da' || suffix === 'de' || suffix === 'ta' || suffix === 'te';
    if (rootLen >= minRoot && (!needsLongRoot || rootLen >= 4) && token.endsWith(suffix)) {
      return token.slice(0, -suffix.length);
    }
  }
  return token;
}

const FR_ELISION_RE = /^(?:qu|l|d|s|n|c|j|m|t)['’]/u;
const RU_SUFFIXES = [
  'иями', 'ями', 'ами', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'ых', 'их',
  'ая', 'яя', 'ое', 'ее', 'ые', 'ие', 'ую', 'юю', 'ию', 'ия', 'ью', 'ья', 'ье', 'ии',
  'ов', 'ев', 'ей', 'ом', 'ем', 'ой', 'ый', 'ий', 'а', 'я', 'о', 'е', 'ы', 'и', 'у', 'ю', 'ь', 'й',
];
const AR_PREFIXES = ['وال', 'بال', 'فال', 'كال', 'لل', 'ال', 'و', 'ب', 'ل', 'ك'];
const AR_SUFFIXES = ['ات', 'ون', 'ين', 'ها', 'هم', 'هن', 'نا', 'كم', 'ه', 'ة'];

const LIGHT_STEM_CACHE = new Map();
const LIGHT_STEM_CACHE_MAX = 6000;
/** Light deterministic stem used only for evidence/passage matching, never guardrails. */
export function lightStem(token, locale = 'en') {
  const raw = String(token ?? '');
  let cache = LIGHT_STEM_CACHE.get(locale);
  if (!cache) { cache = new Map(); LIGHT_STEM_CACHE.set(locale, cache); }
  const hit = cache.get(raw);
  if (hit !== undefined) return hit;
  const stem = computeLightStem(raw, locale);
  if (cache.size >= LIGHT_STEM_CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(raw, stem);
  return stem;
}

function computeLightStem(token, locale = 'en') {
  let t = foldToken(String(token ?? ''));
  if (!t) return t;
  if (locale === 'tr') {
    for (let i = 0; i < 3; i++) {
      const next = stripOneSuffix(t, TR_SUFFIXES, { minRoot: 3, minToken: 4 });
      if (next === t) break;
      t = next;
      if (t.length <= 4) break;
    }
    // Turkish consonant alternation (güçlüğü -> guclug -> gucluk) must not
    // separate a word from its k-final lemma (güçlük / güçlükleri).
    t = t.replace(/['’]+$/u, '').replace(/g$/u, 'k');
    return t;
  }
  if (locale === 'ru') {
    for (let i = 0; i < 3; i++) {
      let changed = false;
      for (const suffix of RU_SUFFIXES) {
        if (t.length - suffix.length >= 4 && t.endsWith(suffix)) {
          t = t.slice(0, -suffix.length);
          changed = true;
          break;
        }
      }
      if (!changed || t.length <= 5) break;
    }
    return t;
  }
  if (locale === 'ar') {
    t = t.replace(/[\u064B-\u0652\u0670\u0640]/gu, '')
      .replace(/[أإآ]/gu, 'ا')
      .replace(/ى/gu, 'ي')
      .replace(/ة/gu, 'ه');
    let changed = true;
    for (let i = 0; i < 2 && changed; i++) {
      changed = false;
      for (const prefix of AR_PREFIXES) {
        if (t.length - prefix.length >= 3 && t.startsWith(prefix)) {
          t = t.slice(prefix.length);
          changed = true;
          break;
        }
      }
    }
    for (const suffix of AR_SUFFIXES) {
      if (t.length - suffix.length >= 3 && t.endsWith(suffix)) {
        t = t.slice(0, -suffix.length);
        break;
      }
    }
    return t;
  }
  if (locale === 'zh' || locale === 'hi') return t;
  if (locale === 'fr') t = t.replace(FR_ELISION_RE, '');
  // English/Latin "disabilities" -> "disability", "difficulties" -> "difficulty".
  // Replacing -ies with -y keeps singular/plural pairs together before the
  // generic suffix pass.
  if (t.endsWith('ies') && t.length > 4) t = `${t.slice(0, -3)}y`;
  for (let i = 0; i < 2; i++) {
    const next = stripOneSuffix(t, LATIN_SUFFIXES, { minRoot: 4, minToken: 5 });
    if (next === t) break;
    t = next;
    if (t.length <= 5) break;
  }
  return t;
}

function commonPrefixLength(a, b) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  return i;
}

const TR_VERB_SUFFIX_RE = /^(?:abilir|ebilir|abil|ebil|iyor|uyor|üyor|ıyor|mek|mak|meli|mali|mis|mus|miz|muz|erek|arak|ince|inca|dik|tik|ecek|acak|di|du|ti|tu|er|ar|r|me|ma|yor)/;

function isTrVerbSuffix(suffix) {
  return TR_VERB_SUFFIX_RE.test(suffix);
}

/** Evidence-only related-token check (exact, light stem, bounded prefix, CJK containment). */
export function tokensRelated(a, b, locale = 'en') {
  const ta = foldToken(String(a ?? ''));
  const tb = foldToken(String(b ?? ''));
  if (!ta || !tb) return false;
  if (ta === tb) return true;
  if (locale === 'zh') return ta.length >= 2 && tb.length >= 2 && (ta.includes(tb) || tb.includes(ta));
  if (locale === 'tr') {
    const sa = lightStem(ta, locale);
    const sb = lightStem(tb, locale);
    if (sa === sb) {
      if (sa.length >= 4) return true;
      // Short roots (e.g. yuz) are ambiguous (yüzmek vs yüzde/yüzlerce):
      // only relate when both words carry compatible verb suffixes.
      const sufA = ta.startsWith(sa) ? ta.slice(sa.length) : '';
      const sufB = tb.startsWith(sb) ? tb.slice(sb.length) : '';
      return isTrVerbSuffix(sufA) && isTrVerbSuffix(sufB);
    }
    const minLen = Math.min(sa.length, sb.length);
    const maxLen = Math.max(sa.length, sb.length);
    if (minLen >= 4 && minLen >= maxLen * 0.5 && (sa.startsWith(sb) || sb.startsWith(sa))) return true;
    if (minLen < 4) {
      const shortStem = sa.length <= sb.length ? sa : sb;
      const longStem = sa.length <= sb.length ? sb : sa;
      if (longStem.startsWith(shortStem)) {
        const shortTok = sa.length <= sb.length ? ta : tb;
        const longTok = sa.length <= sb.length ? tb : ta;
        const sufShort = shortTok.startsWith(shortStem) ? shortTok.slice(shortStem.length) : '';
        const sufLong = longTok.startsWith(shortStem) ? longTok.slice(shortStem.length) : '';
        return isTrVerbSuffix(sufShort) && isTrVerbSuffix(sufLong);
      }
    }
    return false;
  }
  if (locale === 'ar' || locale === 'hi') {
    const sa = lightStem(ta, locale);
    const sb = lightStem(tb, locale);
    if (sa === sb) return true;
    const minLen = Math.min(sa.length, sb.length);
    // Arabic clitics/plurals are already normalised by lightStem; allowing a
    // 3-letter stem to prefix-match any longer word creates false positives
    // (e.g. "أمس" yesterday vs "إمساك" constipation).
    if (locale === 'ar') return minLen >= 4 && (sa.startsWith(sb) || sb.startsWith(sa));
    return minLen >= 3 && (sa.startsWith(sb) || sb.startsWith(sa));
  }
  const sa = lightStem(ta, locale);
  const sb = lightStem(tb, locale);
  if (sa === sb) return true;
  const minLen = Math.min(sa.length, sb.length);
  const maxLen = Math.max(sa.length, sb.length);
  if (minLen >= 5 && minLen >= maxLen * 0.5 && (sa.startsWith(sb) || sb.startsWith(sa))) return true;
  const prefix = commonPrefixLength(sa, sb);
  return prefix >= 4 && minLen >= 5 && minLen >= maxLen * 0.5 && prefix >= Math.max(4, minLen - 2);
}

const DOMAIN_STRIP_COMMON = [/(?<![\p{L}])dmd(?:['’]\p{L}+)?(?![\p{L}])/giu];
const DOMAIN_STRIP_BY_LOCALE = {
  en: [/\bduchenne(?:\s+muscular\s+dystrophy)?\b/giu, /\bmuscular\s+dystrophy\b/giu],
  tr: [/\bduchenne(?:\s+kas\s+distrof\p{L}*)?\b/giu, /\bkas\s+distrof\p{L}*/giu],
  zh: [/杜氏肌营养不良症?|杜兴氏?肌营养不良症?|肌营养不良症?/gu],
  hi: [/ड्यूशेन(?:\s+मस्कुलर\s+डिस्ट्रॉफी)?|मस्कुलर\s+डिस्ट्रॉफी|डीएमडी/gu],
  es: [/\bdistrofia\s+muscular(?:\s+de\s+duchenne)?\b/giu, /\bduchenne\b/giu],
  fr: [/\bdystrophie\s+musculaire(?:\s+de\s+duchenne)?\b/giu, /\bduchenne\b/giu],
  de: [/\bduchenne[-\s]*(?:muskel)?dystrophie\b/giu, /\bmuskel(?:-|\s*)dystrophie\b/giu, /\bduchenne\b/giu],
  pt: [/\bdistrofia\s+muscular(?:\s+de\s+duchenne)?\b/giu, /\bduchenne\b/giu],
  ru: [/мышечн\p{L}*\s+дистрофи\p{L}*\s+дюшенн\p{L}*/giu, /дистрофи\p{L}*\s+дюшенн\p{L}*/giu, /болезн\p{L}*\s+дюшенн\p{L}*/giu, /дюшенн\p{L}*/giu],
  ar: [/ضمور\s+العضلات\s+الدوشين\p{L}*/gu, /ضمور\s+دوشين(?:\s+العضلي)?/gu, /دوشين(?:\s+العضلي)?/gu],
};

/** Remove DMD/domain phrases before focus evidence matching (exported for passages). */
export function stripDomainPhrases(query, locale) {
  let out = String(query ?? '');
  for (const re of [...DOMAIN_STRIP_COMMON, ...(DOMAIN_STRIP_BY_LOCALE[locale] || [])]) out = out.replace(re, ' ');
  return out;
}

export function isBackgroundToken(token, locale) {
  const list = BACKGROUND_BY_LOCALE[locale] || BACKGROUND_BY_LOCALE.en;
  const stop = stopwordsForLocale(locale);
  const folded = foldToken(token);
  const stem = lightStem(folded, locale);
  if (stop.has(folded) || (stem.length >= 2 && stop.has(stem))) return true;
  for (const bg of list) {
    if (folded === bg) return true;
    if (locale === 'zh' || locale === 'hi') continue;
    const bgStem = lightStem(bg, locale);
    if (stem === bgStem && stem.length >= 3) return true;
  }
  return false;
}

/**
 * @param {string} query normalized user query
 * @param {string} locale
 * @param {string[]} queryTokens tokenized query tokens (fallback when stripped query has no content tokens)
 */
export function analyzeQueryFocus(query, locale, queryTokens = []) {
  const stop = stopwordsForLocale(locale);
  const cleaned = stripDomainPhrases(query, locale);
  const fromCleaned = tokenize(cleaned, locale).filter((t) => !stop.has(t));
  const baseTokens = fromCleaned.length > 0 ? fromCleaned : (queryTokens || []);
  const tokens = [...new Set(baseTokens.map((t) => foldToken(t)).filter(Boolean))];
  const focusTokens = tokens.filter((t) => !isBackgroundToken(t, locale));
  const backgroundTokens = tokens.filter((t) => !focusTokens.includes(t));
  const phrases = [];
  const maxPhrase = Math.min(3, focusTokens.length);
  for (let n = maxPhrase; n >= 2; n--) {
    for (let i = 0; i + n <= focusTokens.length; i++) {
      phrases.push(focusTokens.slice(i, i + n));
    }
  }
  return {
    rawQuery: String(query ?? ''),
    locale,
    allTokens: tokens,
    focusTokens,
    backgroundTokens,
    phrases,
    hasFocus: focusTokens.length > 0,
  };
}

/** Match a phrase token sequence inside a document/query token sequence. */
export function tokenSequenceMatches(docTokens, phraseTokens, locale = 'en') {
  if (!Array.isArray(docTokens) || !Array.isArray(phraseTokens) || phraseTokens.length < 2) return false;
  if (docTokens.length < phraseTokens.length) return false;
  for (let start = 0; start + phraseTokens.length <= docTokens.length; start++) {
    let ok = true;
    for (let j = 0; j < phraseTokens.length; j++) {
      if (!tokensRelated(docTokens[start + j], phraseTokens[j], locale)) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

/** Weighted focus evidence against a token sequence. */
export function scoreFocusTokens(docTokens, focusInfo, tokenWeights, locale = 'en') {
  if (!focusInfo?.hasFocus || !Array.isArray(docTokens) || docTokens.length === 0) {
    return { fraction: 0, matchedTokens: 0, phraseHit: false, matches: [] };
  }
  const matched = [];
  let matchedWeight = 0;
  let totalWeight = 0;
  for (const q of focusInfo.focusTokens) {
    const w = tokenWeights?.get(q) ?? 1;
    totalWeight += w;
    if (docTokens.some((t) => tokensRelated(t, q, locale))) {
      matched.push(q);
      matchedWeight += w;
    }
  }
  const phraseHit = focusInfo.phrases.some((p) => tokenSequenceMatches(docTokens, p, locale));
  return {
    fraction: totalWeight > 0 ? matchedWeight / totalWeight : 0,
    matchedTokens: matched.length,
    phraseHit,
    matches: matched,
  };
}

function normalizeFocusText(text, locale) {
  // Domain phrases are background, not focus evidence. In particular this
  // stops Chinese "营养不良" (nutrition) from matching inside "进行性肌营养不良"
  // (muscular dystrophy) in a candidate sentence/title/chunk.
  const s = stripDomainPhrases(String(text ?? ''), locale);
  if (locale === 'ar') {
    return s.replace(/[\u064B-\u0652\u0670\u0640]/gu, '')
      .replace(/[أإآ]/gu, 'ا').replace(/ى/gu, 'ي').replace(/ة/gu, 'ه')
      .replace(/['’`]/g, ' ').toLowerCase().normalize('NFKC');
  }
  if (locale === 'hi' || locale === 'ru' || locale === 'zh') {
    return s.replace(/['’`]/g, ' ').toLowerCase().normalize('NFKC');
  }
  return foldText(s.replace(/['’`]/g, ' '));
}

const FOCUS_TEXT_CACHE = new Map();
const FOCUS_TEXT_CACHE_MAX = 4000;
function focusTextData(text, locale) {
  const str = String(text ?? '');
  if (!str) return { normalized: '', words: [] };
  if (str.length > 2500) {
    const normalized = normalizeFocusText(str, locale);
    return { normalized, words: locale === 'zh' ? [] : (normalized.match(/[\p{L}\p{N}\p{M}]+/gu) || []) };
  }
  const key = `${locale}\u0000${str}`;
  const cached = FOCUS_TEXT_CACHE.get(key);
  if (cached) return cached;
  const normalized = normalizeFocusText(str, locale);
  const data = {
    normalized,
    words: locale === 'zh' || !normalized ? [] : (normalized.match(/[\p{L}\p{N}\p{M}]+/gu) || []),
  };
  if (FOCUS_TEXT_CACHE.size >= FOCUS_TEXT_CACHE_MAX) {
    FOCUS_TEXT_CACHE.delete(FOCUS_TEXT_CACHE.keys().next().value);
  }
  FOCUS_TEXT_CACHE.set(key, data);
  return data;
}

/**
 * Precompute focus descriptors once per query. Reusing this matcher avoids
 * re-tokenizing/re-stemming query tokens for every candidate document/chunk.
 */
export function createFocusMatcher(focusInfo, tokenWeights, locale = 'en') {
  if (!focusInfo?.hasFocus) {
    return { scoreText: () => ({ fraction: 0, matchedTokens: 0, phraseHit: false, matches: [] }) };
  }
  const escapeFocusRe = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const zhDescriptors = locale === 'zh'
    ? focusInfo.focusTokens.map((q) => {
        const fq = foldText(q);
        const latin = /^[a-z0-9-]+$/.test(fq);
        return {
          q,
          w: tokenWeights?.get(q) ?? 1,
          fq,
          latinPattern: latin ? new RegExp(`(?<![a-z0-9])${escapeFocusRe(fq)}(?![a-z0-9])`) : null,
        };
      })
    : null;
  const descriptors = locale === 'zh' ? null : focusInfo.focusTokens.map((q) => {
    const qn = foldToken(q);
    const root = lightStem(qn, locale);
    return {
      q, w: tokenWeights?.get(q) ?? 1, qn, root,
      suffix: qn.startsWith(root) ? qn.slice(root.length) : '',
    };
  });
  const totalWeight = (zhDescriptors || descriptors).reduce((sum, d) => sum + d.w, 0);
  const descriptorByToken = new Map((descriptors || []).map((d) => [d.q, d]));
  const phraseDescriptors = (focusInfo.phrases || [])
    .map((phrase) => ({ phrase, descs: phrase.map((q) => descriptorByToken.get(q)) }))
    .filter(({ phrase, descs }) => descs.length === phrase.length && descs.length >= 2)
    .map(({ descs }) => descs);
  const matchesWord = (word, d) => {
    if (word.length < 2 && d.qn.length > 1) return false;
    if (word === d.qn || word === d.root) return true;
    // Short Latin tokens (including acronyms) must match a whole token; never
    // match inside another word such as SMAD7 or "madde".
    if (/^[a-z0-9-]{1,3}$/.test(d.qn) && locale !== 'tr') return false;
    if (locale === 'tr') {
      if (d.root.length >= 3 && word.startsWith(d.root)) {
        if (d.root.length >= 4) return true;
        const wSuf = word.slice(d.root.length);
        return isTrVerbSuffix(d.suffix) && isTrVerbSuffix(wSuf);
      }
      return false;
    }
    if (locale === 'ar' || locale === 'hi' || locale === 'ru') {
      return d.root.length >= 3 && (word.startsWith(d.root) || word.includes(d.root));
    }
    if (d.root.length >= 4 && word.length >= d.root.length * 0.5 && word.startsWith(d.root)) return true;
    if (d.qn.length >= 4 && word.length >= d.qn.length * 0.5 && word.startsWith(d.qn)) return true;
    if (d.root.length >= 4 && word.length >= 4 && word.slice(0, 4) === d.root.slice(0, 4)) {
      const ws = lightStem(word, locale);
      const minLen = Math.min(ws.length, d.root.length);
      const maxLen = Math.max(ws.length, d.root.length);
      if (ws === d.root || (minLen >= 5 && minLen >= maxLen * 0.5 && (ws.startsWith(d.root) || d.root.startsWith(ws)))) return true;
      const prefix = commonPrefixLength(ws, d.root);
      return prefix >= 4 && minLen >= 5 && minLen >= maxLen * 0.5 && prefix >= Math.max(4, minLen - 2);
    }
    return false;
  };
  return {
    scoreText(text, { includePhrases = false } = {}) {
      if (typeof text !== 'string' || !text) return { fraction: 0, matchedTokens: 0, phraseHit: false, matches: [] };
      const data = focusTextData(text, locale);
      const normalized = data.normalized;
      if (!normalized) return { fraction: 0, matchedTokens: 0, phraseHit: false, matches: [] };
      const matched = [];
      let matchedWeight = 0;
      if (zhDescriptors) {
        for (const d of zhDescriptors) {
          const hit = d.latinPattern ? d.latinPattern.test(normalized) : Boolean(d.fq && normalized.includes(d.fq));
          if (hit) { matched.push(d.q); matchedWeight += d.w; }
        }
        return { fraction: totalWeight > 0 ? matchedWeight / totalWeight : 0, matchedTokens: matched.length, phraseHit: false, matches: matched };
      }
      const words = data.words;
      for (const d of descriptors) {
        if (words.some((word) => matchesWord(word, d))) { matched.push(d.q); matchedWeight += d.w; }
      }
      let phraseHit = false;
      if (includePhrases && phraseDescriptors.length > 0) {
        outer: for (const phrase of phraseDescriptors) {
          const n = phrase.length;
          for (let start = 0; start + n <= words.length; start++) {
            let ok = true;
            for (let j = 0; j < n; j++) {
              if (!matchesWord(words[start + j], phrase[j])) { ok = false; break; }
            }
            if (ok) { phraseHit = true; break outer; }
          }
        }
      }
      return { fraction: totalWeight > 0 ? matchedWeight / totalWeight : 0, matchedTokens: matched.length, phraseHit, matches: matched };
    },
  };
}

/**
 * Fast focus evidence over raw text (descriptions/chunks) without running the
 * Intl.Segmenter tokenizer on every chunk. Uses the same light stems/folding as
 * the precise matcher. Intended only for evidence scoring, never guardrails.
 */
export function scoreFocusText(text, focusInfo, tokenWeights, locale = 'en') {
  return createFocusMatcher(focusInfo, tokenWeights, locale).scoreText(text);
}

/** Extra specificity penalty for short definition titles (e.g. dystrophin vs dystrophin-associated complex). */
export function titleSpecificityPenalty(title, focusInfo, locale = 'en') {
  if (!focusInfo?.hasFocus) return 0;
  const stop = stopwordsForLocale(locale);
  const strippedTitle = stripDomainPhrases(String(title ?? ''), locale);
  const tokens = tokenize(strippedTitle, locale)
    .map((t) => foldToken(t))
    .filter((t) => t && !stop.has(t) && !isBackgroundToken(t, locale));
  let extra = 0;
  for (const t of tokens) {
    if (focusInfo.focusTokens.some((q) => tokensRelated(t, q, locale))) continue;
    extra++;
  }
  return Math.min(0.08, extra * 0.02);
}

/** Tokenize text for focus evidence using the locale tokenizer (domain phrases stripped). */
export function tokenizeForEvidence(text, locale = 'en') {
  return tokenize(stripDomainPhrases(String(text ?? ''), locale), locale).map((t) => foldToken(t));
}
