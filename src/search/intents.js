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

import { detectDrugGroups, extractExonRanges, extractNctIds } from './identifiers.js';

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
  'exact_nct',
  'exact_drug_treatment',
];

export function isDefinitionQuery(query) {
  const q = String(query ?? '').toLowerCase();
  return DEFINITION_PATTERNS.some((re) => re.test(q));
}

export function isExonToolIntent(query) {
  const q = String(query ?? '').toLowerCase();
  return EXON_TOOL_PATTERNS.some((re) => re.test(q));
}

const MEDICAL_TERM_PATTERNS = [
  /what\s+(?:is|are|does|do|is)\b/i,
  /\bdefine\b/i,
  /\bmeaning\b/i,
  /\bnedir\b/i,
  /ne\s+demek/i,
  /ne\s+anlama/i,
  /tan[ıi]m[ıi]/i,
  /qu[eé]\s+es/i,
  /qu[eé]\s+significa/i,
  /qu['’]est-ce/i,
  /signifie/i,
  /was\s+ist/i,
  /was\s+bedeutet/i,
  /o\s+que\s+[eé]/i,
  /что\s+такое/i,
  /что\s+значит/i,
  /ما\s+هو/i,
  /ما\s+معنى/i,
  /是什么/,
  /什么意思/,
  /क्या\s+है/,
  /क्या\s+मतलब/,
];

const CLINICAL_TRIAL_PATTERNS = [
  /\bclinical\s+trials?\b/i,
  /\btrials?\b/i,
  /\bstud(?:y|ies)\b/i,
  /\brecruit(?:ing|ment)?\b/i,
  /\benroll(?:ing|ment)?\b/i,
  /\bphase\s*[1-4]\b/i,
  /klinik\s+ara[şs]t[ıi]rma/i,
  /klinik\s+çal[ıi][şs]ma/i,
  /\bçal[ıi][şs]ma(?:lar)?\b/i,
  /\bara[şs]t[ıi]rma(?:lar)?\b/i,
  /临床试验|临床研究/,
  /नैदानिक\s+(?:परीक्षण|ट्रायल)/i,
  /क्लिनिकल\s+(?:परीक्षण|ट्रायल)/i,
  /ensayos?\s+cl[íi]nicos?/i,
  /estudios?\s+cl[íi]nicos?/i,
  /essais?\s+cliniques?/i,
  /[ée]tudes?\s+cliniques?/i,
  /klinische[rn]?\s+stud(?:ie|ien)/i,
  /\bstudien?\b/i,
  /ensaios?\s+cl[íi]nicos?/i,
  /estudos?\s+cl[íi]nicos?/i,
  /клиническ\S*\s+исследован\S*/i,
  /клиническ\S*\s+испытан\S*/i,
  /تجارب?\s+سريري\S*/,
  /دراس\S*\s+سريري\S*/,
];

const COUNTRY_PATTERNS = [
  /\b(?:turkey|t[üu]rkiye|t[üu]rk(?:ish)?|china|chinese|india|indian|spain|spanish|france|french|germany|german|brazil|brazilian|russia|russian|arab|saudi|egypt|usa|united\s+states|america|uk|united\s+kingdom|italy|japan|korea|canada|australia|mexico|netherlands|belgium|poland)\b/i,
  /t[üu]rkiye['’]?de|t[üu]rk[çc]e|çin['’]?de|hindistan|ispanya|fransa|almanya|brezilya|rusya|arap|suudi|m[ıi]s[ıi]r|abd|amerika|birle[şs]ik\s+krall[ıi]k|[ií]talya|japonya|kore|kanada|avustralya|meksika|hollanda|bel[çc]ika|polonya/i,
  /中国|印度|西班牙|法国|德国|巴西|俄罗斯|沙特|埃及|美国|英国|意大利|日本|韩国|加拿大|澳大利亚|墨西哥|荷兰|比利时|波兰/,
  /चीन|भारत|स्पेन|फ़्रांस|जर्मनी|ब्राज़ील|रूस|सऊदी|मिस्र|अमेरिका|ब्रिटेन|इटली|जापान|कोरिया|कनाडा|ऑस्ट्रेलिया|मैक्सिको/,
  /china|india|espa[ñn]a|francia|alemania|brasil|rusia|arabia|egipto|estados\s+unidos|reino\s+unido|italia|jap[oó]n|corea|canad[áa]|australia|m[ée]xico|pa[íi]ses\s+bajos|b[ée]lgica|polonia/i,
  /chine|inde|espagne|france|allemagne|br[ée]sil|russie|arabie|egypte|[ée]tats-unis|royaume-uni|italie|japon|cor[ée]e|canada|australie|mexique|pays-bas|belgique|pologne/i,
  /china|indien|spanien|frankreich|deutschland|brasilien|russland|saudi|ägypten|usa|vereinigte\s+staaten|großbritannien|italien|japan|korea|kanada|australien|mexiko|niederlande|belgien|polen/i,
  /china|índia|espanha|frança|alemanha|brasil|rússia|arábia|egito|estados\s+unidos|reino\s+unido|itália|japão|coreia|canadá|austrália|méxico|países\s+baixos|bélgica|polônia/i,
  /кита\S*|инди\S*|испани\S*|франци\S*|германи\S*|бразили\S*|росси\S*|саудов\S*|егип\S*|сша|соедин[её]нн\S*\s+штат\S*|великобритани\S*|итали\S*|япони\S*|коре\S*|канад\S*|австрали\S*|мексик\S*|нидерланд\S*|бельги\S*|польш\S*/i,
  /الصين|الهند|إسبانيا|فرنسا|ألمانيا|البرازيل|روسيا|السعودية|مصر|الولايات\s+المتحدة|بريطانيا|إيطاليا|اليابان|كوريا|كندا|أستراليا|المكسيك|هولندا|بلجيكا|بولندا/,
];

const RESEARCH_NEWS_PATTERNS = [
  /\b(?:latest|recent|recently|news|update|updates|developments?|breaking|new\s+results?|announcement)\b/i,
  /\b(?:2024|2025|2026|2027)\b/,
  /son\s+gel[ıi][şs]meler/i,
  /g[üu]ncel\s+haber/i,
  /\bhaber(?:ler)?\b/i,
  /\byeni\s+(?:makale|ara[şs]t[ıi]rma|sonu[çc]|geli[şs]me)/i,
  /最新|新闻|进展|更新/,
  /ताज़ा|नवीनतम|समाचार|अपडेट/,
  /[úu]ltimas?\s+noticias?|novedades|actualizaci[oó]n|recientes?/i,
  /derni[èe]res?\s+(?:actualit[ée]s|nouvelles)|actualit[ée]s|r[ée]cent(?:e|es)?/i,
  /neueste|aktuell|nachrichten|neuigkeiten/i,
  /[úu]ltimas?\s+not[íi]cias|novidades|atualiza[çc][ãa]o|recentes?/i,
  /последн\S*\s+новост\S*|новост\S*|обновлен\S*/i,
  /أحدث\s+الأخبار|آخر\s+الأخبار|أخبار|تحديث/,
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
  /\bcuidado\s+diario\b|\bcuidados?\b|\bestre[ñn]imiento\b|\bfisioterapia\b|\bnutrici[oó]n\b|\bsue[ñn]o\b|\brespiraci[oó]n\b|\besteroides?\b|\bejercicio\b/i,
  /\bsoins?\s+quotidiens?\b|\bsoins?\b|\bconstipation\b|\bkin[ée]sith[ée]rapie\b|\bnutrition\b|\bsommeil\b|\brespiration\b|\bst[ée]ro[ïi]des?\b|\bexercice\b/i,
  /\bt[äa]gliche\s+pflege\b|\bpflege\b|\bverstopfung\b|\bphysiotherapie\b|\bern[äa]hrung\b|\bschlaf\b|\batmung\b|\bsteroide?\b|\bbewegung\b|\bsport\b/i,
  /\bcuidado\s+di[áa]rio\b|\bcuidados?\b|\bconstipa[çc][ãa]o\b|\bfisioterapia\b|\bnutri[çc][ãa]o\b|\bsono\b|\brespira[çc][ãa]o\b|\bester[óo]ides?\b|\bexerc[íi]cio\b/i,
  /повседневн\S*\s+уход|уход|запор|физиотерап\S*|питани\S*|сон|дыхан\S*|стероид\S*|упражнен\S*/i,
  /رعاية\s+يومية|رعاية|إمساك|علاج\s+طبيعي|تغذية|نوم|تنفس|منشطات|تمارين/,
];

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
  const matched = [];
  const add = (name) => { if (!matched.includes(name)) matched.push(name); };

  if (exactNct.length > 0) add('exact_nct');
  if (exactDrugs.length > 0) add('exact_drug_treatment');
  if (exactExons.length > 0) add('exon_variant');
  if (matchesAny(EXON_VARIANT_PATTERNS, lower) || isExonToolIntent(query)) add('exon_variant');
  if (isDefinitionQuery(query) || matchesAny(MEDICAL_TERM_PATTERNS, lower)) add('medical_term');
  if (matchesAny(CLINICAL_TRIAL_PATTERNS, lower)) add('clinical_trial_search');
  if (matchesAny(COUNTRY_PATTERNS, lower) && (matched.includes('clinical_trial_search') || /research|trial|study|çalışma|araştırma|研究|试验|परीक्षण|ensayo|estudio|essai|étude|studie|ensaio|estudo|исследован|تجارب|دراس/.test(lower))) {
    add('clinical_trial_search');
    add('country_clinical_research');
  }
  if (matchesAny(RESEARCH_NEWS_PATTERNS, lower)) add('research_news');
  if (matchesAny(GENETIC_TERM_PATTERNS, lower)) add('genetic_term');
  if (matchesAny(DAILY_CARE_PATTERNS, lower)) add('daily_care');
  if (matchesAny(DRUG_TREATMENT_PATTERNS, lower)) add('drug_treatment_search');
  if (matched.length === 0) add('general_duchenne_info');

  let primary = 'general_duchenne_info';
  if (matched.includes('exact_nct')) primary = 'exact_nct';
  else if (matched.includes('exact_drug_treatment')) primary = 'exact_drug_treatment';
  else if (exactExons.length > 0 || matched.includes('exon_variant')) primary = 'exon_variant';
  else if (matched.includes('genetic_term')) primary = 'genetic_term';
  else if (matched.includes('medical_term')) primary = 'medical_term';
  else if (matched.includes('country_clinical_research')) primary = 'country_clinical_research';
  else if (matched.includes('clinical_trial_search')) primary = 'clinical_trial_search';
  else if (matched.includes('research_news')) primary = 'research_news';
  else if (matched.includes('daily_care')) primary = 'daily_care';
  else if (matched.includes('drug_treatment_search')) primary = 'drug_treatment_search';
  return { primary, intents: matched, exact: { nct: exactNct, exons: exactExons, drugs: exactDrugs }, locale };
}
