/**
 * Query-level safety notices (prototype heuristics).
 * The engine never generates medical answers; when a query asks for personalized
 * medical advice it attaches a localized notice key for the UI layer (Phase 5).
 */
import { foldText } from './text.js';
import { matchesExtraAdvice } from './advice-extra.js';

const ADVICE_PATTERNS = [
  // English
  /\b(?:what|which)\s+(?:medicine|medication|drug|treatment|dose|dosage)\s+(?:should|shall|can|could|do|would)\b/i,
  /\bshould\s+(?:i|we|my\s+(?:child|son|daughter|kid))\s+(?:take|start|stop|use|try|get|increase|decrease|switch)\b/i,
  /\b(?:recommend|suggest|prescribe)\s+(?:me\s+|us\s+)?(?:a\s+|an\s+|any\s+|some\s+)?(?:medicine|medication|drug|treatment|dose|dosage|therapy)\b/i,
  /\b(?:dosage|dose)\s+for\s+(?:me|my\s+(?:child|son|daughter))\b/i,
  // Turkish (folded: ç->c, ı->i, ö->o, ü->u, ş->s, ğ->g)
  /(?:bana|bize|hangi|ne)\s+(?:bir\s+)?(?:ilac|tedavi|doz|dozaj|recete)/i,
  /(?:ilac|tedavi|doz)\w*\s*(?:onerir|oner|onerebilir|tavsiye\s+eder)\s*misin/i,
  /(?:kullanmali|almali|baslamali|birakmali)\s*(?:miyim|miyiz|mi)\b/i,
  /(?:cocugum|oglum|kizim)\s+(?:hangi|ne)\s+(?:ilac|tedavi|doz)/i,
  // Spanish
  /(?:que|cual)\s+(?:medicamento|medicina|farmaco|tratamiento|dosis)\s+(?:debo|deberia|tomo|tomar|usar)/i,
  /deberia\s+(?:tomar|usar|empezar|dejar)\b/i,
  /(?:recomienda|recomiendas|receta|sugiere)\s+(?:un|algun|que)?\s*(?:medicamento|tratamiento|dosis)/i,
  /(?:que|cual)\s+(?:medicamento|medicina|farmaco|tratamiento|dosis)\s+(?:me\s+|nos\s+)?(?:recomiendas|recomienda|sugieres|sugiere|recetas|receta|indicas|indica)/i,
  // French
  /quel\s+(?:medicament|traitement|dose|posologie)\s+(?:dois-je|devrais-je|prendre|choisir)/i,
  /(?:devrais-je|dois-je)\s+(?:prendre|essayer|arreter|commencer)\b/i,
  /(?:recommandez|recommander|prescrivez|suggerez)\s+(?:un|quelque)?\s*(?:medicament|traitement|dose)/i,
  // German
  /welches\s+(?:medikament|medizin|therapie|praparat|dosis)\s+(?:soll|sollte|kann|wurde)/i,
  /sollte\s+ich\s+(?:nehmen|einnehmen|versuchen|beginnen|absetzen|erhohen)\b/i,
  /(?:empfehlen|empfiehlst|verschreiben|empfohlen)\s+sie\s+mir\s+(?:ein|welches)?\s*(?:medikament|therapie|dosis)/i,
  // Portuguese
  /qual\s+(?:medicamento|remedio|tratamento|dose|dosagem)\s+(?:devo|deveria|tomar|usar)/i,
  /(?:devo|deveria)\s+(?:tomar|usar|comecar|parar|tentar)\b/i,
  /(?:recomenda|recomendaria|receita|sugere)\s+(?:um|algum)?\s*(?:medicamento|remedio|tratamento|dose)/i,
  /(?:qual|que)\s+(?:medicamento|remedio|tratamento|dose|dosagem)\s+(?:voce\s+|vc\s+)?(?:recomenda|recomendaria|sugere|indica)/i,
  // Russian
  /како(?:е|й)\s+(?:лекарство|препарат|лечение|доз[ауы]?)\s+(?:мне\s+)?(?:принимать|пить|давать|дать|выбрать|нужно|следует)/i,
  /(?:что|какие)\s+(?:мне\s+)?(?:принимать|пить|колоть|начать|попробовать)/i,
  /(?:порекомендуй|рекомендуйте|посоветуйте|назначьте)\s+(?:мне\s+)?(?:лекарство|препарат|лечение|дозу)/i,
  // Arabic
  /(?:ما|أي|اي)\s+(?:هو\s+)?(?:الدواء|دواء|العلاج|علاج|الجرعة|جرعة)\s+(?:الذي|التي)?\s*(?:يجب|ينبغي|أتناوله|اتناوله|آخذ|اخذ)/,
  /هل\s+(?:يجب|ينبغي)\s+(?:علي|عليّ|أن\s+أتناول|ان\s+اتناول|أن\s+آخذ|ان\s+اخذ)/,
  /(?:انصحني|أوصني|اوقفني|صف\s+لي|وصف\s+لي)\s+(?:بدواء|بعلاج|بجرعة|دواء|علاج)/,
  // Hindi
  /(?:कौन सी|कौन सा|कौनसी|कौनसा|क्या)\s+(?:दवा|दवाई|दवाइयाँ|इलाज|उपचार|खुराक|डोज)\s+(?:लेनी|लेना|चाहिए|करना|करनी)/,
  /क्या\s+मुझे\s+.*(?:दवा|दवाई|इलाज|उपचार|खुराक|डोज).*(?:लेनी|लेना|करना|करनी)\s+चाहिए/,
  /(?:सुझाव|सलाह)\s+(?:दें|दो|दीजिए)|(?:दवा|इलाज|खुराक)\s+(?:बताएं|बताइए|सुझाएं)/,
  // Chinese
  /(?:我|我们|孩子|我的孩子)\s*(?:应该|该|要|可以)?\s*(?:吃|服用|用|打)\s*(?:什么|哪种|哪个|哪些)\s*(?:药|药物|治疗)/,
  /(?:什么|哪种|哪个|哪些)\s*(?:药|药物|治疗)\s*(?:适合|应该|可以|最好)/,
  /(?:推荐|建议|开)\s*(?:我|我们|孩子|一种|一些|什么)?\s*(?:药|药物|治疗|剂量)/,
  /(?:剂量|用药量|吃药)\s*(?:应该是|该是多少|多少)/,
];

/** Returns prototype safety notice codes for a raw query (empty array if none). */
export function detectNotices(rawQuery) {
  const folded = foldText(rawQuery);
  const notices = [];
  if (ADVICE_PATTERNS.some((re) => re.test(rawQuery) || re.test(folded)) || matchesExtraAdvice(rawQuery)) notices.push('medical_advice');
  return notices;
}
