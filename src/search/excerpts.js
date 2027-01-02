/**
 * Safe source excerpt / answer passage selection (Phase 9 answer quality).
 * - Uses only published chunk text; never synthesizes or rewrites text.
 * - Returns one complete verbatim sentence (<= 240 code points) or null.
 * - Scans all chunks of a document (not only the cosine-best chunk).
 * - Rejects question restatements, CTA/footer/meta/trial-admin boilerplate,
 *   headings and list fragments; preserves negations/qualifiers by keeping
 *   whole sentences.
 * - For medical-context queries, requires substantive safety/precaution/risk
 *   context in the sentence itself (not merely a modal/conditional word). For
 *   definition queries it additionally requires a definitional sentence;
 *   otherwise returns null so the UI can direct to the source.
 */
import { open } from 'node:fs/promises';
import {
  lightStem,
  scoreFocusTokens,
  tokenizeForEvidence,
  tokensRelated,
} from './query-focus.js';
import { foldText, foldToken } from './text.js';

export const EXCERPT_MAX_CODE_POINTS = 240;

const SENTENCE_SPLIT_RE = /[^.!?。！？؟।॥\n]+(?:[.!?。！？؟।॥]+|$)/gu;
const SENTENCE_END_RE = /[.!?。！？؟।॥]["'”’»)\]]*\s*$/u;

// Support/follow/donate/read-more/navigation/footer calls to action.
export const CTA_SENTENCE_RE = /(Share via WhatsApp|Compartir por WhatsApp|Compartilhar pelo WhatsApp|Partager sur WhatsApp|Über WhatsApp teilen|WhatsApp ile Paylaş|WhatsApp पर साझा करें|通过 WhatsApp 分享|Поделиться в WhatsApp|المشاركة عبر واتساب|Destekleyin|Destek gönüllüdür|Misyonumuzu|Bağımsızlığımızı|Bizi takip edin|DMDWarrior'ı Destekleyin|Erişim her zaman ücretsizdir|Daha fazla bilgi edinin\s*:|Daha Fazlasını Okuyun|Bunu da Okuyun|İçindekiler|Table of Contents|Support Us|Support Our Mission|Support DMDWarrior|Protect Our Independence|Keep our independence|Help us keep|Make a Donation|Donate now|Donate\b|Follow Us|Follow us|Our mission|Read [Mm]ore|Learn More|Also Read|Lire plus|En savoir plus|Mehr lesen|Leer más|Leia mais|Подробнее|Читать далее|اقرأ المزيد|और पढ़ें|阅读更多|相关阅读|推荐阅读|了解更多|目录|Related\s*:|Privacy Policy|Cookie|Bizi takip|Unterstützen|Unsere Mission|Spenden|Folgen Sie uns|Faites un don|Soutenez|Suivez-nous|Protégez notre indépendance|Apóyanos|Síguenos|Síganos|Apoya nuestra misión|Apoye nuestra misión|Protege nuestra independencia|Apoie|Siga-nos|Apoie nossa missão|Proteja nossa independência|Поддержать|Поддержите|Подписывайтесь|Пожертвовать|تبرع|ادعم|تابعنا|捐助|支持我们|关注我们|सहायता|स्वेच्छा|स्वैच्छिक|हमें फॉलो|दान)/iu;

// Meta descriptions that summarize the page instead of answering the question.
export const META_SUMMARY_RE = /(This (?:article|guide|page|comprehensive guide)\b|In this (?:article|guide)\b|Bu\s+(?:makale|kılavuz|kilavuz|rehber|yazı|yazi|kapsamlı|kapsamli)|Este\s+(?:artículo|articulo|guía|guia)|Esta\s+(?:guía|guia)|En\s+este\s+(?:artículo|articulo)|Este\s+(?:artigo|guia)|Neste\s+artigo|Cet\s+article|Ce\s+guide|Dans\s+cet\s+article|Dieser\s+(?:Artikel|Leitfaden)|In\s+diesem\s+Artikel|В\s+этой\s+статье|Это\s+руководство|Эта\s+статья|هذا\s+(?:المقال|الدليل)|في\s+هذا\s+المقال|يشرح\s+هذا\s+الدليل|يستكشف\s+هذا\s+المقال|يقدم\s+هذا\s+الدليل|यह\s+लेख|इस\s+लेख|यह\s+मार्गदर्शिका|यह\s+गाइड|इस\s+गाइड|本文|本指南|这篇文章|本文介绍|本文探讨|本指南介绍|本指南解释)/iu;

// Raw trial-administration lines (eligibility/exclusion/NCT identifiers).
const TRIAL_ADMIN_RE = /(?:NCT\s*ID|ClinicalTrials\.gov|(?:Inclusion|Exclusion|Eligibility)\s+Criteria|Dışlama\s+Kriterleri|Dahil\s+(?:Etme|Edilme)\s+Kriterleri|Uygunluk\s+Kriterleri|Critères\s+(?:d'inclusion|d'exclusion|d'éligibilité)|Criterios\s+de\s+(?:inclusión|exclusión|elegibilidad)|Kriterien\s+(?:für\s+die\s+)?(?:Einschluss|Ausschluss|Teilnahme)|Critérios\s+de\s+(?:inclusão|exclusão|elegibilidade)|Критерии\s+(?:включения|исключения|участия)|معايير\s+(?:الإدراج|الاستبعاد|الأهلية)|(?:समावेश|बहिष्करण|पात्रता)\s+मानदंड|(?:纳入|排除|入选|合格)标准|معايير\s+الأهلية|الأهلية\s+للدراسات|التجارب\s+السريرية\s+ذات\s+الصلة\s+قد\s+تختلف|uygunluk\s+kriterleri\s+farklılık|eligibility\s+criteria\s+may\s+differ)/iu;

// Heading/list fragments that should not be shown as an answer sentence.
const LEADING_FRAGMENT_RE = /^(?:\s*\[\d+\]|\s*\]|\s*[•·▪◦●○■□▶►*–—-])/u;
const INLINE_BULLET_RE = /[•▪◦●■□▶►]/u;
const LABEL_COLON_RE = /(?:^|\s)\p{L}[\p{L}\s-]{2,30}[:：]\s+/gu;

// Substantive safety/precaution/risk context. Deliberately excludes bare
// conditionals/modals ("if", "when", "may", "can", "under", "before", "not")
// and topic words ("anesthesia", "surgery", "medication") so merely mentioning
// the medical topic does not satisfy the safety requirement.
const STRONG_SAFETY_RE = /(?:risk|complication|precaution|warning|caution|contraindicat|should not|must not|avoid|danger|life.?threat|serious|severe|emergency|side effect|monitor|supervis|specialist|specialized care|specialised care|clinician|physician|doctor|healthcare (?:professional|provider|team)|medical team|consult|evaluat|individuali[sz]|depend(?:s|ing)? on|qualified|experienced|regular (?:checks|monitoring|review)|close(?:ly)? monitor|reduc(?:e|ing) (?:the )?dose|taper|gradual(?:ly)? (?:stop|reduc)|adrenal crisis|hyperkal|rhabdomyol|cardiac arrest|respiratory arrest|risk|komplikasyon|önlem|uyarı|dikkat|kontrendike|kaçın|tehlikeli|hayati|acil|yan etki|gözetim|takip|uzman|hekim|doktor|klinisyen|sağlık (?:profesyoneli|ekibi|kuruluşu)|tıbbi ekip|nöromüsküler (?:ekip|uzman)|anesteziyolog|cerrah|danış|değerlendir|bireysel|bağlı|deneyimli|uzmanlaşmış bakım|yakından izle|düzenli (?:kontrol|takip)|doz (?:azalt|ayarla)|kademeli|yavaşça (?:azalt|kes)|kriz|hiperkalemi|rabdomiyoliz|kardiyak arrest|riesgo|complicaci|precauc|advertencia|cuidado|contraindic|evitar|peligro|grave|urgencia|efecto secundario|monitor|supervis|especialista|(?<![\p{L}])médic[oa]s?(?![\p{L}])|clínico|equipo médico|profesional(?:es)? de (?:la )?salud|anestesiólogo|cirujano|consult|evalu|individual|depende|calificado|experimentado|atención especializada|vigilancia|controles regulares|reducir (?:la )?dosis|suspensión gradual|suprimir gradualmente|crisis|hiperpotasemia|rabdomiólisis|paro cardíaco|risque|complication|précaution|avertissement|mise en garde|contre-indic|éviter|danger|urgente|effet indésirable|surveill|spécialiste|médecin|clinicien|équipe médicale|professionnel(?:le)? de (?:la )?santé|anesthésiste|chirurgien|consult|évalu|individuel|dépend|qualifié|expérimenté|soins spécialisés|étroite surveillance|contrôles réguliers|réduire (?:la )?dose|arrêt progressif|diminuer progressivement|crise|hyperkaliémie|rhabdomyolyse|arrêt cardiaque|risiko|komplikation|vorsicht|warnung|achtung|kontraindiz|vermeiden|gefahr|schwerwiegend|notfall|nebenwirkung|überwach|beaufsichtig|spezialist|spezialisiert|arzt|ärzt|fachärzt|kliniker|medizinisches team|gesundheitsfachkraft|anästhesist|chirurg|beratung|einschätz|individuell|abhängig|qualifiziert|erfahren|spezielle (?:Betreuung|Versorgung)|engmaschig|regelmäßige (?:kontrollen|überwachung)|dosis (?:reduzieren|anpassen)|langsam (?:absetzen|reduzieren)|krise|hyperkaliämie|rhabdomyolyse|herzstillstand|risco|complica|precau|aviso|atenção|contraindica|evitar|perigo|grave|emergência|efeito colateral|monitor|supervis|especialista|(?<![\p{L}])médic[oa]s?(?![\p{L}])|clínico|equipe médica|profissional de saúde|anestesista|cirurgião|consult|avalia|individual|depende|qualificado|experiente|cuidados especializados|monitoramento rigoroso|acompanhamento regular|reduzir (?:a )?dose|desmame|suspensão gradual|crise|hipercalemia|rabdomiólise|parada cardíaca|риск|осложнен|меры предосторожности|предосторожност|предупрежд|осторож|противопоказан|избега|опасн|тяжел|неотлож|побочн|мониторинг|наблюден|контрол|специалист|врач|клиницист|медицинская команда|медицинск(?:ий|ого) работник|анестезиолог|хирург|консультац|оцен|индивидуальн|завис|квалифицирован|опытн|специализированн\p{L}* (?:уход|помощь)|тщательн|регулярн(?:ый|ые) (?:контроль|проверк)|снижени[ея] дозы|постепенн|криз|гиперкалиеми|рабдомиолиз|остановк[аи] сердца|خطر|مخاطر|مضاعف|احتياط|تحذير|حذر|ممنوع|تجنب|خطير|طارئ|أثر جانبي|آثار جانبية|مراقب|إشراف|أخصائي|طبيب|سريري|فريق طبي|فريق الرعاية|مهني صحي|مقدم الرعاية|جراح|استشار|تقييم|فردي|يعتمد|مؤهل|خبير|رعاية متخصصة|مراقبة دقيقة|فحوصات منتظمة|تقليل الجرعة|سحب تدريجي|أزمة|فرط بوتاسيوم|انحلال الربيدات|توقف القلب|जोखिम|जटिलता|जटिलताएं|सावधान|चेतावनी|सतर्क|निषेध|बचें|खतरनाक|गंभीर|आपातकाल|दुष्प्रभाव|निगरानी|पर्यवेक्षण|विशेषज्ञ|डॉक्टर|चिकित्सक|चिकित्सा टीम|स्वास्थ्य पेशेवर|एनेस्थेसियोलॉजिस्ट|सर्जन|परामर्श|मूल्यांकन|व्यक्तिगत|निर्भर|योग्य|अनुभवी|विशेष देखभाल|कड़ी निगरानी|नियमित जांच|खुराक कम|धीरे-धीरे|संकट|हाइपरकैलेमिया|रैब्डोमायोलिसिस|हृदय गति रुकना|风险|并发症|预防措施|注意事项|警告|谨慎|禁忌|避免|危险|严重|紧急|副作用|监测|监督|专科|医生|临床医生|医疗团队|专业医护|麻醉师|外科医生|咨询|评估|个体|取决|合格|经验丰富|专门的护理|专业护理|专科护理|在.{0,12}监督下|定期检查|减少剂量|逐渐减量|突然停|危机|高钾血症|横纹肌溶解|心脏骤停)/iu;

const MEDICAL_CONTEXT_QUERY_RE = /(?:circumcis\p{L}*|sünnet|sunnet|anesthe\p{L}*|anestezi\p{L}*|anesthésie|anästhes\p{L}*|anestesia|anestesi\p{L}*|наркоз|анестез\p{L}*|تخدير\p{L}*|एनेस्थे\p{L}*|麻醉|surgery|cerrahi|ameliyat|chirurgie|operation|operación|cirurgia|операц\p{L}*|хирург\p{L}*|جراح\p{L}*|शल्य|手术|steroid\p{L}*|kortikosteroid\p{L}*|cortic\p{L}*|corticoide\p{L}*|кортикостероид\p{L}*|كورتيكوستيرويد\p{L}*|ستيرويد\p{L}*|स्टेरॉयड|कॉर्टिकोस्टेरॉइड\p{L}*|皮质类固醇|类固醇|激素|dose|doz\p{L}*|dosage|dosis|dosagem|доз\p{L}*|جرعة|खुराक|剂量|medication|medicine|drug|ilaç|ilac\p{L}*|medicamento|médicament|medikament|лекарств\p{L}*|препарат\p{L}*|دواء|दवा|药物|药|treatment|therapy|therapies|treatments|терап\p{L}*|лечен\p{L}*|علاج\p{L}*|العلاج|चिकित्सा|उपचार|治疗|疗法)/iu;

const ANSWER_CUE_RE = /(short answer|the answer is|answer is|kısa cevap|kısa yanıt|cevap|respuesta corta|en resumen|réponse courte|en bref|kurze antwort|kurz gesagt|resposta curta|короткий ответ|кратко|الإجابة|باختصار|संक्षिप्त उत्तर|उत्तर|简短回答|答案是|简而言之)/iu;

const DEFINITION_CUE_RE = /(\bis\s+(?:a|an|the)\b|\brefers\s+to\b|\bmeans\b|\bdefined\s+as\b|\bcan\s+be\s+defined\b|\bnedir\b|\bne\s+demek\b|\bdenir\b|\bolarak\s+tanımlan|\bes\s+(?:un|una|el|la)\b|\bsignifica\b|\best\s+(?:un|une|le|la)\b|\bsignifie\b|\bist\s+(?:ein|eine)\b|\bbedeutet\b|\bé\s+(?:um|uma)\b|\bsignifica\b|это\b|означает\b|هو\b|هي\b|يعني\b|है\b|क्या है|是|是指|称为|指的是)/iu;

/** Complete sentence splitting (shared by tests/audits). */
export function splitCompleteSentences(text) {
  const raw = String(text ?? '');
  if (!raw.trim()) return [];
  const out = [];
  const matches = raw.match(SENTENCE_SPLIT_RE) || [];
  for (const piece of matches) {
    const trimmed = piece.trim();
    if (!trimmed) continue;
    if (!SENTENCE_END_RE.test(trimmed)) continue;
    out.push(trimmed);
  }
  return out;
}

const QUESTION_START_RE = /^(?:what|how|why|when|where|which|who|can|could|is|are|does|do|should|did|will|would)\b|^(?:nedir|nasıl|neden|niçin|hangi)\b|^(?:que|qué|cómo|cuál|quién|dónde|cuándo|por\s+qué)\b|^(?:comment|pourquoi|quel|quelle|quels|quelles|quand|où|qui|est-ce)\b|^(?:was|wie|warum|wann|wo|wer|welche|welcher|welches)\b|^(?:o\s+que|como|qual|quais|quem|onde|quando|por\s+que)\b|^(?:что|как|почему|когда|где|кто|какой|какая|какое|какие)\b|^(?:ما|ماذا|كيف|لماذا|متى|أين|هل|أي)\b|^(?:क्या|कैसे|क्यों|कब|कहाँ|कौन)\b|^(?:什么|怎么|为什么|何时|哪里|哪个|是否)/iu;
const QUESTION_END_RE = /[?؟？]\s*$/u;

export function isQuestionLikeSentence(sentence) {
  const trimmed = String(sentence ?? '').trim();
  return QUESTION_END_RE.test(trimmed) || QUESTION_START_RE.test(trimmed);
}

export function isBoilerplateSentence(sentence) {
  const s = String(sentence ?? '').trim();
  if (!s) return true;
  if (CTA_SENTENCE_RE.test(s) || META_SUMMARY_RE.test(s) || TRIAL_ADMIN_RE.test(s)) return true;
  if (LEADING_FRAGMENT_RE.test(s) || INLINE_BULLET_RE.test(s)) return true;
  // Reject concatenated list/heading fragments such as
  // "Label: value Other Label: value." (two or more label-colon segments).
  const labelMatches = s.match(LABEL_COLON_RE);
  if (labelMatches && labelMatches.length >= 2) return true;
  // Reject concatenated menu/enumeration dumps (e.g. food lists), while
  // allowing ordinary scientific sentences with 2-3 parenthetical abbreviations
  // such as "Duvyzat (Givinostat) ... Duchenne muscular dystrophy (DMD) ...
  // histone deacetylase (HDAC) enzymes ...".
  if ((s.match(/[、；;]/gu) || []).length >= 4) return true;
  const parenGroups = s.match(/[（(][^()（）]{1,80}[)）]/gu) || [];
  if (parenGroups.length >= 4) return true;
  if (parenGroups.length >= 3 && (s.match(/[,，、；;]/gu) || []).length >= 4) return true;
  return false;
}

export function hasSubstantiveSafetyContext(sentence) {
  return STRONG_SAFETY_RE.test(String(sentence ?? ''));
}

export function detectMedicalContextQuery(query) {
  return MEDICAL_CONTEXT_QUERY_RE.test(String(query ?? ''));
}

// A bare dosing/clinical-study word in a published term name (e.g. "Multiple
// Ascending Dose") is not by itself a medication-safety context. Strip dosing
// terms before deciding whether a Dictionary definition still needs a safety
// qualifier; real medication/procedure cues remain flagged.
const DOSING_TERM_RE = /(?:dose\p{L}*|dosing|doz\p{L}*|dosage\p{L}*|dosierung\p{L}*|dosier\p{L}*|dosis|dosagem|доз\p{L}*|جرع\p{L}*|खुराक|剂量|劑量)/giu;

export function detectNonDosingMedicalContextQuery(query) {
  const stripped = String(query ?? '').replace(DOSING_TERM_RE, ' ');
  return MEDICAL_CONTEXT_QUERY_RE.test(stripped);
}

function countTokenOverlap(tokenList, queryTokens, locale) {
  let matched = 0;
  for (const q of queryTokens) {
    if (tokenList.some((t) => tokensRelated(t, q, locale))) matched++;
  }
  return matched;
}

// Baseline intent-aware passage cues (Phase 9 fix; full Phase 10 semantic
// ranking/passage synthesis stays out of scope).
const MECHANISM_CUE_RE = /(?:mechanism|inhibit|inhibe|hemm|bloc|bloq|block|receptor|resept|recept|enzim|enzyme|signal|sinyal|mekanizma|hdac|histon|deacetyl|desacetil|glucocort|glukokort|kortikosteroid|corticosteroid|steroid|antagon|alter|modifi|reduce|reduz|disminu|dimin|azalt|ингибит|рецептор|механизм|фермент|сигнал|يثبط|مستقبل|إنزيم|نازعة|إشارات|آلية|निरोध|रिसेप्टर|एंजाइम|सिग्नल|तंत्र|अवरुद्ध|अवरोध|作用机制|发挥作用|机制|抑制|受体|信号|酶|皮质类固醇)/iu;
const MECHANISM_STRONG_RE = /(?:inhibit|inhibe|inhib|hemm|bloc|bloq|block|hdac|histon|deacetyl|desacetil|enzyme|enzim|antagon|alter|dissociat|mechanism|mekanizma|mécanisme|mecanismo|wirkmechanismus|机制|酶|抑制|अवरुद्ध|अवरोध|एंजाइम|निरोध|ингибит|фермент|механизм|آلية|يثبط|مستقبل|نازعة|إنزيم)/iu;
const USAGE_CUE_RE = /(?:treat|indication|\bused\b|\boral\b|medicine|drug|kullan[ıi]l|tedavi|ila[çc]|trat|utilis|sert|usad|usado|verwend|behandl|zugelassen|примен|лечен|использ|показан|دواء|علاج|يستخدم|لعلاج|इलाज|उपचार|दवा|治疗|用于|药物|口服|改善|减缓|延缓)/iu;
const ALIAS_ARTICLE_RE = /^(?:la|le|el|un|una|los|las|les|des|du|de|the|a|an|die|der|das|il|lo|een|het|o|os|as)$/iu;
const DRUG_DEFINITION_CUE_RE = /(?:^|[\s,.;:!?—–-])(?:is|es|est|ist|é|это|является|هو|هي|هذا|هذه|है)(?:$|[\s,.;:!?—–-])|是(?:指|什么)?|称为/iu;

function sentenceHasAlias(sentence, alias) {
  if (!alias) return false;
  const raw = sentence.normalize('NFC').toLowerCase();
  const target = String(alias).normalize('NFC').toLowerCase();
  if (raw.includes(target)) return true;
  return foldText(sentence).includes(foldText(alias));
}

function sentenceStartsWithAlias(sentence, aliases) {
  const normalized = String(sentence ?? '').normalize('NFC').trim();
  if (!normalized) return false;
  const lower = normalized.toLowerCase();
  for (const alias of aliases) {
    const target = String(alias ?? '').normalize('NFC').trim().toLowerCase();
    if (!target) continue;
    if (lower.startsWith(target)) return true;
    const article = lower.match(/^([\p{L}\p{M}]{1,5})\s+(.+)$/u);
    if (article && ALIAS_ARTICLE_RE.test(article[1]) && article[2].startsWith(target)) return true;
  }
  return false;
}

/**
 * If a complete first sentence is over the 240-code-point limit because a
 * repeated heading/title was concatenated before the real sentence (for
 * example "Share... Duvyzat (Givinostat) Duvyzat (Givinostat) is ..."), return
 * a verbatim suffix beginning at the second heading occurrence. Only one
 * adjacent duplicate (exactly two copies) is treated as a heading; repeated
 * definition spam is rejected. The returned suffix remains a verbatim source
 * substring and must satisfy all normal sentence/boilerplate/length rules.
 */
function repeatedHeadingSuffix(sentence, focusInfo, fallbackTokens, locale, maxCodePoints, aliases = []) {
  // Preferred source-grounded path: when published drug aliases are known, a
  // repeated heading/title or category header before the real sentence is
  // resolved at the second alias occurrence (and preserves a preceding article
  // such as "La vamorolona ...").
  if (Array.isArray(aliases) && aliases.length > 0) {
    const source = sentence.normalize('NFC');
    const lower = source.toLowerCase();
    const out = [];
    for (const rawAlias of aliases) {
      const alias = String(rawAlias ?? '').normalize('NFC').trim();
      if (!alias) continue;
      const aliasLower = alias.toLowerCase();
      const positions = [];
      let from = 0;
      while (from <= lower.length) {
        const idx = lower.indexOf(aliasLower, from);
        if (idx < 0) break;
        positions.push(idx);
        from = idx + Math.max(1, aliasLower.length);
      }
      if (positions.length < 2) continue;
      for (let k = 0; k < positions.length; k++) {
        const idx = positions[k];
        // Skip the first duplicate(s) of an adjacent repeated heading; keep the
        // last occurrence in the heading run as the sentence start.
        if (positions[k + 1] !== undefined && positions[k + 1] - idx < 80) continue;
        if (idx <= 0) continue;
        const beforeChar = [...source.slice(0, idx)].slice(-1)[0] || '';
        if (/[（([,،]/u.test(beforeChar)) continue;
        let start = idx;
        const articleMatch = source.slice(0, idx).match(/([\p{L}\p{M}]{1,5})\s+$/u);
        if (articleMatch && /^(?:la|le|el|un|una|los|las|les|des|du|de|the|a|an|die|der|das|il|lo|een|het|o|os|as)$/iu.test(articleMatch[1])) {
          start = idx - articleMatch[0].length;
        }
        const suffix = source.slice(start).replace(/^[\s,:;–—-]+/u, '').trim();
        if (!suffix || !SENTENCE_END_RE.test(suffix)) continue;
        if ([...suffix].length > maxCodePoints) continue;
        if (isQuestionLikeSentence(suffix) || isBoilerplateSentence(suffix)) continue;
        if (!/^[\p{L}\p{N}]/u.test(suffix)) continue;
        if (!out.includes(suffix)) out.push(suffix);
      }
    }
    if (out.length > 0) return out;
  }

  const prefix = sentence.slice(0, Math.min(sentence.length, 520));
  const words = [];
  // Han characters are tokenized individually so a repeated Chinese heading
  // (e.g. "伐莫洛酮伐莫洛酮") is visible; other scripts use word runs.
  const wordRe = /\p{Script=Han}|[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
  for (const match of prefix.matchAll(wordRe)) {
    words.push({ start: match.index, key: foldToken(match[0]) });
  }
  if (words.length < 3) return [];
  const focusKeys = [...new Set([
    ...(focusInfo?.focusTokens || []),
    ...(fallbackTokens || []),
  ].map((token) => foldToken(String(token))).filter(Boolean))];
  const relatesToFocus = (key) => focusKeys.length === 0
    || focusKeys.some((focus) => key === focus || tokensRelated(key, focus, locale)
      || (/[\p{Script=Han}]/u.test(key) && [...focus].includes(key)));
  const out = [];
  for (let n = 1; n <= 5; n++) {
    for (let i = 0; i + 2 * n <= words.length; i++) {
      let repeated = true;
      for (let j = 0; j < n; j++) {
        if (words[i + j].key !== words[i + n + j].key) { repeated = false; break; }
      }
      if (!repeated) continue;
      // Reject three or more consecutive copies (overlong repeated definitions).
      if (i + 3 * n <= words.length) {
        let third = true;
        for (let j = 0; j < n; j++) {
          if (words[i + 2 * n + j].key !== words[i + j].key) { third = false; break; }
        }
        if (third) continue;
      }
      const phraseKeys = words.slice(i, i + n).map((word) => word.key);
      if (!phraseKeys.some((key) => relatesToFocus(key))) continue;
      let occurrences = 0;
      for (let k = 0; k + n <= words.length; k++) {
        let same = true;
        for (let j = 0; j < n; j++) {
          if (words[k + j].key !== phraseKeys[j]) { same = false; break; }
        }
        if (same) occurrences++;
      }
      if (occurrences !== 2) continue;
      const start = words[i + n].start;
      if (start <= 0 || start > 360) continue;
      const suffix = sentence.slice(start).replace(/^[\s,:;–—-]+/u, '').trim();
      if (!suffix || !SENTENCE_END_RE.test(suffix)) continue;
      if ([...suffix].length > maxCodePoints) continue;
      if (isQuestionLikeSentence(suffix) || isBoilerplateSentence(suffix)) continue;
      if (!/^[\p{L}\p{N}]/u.test(suffix)) continue;
      if (!out.includes(suffix)) out.push(suffix);
    }
  }
  return out;
}

/**
 * Pick the best answer-bearing sentence from all chunks of a document.
 * @param {string|string[]} chunksText one or more published chunk texts
 * @param {object} focusInfo result of analyzeQueryFocus
 * @param {{locale?: string, maxCodePoints?: number, tokenWeights?: Map<string, number>, medicalContext?: boolean, definitionQuery?: boolean, fallbackTokens?: string[], intent?: string|null, brandAliases?: string[], genericAliases?: string[]}} [options]
 * @returns {string|null}
 */
export function selectAnswerPassage(chunksText, focusInfo, {
  locale = 'en',
  maxCodePoints = EXCERPT_MAX_CODE_POINTS,
  tokenWeights = null,
  medicalContext = false,
  definitionQuery = false,
  fallbackTokens = [],
  intent = null,
  brandAliases = [],
  genericAliases = [],
} = {}) {
  const chunks = Array.isArray(chunksText) ? chunksText : [chunksText];
  const candidates = [];
  let order = 0;
  const allAliases = [...new Set([...(brandAliases || []), ...(genericAliases || [])].filter(Boolean))];
  const isDrugIntent = allAliases.length > 0 && intent && intent !== 'general';
  const considerSentence = (sentence, sourceRank, { fromBullet = false } = {}) => {
    const rank = sourceRank;
    if (Array.from(sentence).length > maxCodePoints) return;
    if (isQuestionLikeSentence(sentence)) return;
    if (isBoilerplateSentence(sentence)) return;
    if (medicalContext) {
      if (!STRONG_SAFETY_RE.test(sentence)) return;
      // For "what is X?" drug/treatment definition questions, do not answer
      // with an unrelated caution or a bare definition without safety context.
      if (definitionQuery && !DEFINITION_CUE_RE.test(sentence)) return;
    }
    if (isDrugIntent) {
      const hasBrand = brandAliases.some((alias) => sentenceHasAlias(sentence, alias));
      const hasGeneric = genericAliases.some((alias) => sentenceHasAlias(sentence, alias));
      const hasDefinitionCue = DEFINITION_CUE_RE.test(sentence)
        || DRUG_DEFINITION_CUE_RE.test(sentence)
        || /(?:\p{L}{2,}(?:dir|dır|dur|dür))\s*[.!?]?$/iu.test(sentence);
      const startsAlias = sentenceStartsWithAlias(sentence, allAliases);
      const definitional = !fromBullet && ((hasBrand && hasGeneric) || (startsAlias && hasDefinitionCue));
      if (intent === 'definition' || intent === 'meaning' || intent === 'overview') {
        if (!definitional) return;
      } else if (intent === 'mechanism') {
        if (!MECHANISM_CUE_RE.test(sentence)) return;
      } else if (intent === 'usage' || intent === 'purpose' || intent === 'function') {
        if (!USAGE_CUE_RE.test(sentence)) return;
      } else if (intent === 'active_ingredient') {
        if (!definitional) return;
      }
    }
    const docTokens = tokenizeForEvidence(sentence, locale);
    if (docTokens.length === 0) return;
    let score;
    if (focusInfo?.hasFocus) {
      const evidence = scoreFocusTokens(docTokens, focusInfo, tokenWeights, locale);
      if (evidence.matchedTokens === 0) return;
      score = evidence.fraction * 10 + evidence.matchedTokens * 0.5 + (evidence.phraseHit ? 1.5 : 0);
    } else {
      const tokens = Array.isArray(fallbackTokens) && fallbackTokens.length > 0 ? fallbackTokens : (focusInfo?.allTokens || []);
      const overlap = countTokenOverlap(docTokens, tokens, locale);
      if (tokens.length > 0 && overlap === 0) return;
      score = overlap;
    }
    if (ANSWER_CUE_RE.test(sentence)) score += 1.25;
    if (DEFINITION_CUE_RE.test(sentence)) score += 0.4;
    if (intent && intent !== 'general') {
      if (intent === 'active_ingredient') {
        const hasBrand = brandAliases.some((alias) => sentenceHasAlias(sentence, alias));
        const hasGeneric = genericAliases.some((alias) => sentenceHasAlias(sentence, alias));
        if (hasBrand && hasGeneric) score += 2.2;
        else if (hasGeneric && DEFINITION_CUE_RE.test(sentence)) score += 0.7;
      } else if (intent === 'mechanism' && MECHANISM_CUE_RE.test(sentence)) {
        score += 0.9 + (MECHANISM_STRONG_RE.test(sentence) ? 0.6 : 0);
      } else if ((intent === 'usage' || intent === 'purpose' || intent === 'function') && USAGE_CUE_RE.test(sentence)) {
        score += 0.6;
      } else if ((intent === 'definition' || intent === 'meaning') && DEFINITION_CUE_RE.test(sentence)) {
        score += 0.4;
      } else if (intent === 'overview' && DEFINITION_CUE_RE.test(sentence)) {
        score += 0.2;
      }
    }
    // Mild preference for earlier explanatory sentences when evidence is equal.
    score -= Math.min(rank, 50) * 0.002;
    candidates.push({ sentence, score, rank });
  };
  for (const chunk of chunks) {
    if (typeof chunk !== 'string' || !chunk.trim()) continue;
    const sentences = splitCompleteSentences(chunk);
    for (const sentence of sentences) {
      const rank = order++;
      if (isDrugIntent) {
        const stripped = sentence.replace(/^[\s•·▪◦●■□▶►*–—-]+/u, '').trim();
        if (stripped && stripped !== sentence && allAliases.some((alias) => sentenceHasAlias(stripped, alias))) {
          considerSentence(stripped, rank, { fromBullet: true });
        }
        const bulletIdx = sentence.search(/[•·▪◦●■□▶►]/u);
        if (bulletIdx > 0 && bulletIdx < 140) {
          const afterBullet = sentence.slice(bulletIdx + 1).trim();
          if (afterBullet && allAliases.some((alias) => sentenceHasAlias(afterBullet, alias))) {
            considerSentence(afterBullet, rank, { fromBullet: true });
          }
        }
      }
      considerSentence(sentence, rank);
    }
    const first = sentences[0];
    if (first && (Array.from(first).length > maxCodePoints || isBoilerplateSentence(first) || isDrugIntent)) {
      for (const suffix of repeatedHeadingSuffix(first, focusInfo, fallbackTokens, locale, maxCodePoints, allAliases)) {
        considerSentence(suffix, Math.max(0, order - sentences.length - 0.5));
      }
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score || a.rank - b.rank);
  return candidates[0].sentence;
}

/**
 * Backwards-compatible sentence selector used by unit tests.
 * Uses word/stem-aware overlap, rejects questions/boilerplate and preserves
 * the complete sentence verbatim.
 */
export function selectSafeExcerpt(text, queryTokens = [], { maxCodePoints = EXCERPT_MAX_CODE_POINTS, locale = 'en' } = {}) {
  const tokens = [...new Set((Array.isArray(queryTokens) ? queryTokens : []).map((t) => String(t).toLowerCase()).filter(Boolean))];
  const chunks = Array.isArray(text) ? text : [text];
  const focusInfo = tokens.length > 0
    ? { hasFocus: true, focusTokens: tokens, phrases: [], allTokens: tokens }
    : { hasFocus: false, focusTokens: [], phrases: [], allTokens: [] };
  return selectAnswerPassage(chunks, focusInfo, { locale, maxCodePoints, fallbackTokens: tokens });
}

/**
 * Read one chunk text lazily from the snapshot excerpts sidecar.
 * @param {{offsets: number[][], binPath?: string, buffer?: Buffer|Uint8Array}|null} excerpts
 * @param {number} chunkIndex
 */
export async function readExcerptChunk(excerpts, chunkIndex) {
  if (!excerpts || !Array.isArray(excerpts.offsets)) return null;
  const range = excerpts.offsets[chunkIndex];
  if (!Array.isArray(range) || range.length !== 2) return null;
  const [offset, length] = range;
  if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0) return null;
  if (excerpts.buffer) {
    if (offset + length > excerpts.buffer.length) return null;
    const view = Buffer.isBuffer(excerpts.buffer)
      ? excerpts.buffer
      : Buffer.from(excerpts.buffer.buffer, excerpts.buffer.byteOffset, excerpts.buffer.byteLength);
    return view.subarray(offset, offset + length).toString('utf8');
  }
  if (excerpts.binPath) {
    let handle;
    try {
      handle = await open(excerpts.binPath, 'r');
      const buf = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buf, 0, length, offset);
      if (bytesRead !== length) return null;
      return buf.toString('utf8');
    } catch {
      return null;
    } finally {
      if (handle) await handle.close().catch(() => {});
    }
  }
  if (Array.isArray(excerpts.texts)) return typeof excerpts.texts[chunkIndex] === 'string' ? excerpts.texts[chunkIndex] : null;
  return null;
}

/**
 * Read several chunk texts from one document using a single file handle.
 * Safe across hot reload: uses only the excerpts object passed by the engine
 * instance that owns the snapshot (no module-level cache).
 * @returns {Promise<Array<string|null>>}
 */
export async function readExcerptChunks(excerpts, chunkIndices) {
  if (!excerpts || !Array.isArray(excerpts.offsets)) return [];
  const indices = Array.isArray(chunkIndices) ? chunkIndices : [];
  if (indices.length === 0) return [];
  const readFromBuffer = (index) => {
    const range = excerpts.offsets[index];
    if (!Array.isArray(range) || range.length !== 2) return null;
    const [offset, length] = range;
    if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0) return null;
    if (offset + length > excerpts.buffer.length) return null;
    const view = Buffer.isBuffer(excerpts.buffer)
      ? excerpts.buffer
      : Buffer.from(excerpts.buffer.buffer, excerpts.buffer.byteOffset, excerpts.buffer.byteLength);
    return view.subarray(offset, offset + length).toString('utf8');
  };
  if (excerpts.buffer) return indices.map(readFromBuffer);
  if (excerpts.binPath) {
    let handle;
    try {
      handle = await open(excerpts.binPath, 'r');
      const out = [];
      for (const index of indices) {
        const range = excerpts.offsets[index];
        if (!Array.isArray(range) || range.length !== 2) { out.push(null); continue; }
        const [offset, length] = range;
        if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0) { out.push(null); continue; }
        const buf = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buf, 0, length, offset);
        out.push(bytesRead === length ? buf.toString('utf8') : null);
      }
      return out;
    } catch {
      return indices.map(() => null);
    } finally {
      if (handle) await handle.close().catch(() => {});
    }
  }
  if (Array.isArray(excerpts.texts)) return indices.map((i) => (typeof excerpts.texts[i] === 'string' ? excerpts.texts[i] : null));
  return indices.map(() => null);
}

/**
 * Read chunk texts for several documents using one file handle (or buffer).
 * @param {object|null} excerpts excerpts sidecar from the engine's own snapshot
 * @param {Array<{document_id:string, chunk_start:number, chunk_count:number}>} docs
 * @returns {Promise<Map<string, Array<string|null>>>}
 */
export async function readExcerptDocumentChunks(excerpts, docs) {
  const out = new Map();
  if (!excerpts || !Array.isArray(excerpts.offsets) || !Array.isArray(docs) || docs.length === 0) return out;
  const entries = [];
  for (const doc of docs) {
    const indices = [];
    for (let i = doc.chunk_start; i < doc.chunk_start + doc.chunk_count; i++) indices.push(i);
    entries.push({ doc, indices });
  }
  const view = excerpts.buffer
    ? (Buffer.isBuffer(excerpts.buffer)
      ? excerpts.buffer
      : Buffer.from(excerpts.buffer.buffer, excerpts.buffer.byteOffset, excerpts.buffer.byteLength))
    : null;
  const readFromBuffer = (index) => {
    const range = excerpts.offsets[index];
    if (!Array.isArray(range) || range.length !== 2) return null;
    const [offset, length] = range;
    if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0) return null;
    if (offset + length > view.length) return null;
    return view.subarray(offset, offset + length).toString('utf8');
  };
  if (view) {
    for (const { doc, indices } of entries) out.set(doc.document_id, indices.map(readFromBuffer));
    return out;
  }
  if (excerpts.binPath) {
    let handle;
    try {
      handle = await open(excerpts.binPath, 'r');
      for (const { doc, indices } of entries) {
        const texts = [];
        for (const index of indices) {
          const range = excerpts.offsets[index];
          if (!Array.isArray(range) || range.length !== 2) { texts.push(null); continue; }
          const [offset, length] = range;
          if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0) { texts.push(null); continue; }
          const buf = Buffer.alloc(length);
          const { bytesRead } = await handle.read(buf, 0, length, offset);
          texts.push(bytesRead === length ? buf.toString('utf8') : null);
        }
        out.set(doc.document_id, texts);
      }
    } catch {
      for (const { doc } of entries) if (!out.has(doc.document_id)) out.set(doc.document_id, []);
    } finally {
      if (handle) await handle.close().catch(() => {});
    }
    return out;
  }
  if (Array.isArray(excerpts.texts)) {
    for (const { doc, indices } of entries) out.set(doc.document_id, indices.map((i) => (typeof excerpts.texts[i] === 'string' ? excerpts.texts[i] : null)));
    return out;
  }
  for (const { doc } of entries) out.set(doc.document_id, []);
  return out;
}

export { STRONG_SAFETY_RE as MEDICAL_QUALIFIER_RE, lightStem };
