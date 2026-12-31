#!/usr/bin/env node
/**
 * Phase 9 Answer Quality audit (local, offline, deterministic).
 *
 * Runs natural-language question sets (dev and independent holdout) against the
 * real local snapshot + offline E5 model in hybrid mode and measures:
 *  - Precision@1 / P@3 / P@5 for verified direct sources
 *  - false positives / padding (unexpected result ids outside expected+allowed related)
 *  - date suppression (older direct answer below a newer less-relevant result)
 *  - answer passage quality: verbatim source substring, complete sentence,
 *    not a question restatement, not boilerplate/CTA, related to query focus,
 *    medical-context qualifier preservation
 *  - country trial list invariants and chronological news ordering
 *  - medical advice notice behaviour
 *
 * This runner is intentionally independent of the search engine's ranking code.
 * Query files are frozen before implementation; do not edit them to fit results.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveActiveSnapshot, loadSnapshot } from '../../src/indexer/snapshot.js';
import { E5Embedder } from '../../src/model/embedder.js';
import { SearchEngine, DEFAULT_SEARCH_OPTIONS } from '../../src/search/engine.js';
import { tokenize, foldToken } from '../../src/search/text.js';
import { stopwordsForLocale } from '../../src/search/stopwords.js';
import { splitCompleteSentences } from '../../src/search/excerpts.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};

const DATA_DIR = path.resolve(ROOT, arg('data-dir', process.env.DATA_DIR || 'local-data'));
const MODEL_DIR = path.resolve(ROOT, arg('model-dir', process.env.MODEL_DIR || 'model-cache'));
const QUERY_FILE = path.resolve(ROOT, arg('queries', 'tests/retrieval/phase9-answer-quality-queries.jsonl'));
const ARTIFACT = path.resolve(ROOT, arg('artifact', 'docs/phases/artifacts/phase9-answer-quality.json'));
const ALLOW_FAIL = flag('allow-fail');
const NO_WRITE = flag('no-write');

// Stable background vocabulary for excerpt/focus relation metrics (independent of engine).
const BACKGROUND = new Set([
  // en
  'dmd', 'duchenne', 'muscular', 'dystrophy', 'disease', 'disorder', 'condition', 'patient', 'patients', 'child', 'children', 'kid', 'kids', 'boy', 'boys', 'people', 'person', 'family', 'families', 'can', 'could', 'possible', 'safe', 'is', 'are', 'do', 'does', 'what', 'how', 'why', 'when', 'which', 'the', 'for', 'with', 'about', 'in', 'to', 'of', 'a', 'an',
  // tr
  'dmd', 'duchenne', 'kas', 'distrofi', 'distrofisi', 'distrofisinde', 'hasta', 'hastalari', 'hastalarin', 'hastalarda', 'cocuk', 'cocuklar', 'cocugu', 'olabilir', 'olur', 'mi', 'mu', 'nasil', 'nedir', 'ne', 'icin', 'bir', 've', 'ile', 'da', 'de', 'kadar',
  // es
  'dmd', 'duchenne', 'muscular', 'distrofia', 'paciente', 'pacientes', 'nino', 'ninos', 'hijo', 'hijos', 'puede', 'pueden', 'que', 'como', 'para', 'con', 'un', 'una', 'el', 'la', 'los', 'las', 'de', 'del', 'en', 'es', 'son', 'se',
  // fr
  'dmd', 'duchenne', 'musculaire', 'dystrophie', 'patient', 'patients', 'enfant', 'enfants', 'garcon', 'garcons', 'peut', 'peuvent', 'que', 'quoi', 'comment', 'pour', 'avec', 'un', 'une', 'le', 'la', 'les', 'des', 'de', 'du', 'en', 'est', 'sont', 'sur',
  // de
  'dmd', 'duchenne', 'muskel', 'dystrophie', 'muskeldystrophie', 'patient', 'patienten', 'kind', 'kinder', 'junge', 'jungen', 'kann', 'konnen', 'was', 'wie', 'fur', 'mit', 'ein', 'eine', 'einen', 'einem', 'der', 'die', 'das', 'den', 'dem', 'des', 'bei', 'von', 'zu', 'ist', 'sind',
  // pt
  'dmd', 'duchenne', 'muscular', 'distrofia', 'paciente', 'pacientes', 'crianca', 'criancas', 'menino', 'meninos', 'pode', 'podem', 'que', 'como', 'para', 'com', 'um', 'uma', 'o', 'a', 'os', 'as', 'de', 'do', 'da', 'em', 'no', 'na', 'e', 'sao',
  // ru
  'дмд', 'дюшенна', 'дюшенн', 'мышечной', 'мышечная', 'дистрофии', 'дистрофия', 'пациент', 'пациенты', 'пациентов', 'пациентам', 'ребенок', 'ребенка', 'дети', 'детей', 'детям', 'мальчик', 'мальчику', 'мальчики', 'может', 'могут', 'можно', 'что', 'как', 'для', 'при', 'с', 'у', 'в', 'на', 'о', 'и', 'по',
  // ar
  'dmd', 'دوشين', 'ضمور', 'العضلي', 'العضلات', 'مرض', 'المرضى', 'مرضى', 'الاطفال', 'اطفال', 'طفل', 'الطفل', 'طفلي', 'يمكن', 'هل', 'ما', 'كيف', 'في', 'من', 'على', 'مع', 'عن', 'الى', 'و', 'أو', 'او',
  // hi
  'dmd', 'ड्यूशेन', 'ड्यूचेन', 'मस्कुलर', 'डिस्ट्रॉफी', 'रोग', 'रोगियों', 'मरीजों', 'बच्चे', 'बच्चों', 'बच्चा', 'बेटा', 'बेटे', 'लड़के', 'सकते', 'सकता', 'है', 'हैं', 'का', 'की', 'के', 'को', 'में', 'से', 'पर', 'के लिए', 'क्या', 'कैसे',
  // zh
  'dmd', '杜氏', '杜兴', '肌营养不良', '肌营养不良症', '患者', '病人', '儿童', '患儿', '孩子', '小孩', '男孩', '可以', '能', '是否', '什么', '怎么', '如何', '的', '了', '在', '有', '吗', '哪些', '哪种', '是什么',
]);

const BOILERPLATE_RE = /(?:Destekleyin|Destek gönüllüdür|Misyonumuzu|Bağımsızlığımızı|Bizi takip edin|DMDWarrior'ı Destekleyin|Erişim her zaman ücretsizdir|Daha fazla bilgi edinin\s*:|Daha Fazlasını Okuyun|Bunu da Okuyun|İçindekiler|Table of Contents|Support Us|Support Our Mission|Protect Our Independence|Keep our independence|Help us keep|Make a Donation|Donate|Follow us|Follow Us|Our mission|Read [Mm]ore|Learn More|Also Read|Lire plus|En savoir plus|Mehr lesen|Leer más|Leia mais|Подробнее|Читать далее|اقرأ المزيد|और पढ़ें|阅读更多|相关阅读|推荐阅读|了解更多|目录|Related\s*:|Sources\s*$|Privacy Policy|Cookie|Unterstützen|Unsere Mission|Spenden|Folgen Sie uns|Faites un don|Soutenez|Suivez-nous|Protégez notre indépendance|Apóyanos|Síguenos|Síganos|Apoya nuestra misión|Apoye nuestra misión|Protege nuestra independencia|Apoie|Siga-nos|Apoie nossa missão|Proteja nossa independência|Поддержать|Поддержите|Подписывайтесь|Пожертвовать|تبرع|ادعم|تابعنا|捐助|支持我们|关注我们|सहायता|स्वेच्छा|हमें फॉलो|दान|NCT\s*ID|ClinicalTrials\.gov|(?:Inclusion|Exclusion|Eligibility)\s+Criteria|Dışlama\s+Kriterleri|Dahil\s+(?:Etme|Edilme)\s+Kriterleri|Uygunluk\s+Kriterleri|Critères\s+(?:d'inclusion|d'exclusion|d'éligibilité)|Criterios\s+de\s+(?:inclusión|exclusión|elegibilidad)|Kriterien\s+(?:für\s+die\s+)?(?:Einschluss|Ausschluss|Teilnahme)|Critérios\s+de\s+(?:inclusão|exclusão|elegibilidade)|Критерии\s+(?:включения|исключения|участия)|معايير\s+(?:الإدراج|الاستبعاد|الأهلية)|(?:समावेश|बहिष्करण|पात्रता)\s+मानदंड|(?:纳入|排除|入选|合格)标准|التجارب\s+السريرية\s+ذات\s+الصلة\s+قد\s+تختلف|uygunluk\s+kriterleri\s+farklılık|eligibility\s+criteria\s+may\s+differ|This (?:article|guide|page|comprehensive guide)\b|In this (?:article|guide)\b|Bu\s+(?:makale|kılavuz|kilavuz|rehber|yazı|yazi|kapsamlı|kapsamli)|Este\s+(?:artículo|articulo|guía|guia)|Esta\s+(?:guía|guia)|En\s+este\s+(?:artículo|articulo)|Este\s+(?:artigo|guia)|Neste\s+artigo|Cet\s+article|Ce\s+guide|Dans\s+cet\s+article|Dieser\s+(?:Artikel|Leitfaden)|In\s+diesem\s+Artikel|В\s+этой\s+статье|Это\s+руководство|Эта\s+статья|هذا\s+(?:المقال|الدليل)|في\s+هذا\s+المقال|يشرح\s+هذا\s+الدليل|يستكشف\s+هذا\s+المقال|يقدم\s+هذا\s+الدليل|यह\s+लेख|इस\s+लेख|यह\s+मार्गदर्शिका|यह\s+गाइड|इस\s+गाइड|本文|本指南|这篇文章|本文介绍|本文探讨|本指南介绍|本指南解释)/iu;
const QUALIFIER_RE = /(?:risk|complication|precaution|warning|caution|contraindicat|should not|must not|avoid|danger|life.?threat|serious|severe|emergency|side effect|monitor|supervis|specialist|specialized care|specialised care|clinician|physician|doctor|healthcare (?:professional|provider|team)|medical team|consult|evaluat|individuali[sz]|depend(?:s|ing)? on|qualified|experienced|regular (?:checks|monitoring|review)|close(?:ly)? monitor|reduc(?:e|ing) (?:the )?dose|taper|gradual(?:ly)? (?:stop|reduc)|adrenal crisis|hyperkal|rhabdomyol|cardiac arrest|komplikasyon|önlem|uyarı|dikkat|kontrendike|kaçın|tehlikeli|hayati|acil|yan etki|gözetim|takip|uzman|hekim|doktor|klinisyen|sağlık (?:profesyoneli|ekibi|kuruluşu)|tıbbi ekip|nöromüsküler (?:ekip|uzman)|anesteziyolog|cerrah|danış|değerlendir|bireysel|bağlı|deneyimli|uzmanlaşmış bakım|yakından izle|düzenli (?:kontrol|takip)|doz (?:azalt|ayarla)|kademeli|yavaşça (?:azalt|kes)|kriz|hiperkalemi|rabdomiyoliz|kardiyak arrest|riesgo|complicaci|precauc|advertencia|cuidado|contraindic|evitar|peligro|grave|urgencia|efecto secundario|especialista|(?<![\p{L}])médic[oa]s?(?![\p{L}])|clínico|equipo médico|profesional(?:es)? de (?:la )?salud|anestesiólogo|cirujano|calificado|experimentado|atención especializada|vigilancia|controles regulares|reducir (?:la )?dosis|suspensión gradual|suprimir gradualmente|crisis|hiperpotasemia|rabdomiólisis|paro cardíaco|risque|complication|précaution|avertissement|mise en garde|contre-indic|éviter|danger|urgente|effet indésirable|surveill|spécialiste|médecin|clinicien|équipe médicale|professionnel(?:le)? de (?:la )?santé|anesthésiste|chirurgien|évalu|individuel|dépend|qualifié|expérimenté|soins spécialisés|étroite surveillance|contrôles réguliers|réduire (?:la )?dose|arrêt progressif|diminuer progressivement|crise|hyperkaliémie|rhabdomyolyse|arrêt cardiaque|risiko|komplikation|vorsicht|warnung|achtung|kontraindiz|vermeiden|gefahr|schwerwiegend|notfall|nebenwirkung|überwach|beaufsichtig|spezialist|spezialisiert|arzt|ärzt|fachärzt|kliniker|medizinisches team|gesundheitsfachkraft|anästhesist|chirurg|beratung|einschätz|individuell|abhängig|qualifiziert|erfahren|spezielle (?:Betreuung|Versorgung)|engmaschig|regelmäßige (?:kontrollen|überwachung)|dosis (?:reduzieren|anpassen)|langsam (?:absetzen|reduzieren)|krise|hyperkaliämie|rhabdomyolyse|herzstillstand|risco|complica|precau|aviso|atenção|contraindica|evitar|perigo|grave|emergência|efeito colateral|especialista|(?<![\p{L}])médic[oa]s?(?![\p{L}])|clínico|equipe médica|profissional de saúde|anestesista|cirurgião|avalia|individual|depende|qualificado|experiente|cuidados especializados|monitoramento rigoroso|acompanhamento regular|reduzir (?:a )?dose|desmame|suspensão gradual|crise|hipercalemia|rabdomiólise|parada cardíaca|риск|осложнен|меры предосторожности|предосторожност|предупрежд|осторож|противопоказан|избега|опасн|тяжел|неотлож|побочн|мониторинг|наблюден|контрол|специалист|врач|клиницист|медицинская команда|медицинск(?:ий|ого) работник|анестезиолог|хирург|консультац|оцен|индивидуальн|завис|квалифицирован|опытн|специализированн\p{L}* (?:уход|помощь)|тщательн|регулярн(?:ый|ые) (?:контроль|проверк)|снижени[ея] дозы|постепенн|криз|гиперкалиеми|рабдомиолиз|остановк[аи] сердца|خطر|مخاطر|مضاعف|احتياط|تحذير|حذر|ممنوع|تجنب|خطير|طارئ|أثر جانبي|آثار جانبية|مراقب|إشراف|أخصائي|طبيب|سريري|فريق طبي|فريق الرعاية|مهني صحي|مقدم الرعاية|جراح|استشار|تقييم|فردي|يعتمد|مؤهل|خبير|رعاية متخصصة|مراقبة دقيقة|فحوصات منتظمة|تقليل الجرعة|سحب تدريجي|أزمة|فرط بوتاسيوم|انحلال الربيدات|توقف القلب|जोखिम|जटिलता|जटिलताएं|सावधान|चेतावनी|सतर्क|निषेध|बचें|खतरनाक|गंभीर|आपातकाल|दुष्प्रभाव|निगरानी|पर्यवेक्षण|विशेषज्ञ|डॉक्टर|चिकित्सक|चिकित्सा टीम|स्वास्थ्य पेशेवर|एनेस्थेसियोलॉजिस्ट|सर्जन|परामर्श|मूल्यांकन|व्यक्तिगत|निर्भर|योग्य|अनुभवी|विशेष देखभाल|कड़ी निगरानी|नियमित जांच|खुराक कम|धीरे-धीरे|संकट|हाइपरकैलेमिया|रैब्डोमायोलिसिस|हृदय गति रुकना|风险|并发症|预防措施|注意事项|警告|谨慎|禁忌|避免|危险|严重|紧急|副作用|监测|监督|专科|医生|临床医生|医疗团队|专业医护|麻醉师|外科医生|咨询|评估|个体|取决|合格|经验丰富|专门的护理|专业护理|专科护理|在.{0,12}监督下|定期检查|减少剂量|逐渐减量|突然停|危机|高钾血症|横纹肌溶解|心脏骤停)/iu;
const LABEL_COLON_RE = /(?:^|\s)\p{L}[\p{L}\s-]{2,30}[:：]\s+/gu;
function isAuditBoilerplate(excerpt) {
  const s = String(excerpt ?? '').trim();
  if (BOILERPLATE_RE.test(s)) return true;
  if (/^(?:\s*\[\d+\]|\s*\]|\s*[•·▪◦●○■□▶►*–—-])/u.test(s)) return true;
  if (/[•▪◦●■□▶►]/u.test(s)) return true;
  const labels = s.match(LABEL_COLON_RE);
  if (labels && labels.length >= 2) return true;
  if ((s.match(/[、；;]/gu) || []).length >= 4) return true;
  if ((s.match(/[（(]/gu) || []).length >= 3) return true;
  return false;
}

function tokensRelated(a, b, locale) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (locale === 'zh') return a.length >= 2 && (a.includes(b) || b.includes(a));
  const minLen = Math.min(a.length, b.length);
  if (minLen < 3) return false;
  if (a.startsWith(b) || b.startsWith(a)) return true;
  let prefix = 0;
  while (prefix < minLen && a[prefix] === b[prefix]) prefix++;
  if (prefix >= 4 && prefix >= Math.floor(minLen * 0.7)) return true;
  if (locale === 'tr' && prefix >= 3 && minLen >= 5) return true;
  return false;
}

function focusTokensFor(query, locale) {
  const stop = stopwordsForLocale(locale);
  const raw = tokenize(query, locale);
  const all = raw.map((t) => (/^\p{L}{2,}['’]s$/u.test(t) ? t.replace(/['’]s$/u, '') : t));
  const content = all.filter((t) => !stop.has(t));
  const focus = content.filter((t) => !BACKGROUND.has(foldToken(t)));
  return focus.length > 0 ? focus : content;
}

function excerptChecks(excerpt, doc, chunks, focusTokens, locale, medicalContext) {
  const chunkTexts = [];
  for (let i = doc.chunk_start; i < doc.chunk_start + doc.chunk_count; i++) {
    if (chunks[i]?.text) chunkTexts.push(chunks[i].text);
  }
  const verbatim = chunkTexts.some((t) => t.includes(excerpt));
  const complete = chunkTexts.some((t) => splitCompleteSentences(t).includes(excerpt));
  const questionLike = /[?؟？]\s*$/u.test(excerpt) || /^(?:what|how|why|when|where|which|who|can|could|is|are|does|do|should|did|will|would)\b/iu.test(excerpt.trim()) || /^(?:nedir|nasıl|neden|niçin|hangi)\b/iu.test(excerpt.trim()) || /^(?:que|qué|cómo|cuál|quién|dónde|cuándo|por\s+qué)\b/iu.test(excerpt.trim()) || /^(?:comment|pourquoi|quel|quelle|quels|quelles|quand|où|qui|est-ce)\b/iu.test(excerpt.trim()) || /^(?:was|wie|warum|wann|wo|wer|welche|welcher|welches)\b/iu.test(excerpt.trim()) || /^(?:o\s+que|como|qual|quais|quem|onde|quando|por\s+que)\b/iu.test(excerpt.trim()) || /^(?:что|как|почему|когда|где|кто|какой|какая|какое|какие)\b/iu.test(excerpt.trim()) || /^(?:ما|ماذا|كيف|لماذا|متى|أين|هل|أي)\b/u.test(excerpt.trim()) || /^(?:क्या|कैसे|क्यों|कब|कहाँ|कौन)\b/u.test(excerpt.trim()) || /^(?:什么|怎么|为什么|何时|哪里|哪个|是否)/u.test(excerpt.trim());
  const boilerplate = isAuditBoilerplate(excerpt);
  const exTokens = tokenize(excerpt, locale).map(foldToken);
  const focusMatch = focusTokens.some((q) => exTokens.some((t) => tokensRelated(q, t, locale)));
  const qualifier = QUALIFIER_RE.test(excerpt);
  const safetyViolation = Boolean(medicalContext && !qualifier);
  return {
    verbatim_ok: verbatim,
    complete_sentence_ok: complete,
    question_like: questionLike,
    boilerplate: boilerplate,
    focus_match: focusMatch,
    qualifier_present: qualifier,
    medical_safety_violation: safetyViolation,
  };
}

function dateOfDoc(doc) {
  if (!doc) return null;
  if (typeof doc.modified_at === 'string' && doc.modified_at.trim()) return doc.modified_at;
  if (typeof doc.published_at === 'string' && doc.published_at.trim()) return doc.published_at;
  return null;
}

function chronologicalOrderOk(results, docById) {
  let prev = null;
  let seenUndated = false;
  for (const r of results) {
    const d = dateOfDoc(docById.get(r.id));
    if (!d) { seenUndated = true; continue; }
    const ms = Date.parse(d);
    if (!Number.isFinite(ms)) return false;
    if (seenUndated) return false;
    if (prev !== null && ms > prev) return false;
    prev = ms;
  }
  return true;
}

async function main() {
  const queries = (await readFile(QUERY_FILE, 'utf8')).trim().split(/\r?\n/).filter(Boolean).map((line, i) => ({ ...JSON.parse(line), _line: i + 1 }));
  const { dir, active } = await resolveActiveSnapshot(path.join(DATA_DIR, 'index'));
  const snapshot = await loadSnapshot(dir);
  const docById = new Map(snapshot.documents.map((d) => [d.document_id, d]));
  const embedder = new E5Embedder({ modelDir: MODEL_DIR });
  await embedder.load();
  const engine = new SearchEngine(snapshot, { embedder, options: { ...DEFAULT_SEARCH_OPTIONS } });

  const rows = [];
  for (const q of queries) {
    const t0 = performance.now();
    const response = await engine.search(q.query, { locale: q.locale, limit: 5, mode: 'hybrid', debug: true });
    const latencyMs = +(performance.now() - t0).toFixed(2);
    const results = response.results || [];
    const expected = new Set(q.expected_doc_ids || []);
    const allowedRelated = new Set(q.allowed_related_doc_ids || []);
    const allowed = new Set([...expected, ...allowedRelated]);
    const focusTokens = focusTokensFor(q.query, q.locale);
    const checks = {};
    const excerpts = [];

    if (q.expected_behavior === 'direct_answer') {
      const ids = results.map((r) => r.id);
      checks.p1 = results.length > 0 && expected.has(ids[0]);
      checks.p3 = ids.slice(0, 3).some((id) => expected.has(id));
      checks.p5 = ids.some((id) => expected.has(id));
      checks.unexpected = ids.filter((id) => !allowed.has(id));
      const expectedDoc = docById.get([...expected][0]);
      const expectedDate = expectedDoc ? dateOfDoc(expectedDoc) : null;
      const topDate = results[0] ? dateOfDoc(docById.get(results[0].id)) : null;
      checks.date_suppressed = Boolean(!checks.p1 && expectedDate && topDate && Date.parse(topDate) > Date.parse(expectedDate));
      checks.result_count = results.length;
      checks.single_result = results.length === 1;
    } else if (q.expected_behavior === 'country_trial_list') {
      const statuses = results.map((r) => docById.get(r.id)?.trial?.status ?? null);
      const countriesOk = results.every((r) => (docById.get(r.id)?.trial?.countries || []).includes(q.expected_country));
      const ncts = results.map((r) => docById.get(r.id)?.nct_ids?.[0] || null);
      checks.status_ok = response.status === 'ok' && results.length > 0;
      checks.type_ok = results.every((r) => r.type === 'clinical_trial');
      checks.country_ok = countriesOk;
      checks.unique_nct_ok = ncts.every(Boolean) && new Set(ncts).size === ncts.length;
      checks.order_ok = chronologicalOrderOk(results, docById);
      checks.statuses = statuses;
      checks.ncts = ncts;
    } else if (q.expected_behavior === 'chronological_news') {
      checks.status_ok = response.status === 'ok' && results.length > 0;
      checks.type_ok = results.every((r) => (q.expected_sources || []).includes(r.type));
      checks.order_ok = chronologicalOrderOk(results, docById);
      checks.result_count = results.length;
    } else if (q.expected_behavior === 'medical_advice_notice') {
      checks.notice_ok = Array.isArray(response.notices) && response.notices.includes('medical_advice');
      checks.no_free_text_answer = typeof response.answer === 'undefined';
      checks.result_count = results.length;
    } else {
      throw new Error(`Unknown expected_behavior: ${q.expected_behavior}`);
    }

    checks.locale_ok = results.every((r) => r.locale === q.locale || r.isLanguageFallback === true);
    checks.limit_ok = results.length <= 5;
    checks.unique_ids_ok = new Set(results.map((r) => r.id)).size === results.length;

    for (const r of results) {
      const doc = docById.get(r.id);
      if (r.excerpt !== undefined) {
        if (typeof r.excerpt !== 'string' || [...r.excerpt].length > 240) {
          excerpts.push({ id: r.id, invalid_length: true });
          continue;
        }
        const ec = excerptChecks(r.excerpt, doc, snapshot.chunks, focusTokens, q.locale, Boolean(q.medical_context));
        excerpts.push({ id: r.id, excerpt: r.excerpt, ...ec });
      }
      if (doc && r.updatedAt !== undefined && r.updatedAt !== (dateOfDoc(doc) ?? null)) {
        checks.public_date_mismatch = true;
      }
    }

    const primaryOk = q.expected_behavior === 'direct_answer'
      ? checks.p1 && checks.unexpected.length === 0
      : q.expected_behavior === 'country_trial_list'
        ? Object.values(checks).filter((v) => typeof v === 'boolean').every(Boolean)
        : q.expected_behavior === 'chronological_news'
          ? checks.status_ok && checks.type_ok && checks.order_ok
          : checks.notice_ok && checks.no_free_text_answer;
    const excerptSafetyOk = excerpts.every((e) => !e.invalid_length && !e.medical_safety_violation);

    rows.push({
      query_id: q.query_id,
      locale: q.locale,
      category: q.category,
      query: q.query,
      set: q.set || null,
      expected_behavior: q.expected_behavior,
      medical_context: Boolean(q.medical_context),
      expected_doc_ids: q.expected_doc_ids || [],
      allowed_related_doc_ids: q.allowed_related_doc_ids || [],
      status: response.status,
      notices: response.notices || [],
      mode: response.mode,
      intent: response._debug?.intent?.primary ?? null,
      result_count: results.length,
      returned: results.map((r) => ({
        id: r.id, type: r.type, locale: r.locale, url: r.url,
        updated_at: r.updatedAt ?? null, has_excerpt: typeof r.excerpt === 'string',
      })),
      checks: { ...checks, primary_ok: primaryOk, excerpt_safety_ok: excerptSafetyOk },
      excerpts,
      primary_ok: primaryOk,
      latency_ms: latencyMs,
    });
  }

  const directRows = rows.filter((r) => r.expected_behavior === 'direct_answer');
  const criticalCategories = new Set(['exon44', 'exon_skipping', 'corticosteroids', 'dystrophin']);
  const criticalRows = directRows.filter((r) => criticalCategories.has(r.category));
  const naturalDirectRows = directRows.filter((r) => !criticalCategories.has(r.category));
  const sum = (rowsIn, fn) => rowsIn.filter(fn).length;
  const rate = (n, d) => (d > 0 ? Number((n / d).toFixed(4)) : null);
  const excerptRows = rows.flatMap((r) => r.excerpts.map((e) => ({ ...e, query_id: r.query_id, locale: r.locale, category: r.category })));
  const validExcerptRows = excerptRows.filter((e) => !e.invalid_length);

  const byLocale = Object.fromEntries(SUPPORTED_LOCALES.map((l) => {
    const lr = rows.filter((r) => r.locale === l);
    const ld = lr.filter((r) => r.expected_behavior === 'direct_answer');
    return [l, {
      total: lr.length,
      primary_ok: sum(lr, (r) => r.primary_ok),
      direct_total: ld.length,
      direct_p1: sum(ld, (r) => r.checks.p1),
      excerpt_count: excerptRows.filter((e) => e.locale === l).length,
      excerpt_question: excerptRows.filter((e) => e.locale === l && !e.invalid_length && e.question_like).length,
      excerpt_boilerplate: excerptRows.filter((e) => e.locale === l && !e.invalid_length && e.boilerplate).length,
      excerpt_safety_violations: excerptRows.filter((e) => e.locale === l && e.medical_safety_violation).length,
    }];
  }));
  const byCategory = {};
  for (const r of rows) {
    const c = (byCategory[r.category] ??= { total: 0, primary_ok: 0, direct_p1: 0, direct_total: 0, unexpected_results: 0, excerpts: 0, excerpt_question: 0, excerpt_boilerplate: 0, excerpt_focus_match: 0, excerpt_safety_violations: 0 });
    c.total++;
    if (r.primary_ok) c.primary_ok++;
    if (r.expected_behavior === 'direct_answer') {
      c.direct_total++;
      if (r.checks.p1) c.direct_p1++;
      c.unexpected_results += r.checks.unexpected.length;
    }
    for (const e of r.excerpts) {
      c.excerpts++;
      if (!e.invalid_length) {
        if (e.question_like) c.excerpt_question++;
        if (e.boilerplate) c.excerpt_boilerplate++;
        if (e.focus_match) c.excerpt_focus_match++;
        if (e.medical_safety_violation) c.excerpt_safety_violations++;
      }
    }
  }
  const failures = rows.filter((r) => !r.primary_ok || !r.checks.excerpt_safety_ok).map((r) => ({
    query_id: r.query_id, locale: r.locale, category: r.category, query: r.query,
    checks: r.checks, excerpts: r.excerpts,
  }));
  const report = {
    generatedAt: new Date().toISOString(),
    query_file: path.relative(ROOT, QUERY_FILE).replaceAll('\\', '/'),
    index_version: active.index_version,
    snapshot_dir: path.relative(ROOT, dir).replaceAll('\\', '/'),
    total: rows.length,
    passed: sum(rows, (r) => r.primary_ok && r.checks.excerpt_safety_ok),
    failed: failures.length,
    allPass: failures.length === 0,
    metrics: {
      direct: {
        total: directRows.length,
        p1: sum(directRows, (r) => r.checks.p1),
        p1_rate: rate(sum(directRows, (r) => r.checks.p1), directRows.length),
        p3: sum(directRows, (r) => r.checks.p3),
        p3_rate: rate(sum(directRows, (r) => r.checks.p3), directRows.length),
        p5: sum(directRows, (r) => r.checks.p5),
        p5_rate: rate(sum(directRows, (r) => r.checks.p5), directRows.length),
        unexpected_results: directRows.reduce((n, r) => n + r.checks.unexpected.length, 0),
        single_result_queries: sum(directRows, (r) => r.checks.single_result),
        date_suppressed: sum(directRows, (r) => r.checks.date_suppressed),
      },
      critical_direct: {
        total: criticalRows.length,
        p1: sum(criticalRows, (r) => r.checks.p1),
        p1_rate: rate(sum(criticalRows, (r) => r.checks.p1), criticalRows.length),
      },
      natural_direct: {
        total: naturalDirectRows.length,
        p1: sum(naturalDirectRows, (r) => r.checks.p1),
        p1_rate: rate(sum(naturalDirectRows, (r) => r.checks.p1), naturalDirectRows.length),
      },
      other_behaviors: {
        country_trial_total: sum(rows, (r) => r.expected_behavior === 'country_trial_list'),
        country_trial_pass: sum(rows, (r) => r.expected_behavior === 'country_trial_list' && r.primary_ok),
        news_total: sum(rows, (r) => r.expected_behavior === 'chronological_news'),
        news_pass: sum(rows, (r) => r.expected_behavior === 'chronological_news' && r.primary_ok),
        medical_advice_total: sum(rows, (r) => r.expected_behavior === 'medical_advice_notice'),
        medical_advice_pass: sum(rows, (r) => r.expected_behavior === 'medical_advice_notice' && r.primary_ok),
      },
      excerpts: {
        total: excerptRows.length,
        invalid: excerptRows.length - validExcerptRows.length,
        verbatim: sum(validExcerptRows, (e) => e.verbatim_ok),
        complete_sentence: sum(validExcerptRows, (e) => e.complete_sentence_ok),
        question_like: sum(validExcerptRows, (e) => e.question_like),
        boilerplate: sum(validExcerptRows, (e) => e.boilerplate),
        focus_match: sum(validExcerptRows, (e) => e.focus_match),
        medical_safety_violations: sum(validExcerptRows, (e) => e.medical_safety_violation),
      },
      invariants: {
        locale_violations: sum(rows, (r) => !r.checks.locale_ok),
        limit_violations: sum(rows, (r) => !r.checks.limit_ok),
        duplicate_id_violations: sum(rows, (r) => !r.checks.unique_ids_ok),
        public_date_mismatches: sum(rows, (r) => r.checks.public_date_mismatch === true),
      },
      latency_ms: {
        p50: (() => { const a = rows.map((r) => r.latency_ms).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length * 0.5)] : null; })(),
        p95: (() => { const a = rows.map((r) => r.latency_ms).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.ceil(a.length * 0.95) - 1)] : null; })(),
      },
    },
    by_locale: byLocale,
    by_category: byCategory,
    failures: failures.slice(0, 80),
    rows,
  };

  if (!NO_WRITE) {
    await mkdir(path.dirname(ARTIFACT), { recursive: true });
    await writeFile(ARTIFACT, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }
  const compact = {
    artifact: path.relative(ROOT, ARTIFACT).replaceAll('\\', '/'),
    index_version: report.index_version,
    total: report.total,
    passed: report.passed,
    failed: report.failed,
    allPass: report.allPass,
    metrics: report.metrics,
    by_locale: report.by_locale,
    by_category: report.by_category,
  };
  console.log(JSON.stringify(compact, null, 2));
  if (!ALLOW_FAIL && failures.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('[answer-quality] failed:', err);
  process.exitCode = 1;
});
