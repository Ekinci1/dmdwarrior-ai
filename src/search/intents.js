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
  /qu['’]est-ce\s+(?:que|qu['’])/,
  /signifie/,
  /que\s+veut\s+dire/,
  /was\s+ist/,
  /bedeutet/,
  /o\s+que\s+[eé]/,
  /что\s+такое/,
  /что\s+значит/,
  /означает/,
  /ما\s+(?:هو|هي)/,
  /ما\s+معنى/,
  /ماذا\s+يعني/,
  /क्या\s+है|क्या\s+मतलब|क्या\s+अर्थ|मतलब/,
  /是什么|是什麼|什麽是|什么是|甚麼是|什么意思|什麼意思|含义|含義/,
];

const EXON_TOOL_PATTERNS = [
  /deletion/,
  /d[eé]l[eé]tion/,
  /dele[cç][aã]o|deleci[oó]n/,
  /delesyon|silinme|silmesi|silinmesi/,
  /duplication|duplikasyon|d[uú]plicaci[oó]n/,
  /缺失|重复|重複/,
  /делец|дуплик/,
  /حذف|تكرار/,
  /डिलीशन|डुप्लिकेशन/,
];

import { detectDrugGroups, extractExonRanges, extractNctIds } from './identifiers.js';
import { detectCountries } from './countries.js';
import { tokenize } from './text.js';
import { analyzeQueryFocus } from './query-focus.js';

export const QUESTION_INTENTS = [
  'definition',
  'meaning',
  'function',
  'usage',
  'purpose',
  'mechanism',
  'active_ingredient',
  'overview',
  'general',
];

export const DRUG_INFO_QUESTION_INTENTS = new Set([
  'definition',
  'meaning',
  'function',
  'usage',
  'purpose',
  'mechanism',
  'active_ingredient',
  'overview',
]);

function normalizeQuestionText(rawQuery) {
  // Lowercase + NFC keeps Devanagari matras, Cyrillic й and other combining
  // marks intact. Arabic diacritics/alef variants are normalized separately.
  return String(rawQuery ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/gu, '')
    .replace(/[\u0623\u0625\u0622]/gu, '\u0627')
    .replace(/\u0649/gu, '\u064A');
}

// Baseline question-pattern cues only (the broader semantic intent architecture
// remains Phase 10 work). Order is most-specific to most-general so that e.g.
// "What is the active ingredient of X?" is not swallowed by "what is".
const QUESTION_PATTERN_GROUPS = [
  ['active_ingredient', [
    /\bactive\s+(?:ingredient|substance)\b/i,
    /\betkin\s+madde|aktif\s+madde|etken\s+madde/i,
    /有效成分|活性成分|主要成分|有效成份/,
    /सक्रिय\s+घटक|सक्रिय\s+तत्व|मुख्य\s+घटक/,
    /\bprincipio\s+activo\b|\bingrediente\s+activo\b/i,
    /\bprincipe\s+actif\b|\bingr[ée]dient\s+actif\b/i,
    /\bwirkstoff\b|\baktiver\s+inhaltsstoff\b/i,
    /\bprinc[íi]pio\s+ativo\b|\bingrediente\s+ativo\b/i,
    /действующее\s+вещество|активное\s+вещество/iu,
    /المادة\s+الفعالة|العنصر\s+النشط/iu,
  ]],
  ['mechanism', [
    /\bhow\s+(?:does|do|is|are)\b[^?.!]{0,60}\bwork\b|\bmechanism\s+of\s+action\b/i,
    /nas[ıi]l\s+[çc]al[ıi][şs]|etki\s+mekanizma|mekanizmas[ıi]/i,
    /如何.{0,6}(?:发挥)?作用|作用机制|工作机制/,
    /कैसे\s+काम\s+करत|कार्य\s+कैसे/,
    /\bc[oó]mo\s+funciona\b|\bmecanismo\s+de\s+acci[oó]n\b/i,
    /\bcomment\s+fonctionne\b|\bm[ée]canisme\s+d['’]action\b/i,
    /\bwie\s+funktioniert\b|\bwirkmechanismus\b/i,
    /\bcomo\s+funciona\b|\bmecanismo\s+de\s+a[çc][ãa]o\b/i,
    /как\s+работает|механизм\s+действия/iu,
    /كيف\s+يعمل|كيف\s+تعمل|آلية\s+العمل/iu,
  ]],
  ['usage', [
    /\b(?:what\s+is\b[^?.!]{0,60}\bused\s+for|used\s+for|indication)\b/i,
    /ne\s+[iıi]?[çc]in\s+kullan[ıi]l|neye\s+kullan[ıi]l|kullan[ıi]m\s+endikasyon/i,
    /用于什么|用来做什么|用于治疗什么/,
    /किस\s+लिए\s+(?:उपयोग|प्रयोग|इस्तेमाल)|किस\s+काम\s+में/,
    /\bpara\s+qu[ée]\s+se\s+usa\b|\bpara\s+qu[ée]\s+sirve\b|\bse\s+usa\s+para\b/i,
    /[àa]\s+quoi\s+sert|\butilis[ée]\s+pour|\bsert\s+[àa](?!\p{L})/iu,
    /\bwof[üu]r\s+wird\b|\bwozu\s+wird\b|\bverwendet\s+f[üu]r\b/i,
    /\bpara\s+que\s+[ée]\s+usado\b|\bpara\s+que\s+serve\b|\busado\s+para\b/i,
    /для\s+чего\s+используется|для\s+чего\s+применяется|используется\s+для/iu,
    /ما\s+استخدامات|ماذا\s+يستخدم|يستخدم\s+لعلاج|ما\s+الاستخدامات/iu,
  ]],
  ['purpose', [
    /\bpurpose\b|\bgoal\s+of\b/i,
    /kullan[ıi]m\s+amac[ıi]|amac[ıi]\s+nedir|ne\s+ama[çc]la/i,
    /用途|目的/,
    /उद्देश्य|प्रयोजन/,
    /\bprop[oó]sito\b|\bobjetivo\b|\bfinalidad\b/i,
    /\bobjectif\b|\bbut\b|\bfinalit[ée]\b/i,
    /\bverwendungszweck\b|\bzweck\b|\bziel\b/i,
    /\bfinalidade\b|\bobjetivo\b|\bprop[oó]sito\b/i,
    /цель\s+применения|назначение|цель/iu,
    /الغرض|الهدف/iu,
  ]],
  ['meaning', [
    /\bwhat\s+does\b[^?.!]{0,60}\bmean\b|\bmeaning\b/i,
    /ne\s+anlama|anlam[ıi]\s+nedir/i,
    /是什么意思|什么意思|含义|含義/,
    /क्या\s+अर्थ|मतलब/,
    /\bqu[ée]\s+significa\b|\bsignificado\b/i,
    /\bque\s+signifie\b|\bsignification\b/i,
    /\bwas\s+bedeutet\b|\bbedeutung\b/i,
    /\bo\s+que\s+significa\b|\bsignificado\b/i,
    /что\s+означает|значение/iu,
    /ماذا\s+يعني|ما\s+معنى|معنى/iu,
  ]],
  ['function', [
    /\bwhat\s+(?:does|do)\b[^?.!]{0,60}\bdo\b|\bwhat\s+does\s+\S+\s+do\b/i,
    /ne\s+[iıi]?[şs]e\s+yarar|ne\s+yapar|ne\s+[iıi]?[şs]lev/i,
    /有什么作用|起什么作用|有什么效果/,
    /क्या\s+करता\s+है|क्या\s+काम\s+करता/,
    /\bqu[ée]\s+hace\b/i,
    /\bque\s+fait\b/i,
    /\bwas\s+bewirkt\b|\bwas\s+macht\b/i,
    /\bo\s+que\b.*\bfaz\b|\bque\s+faz\b/i,
    /что\s+делает/iu,
    /ماذا\s+يفعل|ما\s+تأثيره/iu,
  ]],
  ['overview', [
    /\btell\s+me\s+about\b|\binformation\s+about\b|\boverview\b|\bwhat\s+can\s+you\s+tell\b/i,
    /hakk[ıi]nda\s+bilgi|bilgi\s+verir\s+misin|anlat[ıi]r\s+mas[ıi]n|bahseder\s+misin/i,
    /介绍一下|请介绍|关于.{0,40}介绍/,
    /जानकारी\s+दे|बारे\s+में\s+(?:बताइए|जानकारी|बताएं)/,
    /\binformaci[oó]n\s+sobre\b|\bhablame\s+de\b|\bcu[ée]ntame\s+sobre\b/i,
    /\binformations?\s+sur\b|\bparlez.?moi\s+de\b|\bdonner\s+des\s+informations\b/i,
    /\binformationen\s+[üu]ber\b|\berz[äa]hlen\s+sie\s+mir\b|\bgeben\s+sie\s+mir\s+informationen\b/i,
    /\binforma[çc][õo]es\s+sobre\b|\bfale.?me\s+sobre\b|\bdar.?me\s+informa[çc][õo]es\b/i,
    /расскажите\s+о|рассказать\s+о|информация\s+о/iu,
    /[أا]خبرني\s+عن|اخباري\s+عن|معلومات\s+عن|حدثني\s+عن/iu,
  ]],
  ['definition', [
    /\bwhat\s+(?:is|are)\b/i,
    /\bdefine\b|\bdefinition\b/i,
    /\bnedir\b|\bne\s+demek\b|\btan[ıi]m[ıi]\b/i,
    /是什么|什么是|是指|定义/,
    /क्या\s+है|क्या\s+होता\s+है/,
    /\bqu[ée]\s+es\b|\bqu[ée]\s+son\b|\bdefinici[oó]n\b/i,
    /\bqu['’]est-ce\s+(?:que|qu['’])|\bqu['’]est\b|\bc['’]est\s+quoi\b/i,
    /\bwas\s+(?:ist|sind)\b/i,
    /\bo\s+que\s+[ée](?!\p{L})|\bque\s+[ée](?!\p{L})/iu,
    /что\s+такое|что\s+это/iu,
    /ما\s+(?:هو|هي|هذا)/iu,
  ]],
];

/**
 * Baseline localized question-pattern classifier (Phase 9 fix). This is a
 * narrow deterministic correction for common question forms across the 10
 * locales; broader multilingual semantic intent understanding stays in Phase 10.
 */
export function classifyQuestionPattern(rawQuery, _locale = 'en') {
  const normalized = normalizeQuestionText(rawQuery);
  for (const [id, patterns] of QUESTION_PATTERN_GROUPS) {
    if (patterns.some((re) => re.test(normalized))) return { id };
  }
  return { id: 'general' };
}

export const QUERY_INTENTS = [
  'general_duchenne_info',
  'medical_term',
  'clinical_trial_search',
  'drug_treatment_search',
  'research_news',
  'genetic_term',
  'exon_variant',
  'daily_care',
  'country_clinical_research',
  'patient_story',
  'exact_nct',
  'exact_drug_treatment',
];

const NON_DEFINITION_CONTEXT_RE = /(?:latest|news|updates?|developments?|breaking|guidance|advice|precautions?|recommendations?|son\s+gel[ıi][şs]me|haber|g[üu]ncel|最新|新闻|进展|消息|建议|方法|怎么|如何|处理|管理|注意事项?|症状|原因|风险|预防|护理|ताज़ा|खबर|अपडेट|últimas?|noticias?|novedades?|derni[èe]res?|actualit[ée]s|neueste|nachrichten|neuigkeiten|not[íi]cias|atualiza|последн\S*\s+новост|новост|обновлен|أحدث|أخبار|تحديث)/iu;

export function isDefinitionQuery(query, locale = 'en') {
  const q = String(query ?? '').toLowerCase();
  if (hasNonDefinitionDrugLookup(query)) return false;
  const question = classifyQuestionPattern(query, locale);
  if (question.id !== 'general' && question.id !== 'definition' && question.id !== 'meaning') return false;
  if (!DEFINITION_PATTERNS.some((re) => re.test(q))) return false;
  if (NON_DEFINITION_CONTEXT_RE.test(String(query ?? ''))) return false;
  // Generic English "what are ..." is a definition only for a single focus term
  // (e.g. "What are corticosteroids in DMD?"), not for "What are the anesthesia
  // precautions ...?" or "What are the latest news ...?".
  if (/^\s*what\s+are\b/i.test(q)) {
    const tokens = tokenize(String(query), locale);
    return analyzeQueryFocus(String(query), locale, tokens).focusTokens.length === 1;
  }
  return true;
}

export function isExonToolIntent(query) {
  const q = String(query ?? '').toLowerCase();
  return EXON_TOOL_PATTERNS.some((re) => re.test(q));
}

const CLINICAL_TRIAL_PATTERNS = [
  /\bclinical\s+(?:trials?|studies|research)\b/i,
  /\btrials?\b/i,
  /\bstud(?:y|ies)\b/i,
  /\brecruit(?:ing|ment)?\b/i,
  /\benroll(?:ing|ment)?\b/i,
  /\bphase\s*[1-4]\b/i,
  /\b(?:trial|study)\s+(?:centers?|sites?|locations?)\b/i,
  /\bclinical\s+(?:trial|study)\s+(?:centers?|sites?|locations?)\b/i,
  /klinik\s+(?:ara[şs]t[ıi]rma|çal[ıi][şs]ma|deneme)\p{L}*/iu,
  /(?:çal[ıi][şs]ma|deneme)\p{L}*/iu,
  /\bara[şs]t[ıi]rma(?:lar)?\b/i,
  /(?:klinik\s+)?(?:ara[şs]t[ıi]rma|çal[ıi][şs]ma)\s+merkez(?:leri)?/i,
  /临床试验|临床研究|试验|研究中心|招募|入组/,
  /नैदानिक\s+(?:परीक्षण|ट्रायल|अनुसंधान)|क्लिनिकल\s+(?:परीक्षण|ट्रायल|अनुसंधान)|ट्रायल|(?:परीक्षण)\s*(?:केंद्र|केन्द्र|स्थल)/i,
  /ensayos?\s+cl[íi]nicos?|\bensayos?\b/i,
  /estudios?\s+cl[íi]nicos?/i,
  /investigaci[oó]n\s+cl[íi]nica/i,
  /centros?\s+(?:de\s+)?(?:ensayos?|estudios?)\s+cl[íi]nicos?/i,
  /essais?\s+cliniques?|\bessais?\b/i,
  /[ée]tudes?\s+cliniques?/i,
  /recherche\s+clinique/i,
  /centres?\s+(?:d['’])?(?:essais?|[ée]tudes?)\s+cliniques?/i,
  /klinische[rn]?\s+(?:stud(?:ie|ien)|pr[üu]fung(?:en)?)/i,
  /\bstudien?\b/i,
  /studienzentren?|pr[üu]fzentren?|studienorte?/i,
  /ensaios?\s+cl[íi]nicos?|\bensaios?\b/i,
  /estudos?\s+cl[íi]nicos?|\bestudos?\b/i,
  /pesquisa\s+cl[íi]nica/i,
  /centros?\s+de\s+(?:ensaios?|estudos?)\s+cl[íi]nicos?/i,
  /клиническ\S*\s+(?:исследован|испытан)\S*/i,
  /(?:исследован|испытан)\S*\s+клиническ\S*/i,
  /центр\S*\s+(?:клиническ\S*\s+)?исследован\S*/i,
  /исследован\S*\s+(?:по\s+пропуску|препарат|терап|экзон|дюшенн|duchenne|dmd|[a-z]+-?[a-z]*\d+[a-z0-9-]*)/iu,
  /исследован\S*\s+(?:дюшенн|duchenne|dmd|дистроф)/iu,
  /набор\S*|набира\S*/i,
  /ال?تجارب?\s+ال?سريري\S*/,
  /ال?دراس\S*\s+ال?سريري\S*/,
  /تجرب(?:ة|ات)\s+(?:[a-z]+-?[a-z]*\d+[a-z0-9-]*|.*?(?:إكسون|الإكسون|سريري|سريرية|دواء|علاج))/iu,
  /دراس(?:ة|ات)\s+(?:[a-z]+-?[a-z]*\d+[a-z0-9-]*|.*?(?:إكسون|الإكسون|سريري|سريرية|دواء|علاج))/iu,
  /ال?مراكز?\s+(?:التجارب|الدراسات)\s+السريري\S*/,
  /ال?مواقع?\s+(?:التجارب|الدراسات)\s+السريري\S*/,
  /(?:التجنيد|استقطاب|تستقطب|يجند)/,
];

/** True when a query contains an explicit clinical-trial/study cue (shared with source policy). */
export function hasClinicalTrialCue(query) {
  return CLINICAL_TRIAL_PATTERNS.some((re) => re.test(String(query ?? '')));
}

const RESEARCH_NEWS_PATTERNS = [
  /\b(?:latest|recent|recently|news|update|updates|developments?|breaking|results?|announcement|announced)\b/i,
  /\b(?:2024|2025|2026|2027)\b/,
  /son\s+gel[ıi][şs]meler/i,
  /g[üu]ncel\s+haber/i,
  /haber\p{L}*/iu,
  /\bsonu[çc](?:lar[ıi])?\b/i,
  /\byeni\s+(?:makale|ara[şs]t[ıi]rma|sonu[çc]|geli[şs]me)/i,
  /最新|新闻|结果|成果|进展|更新/,
  /ताज़ा|नवीनतम|समाचार|अपडेट|परिणाम/,
  /[úu]ltimas?\s+noticias?|novedades|actualizaci[oó]n|recientes?|resultados?/i,
  /derni[èe]res?\s+(?:actualit[ée]s|nouvelles)|actualit[ée]s|r[ée]cent(?:e|es)?|r[ée]sultats?/i,
  /neueste|aktuell|nachrichten|neuigkeiten|ergebnis(?:se)?/i,
  /[úu]ltimas?\s+not[íi]cias|novidades|atualiza[çc][ãa]o|recentes?|resultados?/i,
  /последн\S*\s+новост\S*|новост\S*|обновлен\S*|результат\S*/i,
  /أحدث\s+الأخبار|آخر\s+الأخبار|أخبار|تحديث|نتائج|نتيجة/,
];

const PATIENT_STORY_PATTERNS = [
  /\b(?:patient\s+)?(?:stories|story)\b/i,
  /\b(?:dmd\s+)?warriors?\s+(?:stories|story)\b/i,
  /\bhik[āa]ye(?:si|ler|leri)?\b/i,
  /\böykü(?:sü|ler|leri)?\b/i,
  /\bhistorias?\b/i,
  /\bhistoires?\b/i,
  /\bgeschichten?\b/i,
  /\bhist[óo]rias?\b/i,
  /истори\p{L}*/iu,
  /قصة|قصص|حكاية|حكايات/,
  /故事|患者故事|病友故事/,
  /कहानी|कहानियाँ|कहानियां|किस्सा/,
];

const DRUG_TREATMENT_PATTERNS = [
  /\b(?:treatment|treatments|therapy|therapies|drug|drugs|medicine|medication|approved|approval|gene\s+therapy)\b/i,
  /\btedavi(?:ler)?\b|\bila[çc](?:lar)?\b|\bterapi(?:ler)?\b|\bonayl[ıi]\b/i,
  /治疗|疗法|药物|用药|获批/,
  /उपचार|चिकित्सा|दवा|दवाइयाँ|थेरेपी/,
  /\btratamiento(?:s)?\b|\bterapia(?:s)?\b|\bmedicamento(?:s)?\b|\baprobado(?:s)?\b/i,
  /\btraitement(?:s)?\b|\bth[ée]rapie(?:s)?\b|\bm[ée]dicament(?:s)?\b|\bapprouv[ée]e?s?\b/i,
  /\b Behandlung(?:en)?\b|\btherapie(?:n)?\b|\bmedikament(?:e|en)?\b|\bzugelassen\b/i,
  /\btratamento(?:s)?\b|\bterapia(?:s)?\b|\bmedicamento(?:s)?\b|\baprovado(?:s)?\b/i,
  /лечен\S*|терап\S*|препарат\S*|одобрен\S*/i,
  /علاج|العلاجات|دواء|أدوية|معتمد/,
];

const GENETIC_TERM_PATTERNS = [
  /\b(?:mutation|mutations|genetic|gene|genes|dna|dystrophin|reading\s+frame|chromosome)\b/i,
  /\bmutasyon\b|\bgenetik\b|\bgen(?:ler)?\b|\bdna\b|\bdistrof[ıi]n\b|\bokuma\s+[çc]er[çc]evesi\b/i,
  /突变|基因|遗传| DNA |阅读框|抗肌萎缩蛋白/i,
  /उत्परिवर्तन|आनुवंशिक|जीन|डीएनए/,
  /\bmutaci[oó]n(?:es)?\b|\bgen[ée]tic[oa]s?\b|\bgen(?:es)?\b|\badn\b|\bmarco\s+de\s+lectura\b/i,
  /\bmutation(?:s)?\b|\bg[ée]n[ée]tique\b|\bg[èe]ne(?:s)?\b|\badn\b|\bcadre\s+de\s+lecture\b/i,
  /\bmutation(?:en)?\b|\bgenetik\b|\bgen(?:e|en)?\b|\bdna\b|\bleseraster\b/i,
  /\bmuta[çc][ãa]o(?:[õo]es)?\b|\bgen[ée]tica\b|\bgene(?:s)?\b|\bdna\b|\bquadro\s+de\s+leitura\b/i,
  /мутац\S*|генетик\S*|ген(?:ы|ов|а)?\b|днк|рамк\S*\s+считыван\S*/i,
  /طفرة|طفرات|وراثي|جيني|الجين|الحمض\s+النووي/,
];

const EXON_VARIANT_PATTERNS = [
  /\bexon(?:s)?\b/i,
  /\bekzon(?:lar)?\b/i,
  /外显子/,
  /एक्सॉन|एक्सोन/,
  /\bex[oó]n(?:es)?\b/i,
  /\bexon(?:s)?\b/i,
  /\bexon(?:s)?\b/i,
  /\b[ée]xon(?:s)?\b/i,
  /экзон\S*/i,
  /إكسون|إكسونات|اكسون/,
];

const DAILY_CARE_PATTERNS = [
  /\b(?:daily\s+care|care|manage|management|constipation|physiotherapy|physio|nutrition|diet|sleep|breathing|steroids?|mobility|exercise)\b/i,
  /\bbak[ıi]m\b|\bg[üu]nl[üu]k\b|\bkab[ıi]z(?:l[ıi]k)?\b|\bbeslenme\b|\bfizyoterapi\b|\buyku\b|\bnefes\b|\bsteroit\b|\begzersiz\b/i,
  /日常护理|护理|便秘|物理治疗|营养|睡眠|呼吸|激素|运动/,
  /दैनिक\s+देखभाल|देखभाल|कब्ज|फिजियोथेरेपी|पोषण|नींद|सांस|स्टेरॉयड|व्यायाम/,
  /\bcuidado\s+diario\b|\bcuidados?\b|\bestre[ñn]i(?:miento|do)\b|\bfisioterapia\b|\bnutrici[oó]n\b|\bsue[ñn]o\b|\brespiraci[oó]n\b|\besteroides?\b|\bejercicio\b/i,
  /\bsoins?\s+quotidiens?\b|\bsoins?\b|\bconstipation\b|\bkin[ée]sith[ée]rapie\b|\bnutrition\b|\bsommeil\b|\brespiration\b|\bst[ée]ro[ïi]des?\b|\bexercice\b/i,
  /\bt[äa]gliche\s+pflege\b|\bpflege\b|\bverstopf\w*\b|\bphysiotherapie\b|\bern[äa]hrung\b|\bschlaf\b|\batmung\b|\bsteroide?\b|\bbewegung\b|\bsport\b/i,
  /\bcuidado\s+di[áa]rio\b|\bcuidados?\b|\bconstipa[çc][ãa]o\b|\bfisioterapia\b|\bnutri[çc][ãa]o\b|\bsono\b|\brespira[çc][ãa]o\b|\bester[óo]ides?\b|\bexerc[íi]cio\b/i,
  /повседневн\S*\s+уход|уход|запор|физиотерап\S*|питани\S*|сон|дыхан\S*|стероид\S*|упражнен\S*/i,
  /رعاية\s+يومية|رعاية|إمساك|علاج\s+طبيعي|تغذية|نوم|تنفس|منشطات|تمارين/,
];

const EXTERNAL_DRUG_CONTEXT_RE = /(?:news|latest|recent|update|updates|approval|approve[ds]?|reimburs\w*|coverage|pricing?|\bprice\b|\bcosts?\b|funding|access|launch|market|recall|shortage|patent|clinical\s+trial\w*|\btrials?\b|\bstud(?:y|ies)\b|recruit\w*|\bvs\b|\bversus\b|\bcompar(?:e|ison|ing)\b|haber\w*|g[üu]ncel|son\s+gel[iı][şs]me\w*|geli[şs]me\w*|onay\w*|ruhsat\w*|geri\s+[öo]deme|fiyat\w*|[üu]cret\w*|maliyet\w*|eri[şs]im\w*|sat[iı][şs]\w*|klinik\s+ara[şs]t[iı]rma\w*|ara[şs]t[iı]rma\w*|deneme\w*|kar[şs][iı]la[şs]t[iı]r\w*|noticias?|[úu]ltim\w*|actualizaci[oó]n\w*|aprobaci[oó]n\w*|aprobad[oa]s?|reembolso\w*|cobertura\w*|precio\w*|costo\w*|acceso\w*|ensay\w*|estudi\w*|investigaci[oó]n\w*|compar\w*|actualit[ée]\w*|derni[èe]re\w*|mise\s+[àa]\s+jour|approbation\w*|approuv[ée]e?s?|remboursement\w*|couverture\w*|prix|co[ûu]t\w*|acc[èe]s|essai\w*|[ée]tude\w*|nachricht\w*|neuigkeit\w*|neueste\w*|aktuell\w*|zulassung\w*|zugelassen\w*|erstattung\w*|kosten|preis\w*|zugang\w*|studie\w*|pr[üu]fung\w*|not[íi]cia\w*|[úu]ltim\w*|atualiza[çc][ãa]o\w*|aprova[çc][ãa]o\w*|aprovad[oa]s?|reembolso\w*|cobertura\w*|pre[çc]o\w*|custo\w*|acesso\w*|ensaio\w*|estudo\w*|новост\w*|последн\w*|обновлен\w*|одобрен\w*|одобр\w*|возмещ\w*|покрыт\w*|цен\w*|стоимост\w*|доступ\w*|исследован\w*|испытан\w*|أخبار|اخبار|أحدث|احدث|تحديث\w*|موافقة\w*|موافقه\w*|موافق\w*|سداد|تعويض\w*|تغطية\w*|تغطيه\w*|سعر\w*|تكلفة\w*|تكلفه\w*|وصول\w*|تجربة\w*|تجارب|دراسة\w*|دراسه\w*|समाचार|खबर\w*|ताज़ा|ताजा|अपडेट\w*|अनुमोदन\w*|स्वीकृति\w*|मंजूरी\w*|प्रतिपूर्ति\w*|कवरेज|कीमत\w*|मूल्य\w*|लागत\w*|पहुंच\w*|परीक्षण\w*|अध्ययन\w*|新闻|新聞|最新|动态|動態|更新|进展|進展|批准|获批|獲批|审批|报销|報銷|覆盖|覆蓋|价格|價格|费用|費用|准入|试验|試驗|临床|臨床|比[较較]|对比|對比)/iu;

const DRUG_COMPARISON_RE = /(?:\b(?:vs|versus|compare|compares|comparing|comparison|compared)\b|kar[şs][iı]la[şs]t[iı]r\w*|comparar\w*|comparaci[oó]n\w*|comparaison\w*|vergleich\w*|сравн\w*|مقارن\w*|तुलना|तुलनात्मक|对比|對比|比较|比較|비교)/iu;

const NON_DEFINITION_DRUG_LOOKUP_RE = /(?:news|latest|recent|update|updates|approval|approve[ds]?|reimburs\w*|coverage|pricing?|\bprice\b|\bcosts?\b|funding|access|\bcompar(?:e|es|ing|ison|ed)\b|\bvs\b|\bversus\b|haber\w*|g[üu]ncel|son\s+gel[iı][şs]me\w*|geli[şs]me\w*|onay\w*|ruhsat\w*|geri\s+[öo]deme|fiyat\w*|[üu]cret\w*|maliyet\w*|eri[şs]im\w*|kar[şs][iı]la[şs]t[iı]r\w*|noticias?|[úu]ltim\w*|actualizaci[oó]n\w*|aprobaci[oó]n\w*|aprobad[oa]s?|reembolso\w*|cobertura\w*|precio\w*|costo\w*|acceso\w*|actualit[ée]\w*|derni[èe]re\w*|mise\s+[àa]\s+jour|approbation\w*|approuv[ée]e?s?|remboursement\w*|couverture\w*|prix|co[ûu]t\w*|acc[èe]s|nachricht\w*|neuigkeit\w*|neueste\w*|aktuell\w*|zulassung\w*|zugelassen\w*|erstattung\w*|kosten|preis\w*|zugang\w*|not[íi]cia\w*|[úu]ltim\w*|atualiza[çc][ãa]o\w*|aprova[çc][ãa]o\w*|aprovad[oa]s?|reembolso\w*|cobertura\w*|pre[çc]o\w*|custo\w*|acesso\w*|новост\w*|последн\w*|обновлен\w*|одобрен\w*|одобр\w*|возмещ\w*|покрыт\w*|цен\w*|стоимост\w*|доступ\w*|أخبار|اخبار|أحدث|احدث|تحديث\w*|موافقة\w*|موافقه\w*|موافق\w*|سداد|تعويض\w*|تغطية\w*|تغطيه\w*|سعر\w*|تكلفة\w*|تكلفه\w*|وصول\w*|समाचार|खबर\w*|ताज़ा|ताजा|अपडेट\w*|अनुमोदन\w*|स्वीकृति\w*|मंजूरी\w*|प्रतिपूर्ति\w*|कवरेज|कीमत\w*|मूल्य\w*|लागत\w*|पहुंच\w*|新闻|新聞|最新|动态|動態|更新|进展|進展|批准|获批|獲批|审批|报销|報銷|覆盖|覆蓋|价格|價格|费用|費用|准入|比[较較]|对比|對比)/iu;

/** True for news/update/approval/reimbursement/comparison drug queries that must not be treated as definition lookups. */
export function hasNonDefinitionDrugLookup(rawQuery) {
  return NON_DEFINITION_DRUG_LOOKUP_RE.test(String(rawQuery ?? ''));
}

/** True when a query is about external news/approval/reimbursement/trial/comparison context, not a drug definition lookup. */
export function hasExternalDrugContext(rawQuery) {
  return EXTERNAL_DRUG_CONTEXT_RE.test(String(rawQuery ?? ''));
}

/** True when the query explicitly compares multiple drugs/treatments. */
export function hasDrugComparisonCue(rawQuery) {
  return DRUG_COMPARISON_RE.test(String(rawQuery ?? ''));
}

function matchesAny(patterns, text) {
  return patterns.some((re) => re.test(text));
}

/**
 * Deterministic query intent classification (Phase 9). Pure, locale-tolerant,
 * returns all matching intents plus a primary intent. Never alters exact tokens.
 */
export function classifyQueryIntent(rawQuery, locale = 'en') {
  const query = String(rawQuery ?? '').trim();
  const lower = query.toLowerCase();
  const exactNct = extractNctIds(query);
  const exactExons = extractExonRanges(query);
  const exactDrugs = detectDrugGroups(query);
  const countries = detectCountries(query);
  const matched = [];
  const add = (name) => { if (!matched.includes(name)) matched.push(name); };

  if (exactNct.length > 0) add('exact_nct');
  if (exactDrugs.length > 0) add('exact_drug_treatment');
  if (exactExons.length > 0) add('exon_variant');
  if (matchesAny(EXON_VARIANT_PATTERNS, lower) || isExonToolIntent(query)) add('exon_variant');
  if (isDefinitionQuery(query, locale)) add('medical_term');
  if (matchesAny(CLINICAL_TRIAL_PATTERNS, lower)) add('clinical_trial_search');
  if (countries.length > 0 && (matched.includes('clinical_trial_search') || /research|trial|study|center|site|çalışma|araştırma|deneme|merkez|研究|试验|परीक्षण|ट्रायल|अनुसंधान|ensayo|estudio|essai|étude|studie|ensaio|estudo|исследован|испытан|центр|تجارب|دراس/.test(lower))) {
    add('clinical_trial_search');
    add('country_clinical_research');
  }
  if (matchesAny(PATIENT_STORY_PATTERNS, lower)) add('patient_story');
  if (matchesAny(RESEARCH_NEWS_PATTERNS, lower)) add('research_news');
  if (matchesAny(GENETIC_TERM_PATTERNS, lower)) add('genetic_term');
  if (matchesAny(DAILY_CARE_PATTERNS, lower)) add('daily_care');
  if (matchesAny(DRUG_TREATMENT_PATTERNS, lower)) add('drug_treatment_search');
  if (matched.length === 0) add('general_duchenne_info');

  let primary = 'general_duchenne_info';
  const exactToolExon = exactExons.length > 0 && isExonToolIntent(query);
  if (matched.includes('exact_nct')) primary = 'exact_nct';
  else if (matched.includes('exact_drug_treatment')) primary = 'exact_drug_treatment';
  else if (exactToolExon) primary = 'exon_variant';
  else if (matched.includes('medical_term')) primary = 'medical_term';
  else if (exactExons.length > 0 || matched.includes('exon_variant')) primary = 'exon_variant';
  else if (matched.includes('genetic_term')) primary = 'genetic_term';
  else if (matched.includes('country_clinical_research')) primary = 'country_clinical_research';
  else if (matched.includes('clinical_trial_search')) primary = 'clinical_trial_search';
  else if (matched.includes('patient_story')) primary = 'patient_story';
  else if (matched.includes('research_news')) primary = 'research_news';
  else if (matched.includes('daily_care')) primary = 'daily_care';
  else if (matched.includes('drug_treatment_search')) primary = 'drug_treatment_search';
  return {
    primary,
    intents: matched,
    question: classifyQuestionPattern(query, locale),
    exact: { nct: exactNct, exons: exactExons, drugs: exactDrugs },
    countries,
    locale,
  };
}
