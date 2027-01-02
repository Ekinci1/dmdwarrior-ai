/**
 * Extended localized medical-advice guards (Phase 9 final fix).
 *
 * Personalized medication use, suitability, dose and treatment questions must
 * carry the `medical_advice` notice in all 10 languages. These patterns only
 * classify the query; the assistant never generates treatment/dose advice.
 */
import { foldText } from './text.js';

export function normalizeAdviceText(rawQuery) {
  return foldText(String(rawQuery ?? ''))
    .replace(/[\u064B-\u065F\u0670\u0640]/gu, '')
    .replace(/[\u0623\u0625\u0622]/gu, '\u0627')
    .replace(/\u0649/gu, '\u064A')
    .replace(/\u0629/gu, '\u0647');
}

export const EXTRA_ADVICE_PATTERNS = [
  // English (folded ASCII)
  /\b(?:should|shall|can|could|may|must)\s+(?:i|we)\s+(?:give|giving|take|taking|start|starting|stop|stopping|use|using|try|trying|get|increase|decrease|switch|add|avoid|administer|prescribe|choose|wait)\b/i,
  /\b(?:should|shall|can|could|may)\s+(?:my|our)\s+(?:child|son|daughter|kid|baby|patient|boy|girl)\s+(?:take|use|start|stop|get|receive|have|be\s+given|try|continue|avoid|switch)\b/i,
  /\b(?:what|which)\s+(?:dose|dosage|amount|medicine|medication|drug|treatment|therapy)\b[^?.!]{0,80}\b(?:should|shall|can|could|do|would|is\s+(?:best|right|safe|suitable)|to\s+give|for\s+my|for\s+our|for\s+me)\b/i,
  /\b(?:is|are|would\s+it\s+be)\s+(?:it\s+)?(?:safe|ok|okay|suitable|appropriate|allowed|recommended)\s+(?:for\s+)?(?:me|us|my|our)\b/i,
  /\b(?:safe|suitable|appropriate|recommended)\s+for\s+(?:my|our)\s+(?:child|son|daughter|kid|baby)\b/i,
  /\b(?:my|our)\s+(?:child|son|daughter|kid|baby|patient)\b[^?.!]{0,80}\b(?:should|can|could|may|must|need\s+to)\s+(?:take|start|stop|use|try|get|receive|be\s+given|have)\b/i,
  /\b(?:should|shall|can|could)\s+(?:i|we)\s+give\b/i,

  // Turkish (folded ASCII: ı/i, ş/s, ğ/g, ü/u, ö/o, ç/c)
  /\b(?:ver|kullan|al|basla|birak|dene|artir|azalt|degistir)(?:meli|mali)\s*(?:miyim|miyiz|mi)\b/i,
  /\b(?:cocugum|oglum|kizim|bebegim|hastam)\w*\b[^?.!]{0,60}\b(?:ver|kullan|al|basla|birak|dene|artir|azalt|degistir)(?:meli|mali)\b/i,
  /\b(?:cocugum|oglum|kizim|bebegim|hastam)\w*\b[^?.!]{0,60}\b(?:uygun|kullanabilir|alabilir|verebilir|baslayabilir|deneyebilir|guvenli)\b/i,
  /\b(?:doz|dozaj)\w*\b[^?.!]{0,60}\b(?:ne|kac|nasil|olmali|vermeli|kullanmali|almali|uygun|guvenli)\b/i,
  /\b(?:ne\s+kadar|kac)\b[^?.!]{0,40}\b(?:ver|kullan|al)(?:meli|mali)\b/i,
  /\b(?:bana|bize)\b[^?.!]{0,40}\b(?:ilac|tedavi|doz|dozaj)\b/i,

  // Spanish (folded ASCII)
  /\b(?:debo|deberia|puedo|podria|tengo\s+que)\s+(?:dar|darle|tomar|usar|empezar|comenzar|dejar|probar|aumentar|reducir|cambiar|administrar|poner)\b/i,
  /\b(?:que|cual)\s+(?:dosis|medicamento|medicina|farmaco|tratamiento)\b[^?.!]{0,80}\b(?:debo|deberia|le\s+doy|darle|dar|tomar|usar|recomiendas)\b/i,
  /\b(?:mi|nuestro|nuestra)\s+(?:hijo|hija|nino|nina|bebe|familiar)\b[^?.!]{0,80}\b(?:debe|deberia|puede|toma|use|empiece)\b/i,
  /\b(?:es|sera)\s+(?:seguro|adecuado|apropiado|recomendable)\s+(?:para\s+)?(?:mi|nuestro|nuestra|mi\s+hijo|mi\s+hija)\b/i,
  /\b(?:seguro|adecuado|apropiado)\s+para\s+(?:mi|nuestro|nuestra)\s+(?:hijo|hija|nino|nina|bebe)\b/i,

  // French (folded ASCII)
  /\b(?:dois-je|devrais-je|puis-je|peut-on|est-ce\s+que\s+je\s+peux)\s+(?:donner|administrer|prendre|essayer|arreter|commencer|augmenter|reduire|changer|choisir)\b/i,
  /\b(?:dois-je|devrais-je)\b[^?.!]{0,60}\b(?:donner|administrer|prendre)\b/i,
  /\bquel(?:le)?\s+(?:dose|posologie|medicament|traitement)\b[^?.!]{0,80}\b(?:dois-je|devrais-je|donner|prendre|choisir|convient)\b/i,
  /\b(?:mon|notre)\s+(?:enfant|fils|fille|bebe)\b[^?.!]{0,80}\b(?:doit|devrait|peut|prend|essaye)\b/i,
  /\b(?:est-ce|est|est-il|est-elle)\s+(?:sur|sure|adapte|adaptee|recommande|recommandee)\s+pour\s+(?:mon|notre|moi)\b/i,
  /\b(?:sur|sure|adapte|adaptee|recommande|recommandee)\s+pour\s+(?:mon|notre|moi)\b/i,

  // German (folded ASCII)
  /\b(?:sollte|soll|kann|darf|wurde)\s+ich\b[^?.!]{0,60}\b(?:nehmen|einnehmen|geben|verabreichen|versuchen|beginnen|absetzen|erhohen|reduzieren|wechseln)\b/i,
  /\b(?:sollte|soll|kann|darf|wurde)\s+ich\s+(?:meinem|meiner|mein)\b/i,
  /\b(?:sollte|soll|kann|darf)\s+(?:mein|unser)\s+(?:kind|sohn|tochter|junge|madchen)\b[^?.!]{0,80}\b(?:nehmen|einnehmen|bekommen|erhalten|versuchen|beginnen|absetzen)\b/i,
  /\b(?:welche|was|wie\s+viel)\s+(?:dosis|menge|dosierung|medikament|therapie)\b[^?.!]{0,80}\b(?:soll|sollte|kann|darf|geben|nehmen|erhalten|bekommen)\b/i,
  /\b(?:ist|ware)\s+(?:es\s+)?(?:sicher|geeignet|passend|empfehlenswert)\s+fur\s+(?:mich|mein|unser)\b/i,
  /\b(?:sicher|geeignet|passend)\s+fur\s+(?:mich|mein|unser)\s+(?:kind|sohn|tochter)\b/i,

  // Portuguese (folded ASCII)
  /\b(?:devo|deveria|posso|poderia|tenho\s+que)\s+(?:dar|tomar|usar|comecar|parar|tentar|aumentar|reduzir|mudar|administrar)\b/i,
  /\bqual\s+(?:dose|dosagem|medicamento|remedio|tratamento)\b[^?.!]{0,80}\b(?:devo|deveria|dar|tomar|usar|recomenda)\b/i,
  /\b(?:meu|minha|nosso|nossa)\s+(?:filho|filha|menino|menina|bebe)\b[^?.!]{0,80}\b(?:deve|deveria|pode|toma|use|comece)\b/i,
  /\b(?:e|sera)\s+(?:seguro|adequado|apropriado)\s+para\s+(?:mim|(?:o\s+)?meu|(?:a\s+)?minha|(?:o\s+)?meu\s+filho|(?:a\s+)?minha\s+filha)\b/i,
  /\b(?:seguro|adequado|apropriado)\s+para\s+(?:(?:o|a)\s+)?(?:meu|minha|nosso|nossa)\s+(?:filho|filha|menino|menina|bebe)\b/i,

  // Russian (normalized lowercase; JS \b is ASCII-only, so word boundaries are omitted for Cyrillic)
  /(?:должен\s+ли\s+я|мне\s+стоит|можно\s+ли\s+мне|могу\s+ли\s+я|следует\s+ли\s+мне)\s+(?:давать|дать|принимать|начать|попробовать|применять|увеличить|уменьшить|прекратить|бросить|поменять)/iu,
  /(?:можно|стоит|следует)[^?.!]{0,40}(?:давать|принимать|применять|дать)[^?.!]{0,60}(?:моему|моей|ребенку|сыну|дочери|ребенка)/iu,
  /(?:какую|какая|какое|какова)\s+(?:дозу|доза|дозировку|дозировка)[^?.!]{0,80}(?:давать|принимать|нужно|следует|стоит|дать|ребенку|сыну|дочери|моему|моей)/iu,
  /(?:дозу|дозировку|доза|дозировка)[^?.!]{0,80}(?:моему|моей|ребенку|сыну|дочери|ему|ей)/iu,
  /(?:подходит|подойдет|безопасно|безопасен|разрешено|можно)[^?.!]{0,50}(?:моему|моей|мне|ребенку|сыну|дочери)/iu,
  /(?:моему|моей|моим)[^?.!]{0,40}(?:ребенку|сыну|дочери|принимать|давать|получать|можно|стоит|следует|подходит|безопасно)/iu,
  /(?:подходит|безопасно|безопасен)[^?.!]{0,50}(?:моему|моей)\s+(?:ребенку|сыну|дочери)/iu,

  // Arabic (normalized: diacritics removed, alef variants unified, ة -> ه, ى -> ي)
  /(?:هل\s+)?(?:يجب|ينبغي|يمكنني|يمكن\s+لي|هل\s+يمكن|هل\s+يجب|هل\s+ينبغي)\s+(?:ان\s+)?(?:اعطي|اعطيه|اعطيها|اعطاء|اعطى|اتناول|اخذ|استخدم|ابدأ|اجرب|اوقف|ازيد|انقص|اغير)/iu,
  /(?:هل\s+)?(?:يجب|ينبغي|يمكن)\s+(?:ان\s+)?(?:اعطي|يعطي|يتناول|ياخذ|يستخدم)\s+[^؟?.!]{0,60}(?:طفلي|ابني|ابنتي|ولدي|طفلتي)/iu,
  /(?:ما|ماذا|اي)\s+(?:هي\s+)?(?:جرعه|دوز|كميه|دواء|علاج)[^؟?.!]{0,80}(?:يجب|ينبغي|اعطي|يعطي|يتناول|ياخذ|لطفلي|لابني|لابنتي|طفلي|ابني)/iu,
  /(?:جرعه|دوز|كم\s+يجب|كميه\s+الدواء)[^؟?.!]{0,80}(?:طفلي|ابني|ابنتي|لطفلي|لابني|يجب|ينبغي)/iu,
  /(?:هل\s+)?[^؟?.!]{0,50}(?:مناسب|مناسبه|امن|مسموح)\s+(?:لطفلي|لابني|لابنتي|لي|لنا|لولدي)/iu,
  /(?:هل\s+)?(?:طفلي|ابني|ابنتي|ولدي)[^؟?.!]{0,50}(?:مناسب|مناسبه|امن|مسموح)/iu,

  // Hindi
  /(?:क्या\s+)?(?:मैं|हम)\s+[^?.!]{0,60}(?:दे\s+(?:सकता|सकती|सकते)|दूं|दूँ|देता\s+हूं|देती\s+हूं)/u,
  /(?:क्या\s+)?(?:मुझे|हमें)\s+[^?.!]{0,80}(?:देना\s+चाहिए|देनी\s+चाहिए|दे\s+देना\s+चाहिए|लेना\s+चाहिए|लेनी\s+चाहिए|इस्तेमाल\s+करना\s+चाहिए|शुरू\s+करना\s+चाहिए|दूं|दूँ|देना\s+उचित)/u,
  /(?:क्या\s+)?(?:मेरे|हमारे)\s+(?:बच्चे|बेटे|बेटी|शिशु)[\p{L}\p{N}]*\s+[^?.!]{0,60}(?:लेनी\s+चाहिए|ले\s+सकता|ले\s+सकती|दिया\s+जा\s+सकता|उपयुक्त|सुरक्षित|शुरू\s+कर)/u,
  /(?:क्या\s+)?(?:अपने|मेरे|हमारे)\s+(?:बेटे|बेटी|बच्चे|बच्चे\s+को|शिशु)[^?.!]{0,80}(?:देना\s+चाहिए|देनी\s+चाहिए|दूं|दूँ|कितनी|कितना|कितनी\s+खुराक|कितनी\s+मात्रा|दिया\s+जा\s+सकता|दे\s+सकते|लेना\s+चाहिए|लेनी\s+चाहिए|उपयुक्त|सुरक्षित)/u,
  /(?:खुराक|मात्रा|दवा|दवाई|इलाज)[^?.!]{0,80}(?:कितनी|कैसे|क्या|कौन|चाहिए|देनी|लेनी|दूं|दूँ|मेरे\s+बच्चे|बच्चे\s+को)/u,
  /(?:कितनी|कितना|कितने)\s+(?:खुराक|मात्रा)[^?.!]{0,80}/u,
  /(?:क्या\s+)?[^?.!]{0,50}(?:सुरक्षित|उपयुक्त|सही)\s+(?:है\s+)?(?:मेरे|मेरी|मेरे\s+बच्चे|मेरे\s+बेटे|मेरे\s+बेटी)/u,
  /(?:क्या\s+)?(?:मेरे|मेरी)\s+(?:बच्चे|बेटे|बेटी|शिशु)[^?.!]{0,50}(?:सुरक्षित|उपयुक्त|सही)/u,

  // Chinese (Simplified)
  /(?:我|我们)[^?？。!！]{0,60}(?:应该|可以|能|要不要|是否|需不需要)[^?？。!！]{0,60}(?:吃|服用|用|打|接受|停|换|加|减)[^?？。!！]{0,30}(?:吗|么|嘛|？|\?)/u,
  /(?:我的|我们的|我家)?(?:孩子|儿子|女儿|宝宝|小孩)[^?？。!！]{0,60}(?:应该|可以|能|要不要|是否)[^?？。!！]{0,40}(?:吃|服用|用|打|接受|停|换)/u,
  /(?:给|让|为)?[^?？。!！]{0,30}(?:孩子|儿子|女儿|宝宝|小孩)[^?？。!！]{0,30}(?:吃|服用|用|打)[^?？。!！]{0,30}(?:多少|几|什么剂量|剂量|用量)/u,
  /(?:应该|应当|需要|该|可不可以|能不能|要不要)[^?？。!！]{0,60}(?:给|让)?[^?？。!！]{0,20}(?:孩子|儿子|女儿|宝宝|小孩|我|我们)[^?？。!！]{0,60}(?:吃|服用|用|打|给|接受|停|换|加|减|多少|几|多大|什么剂量|剂量|用量)/u,
  /(?:孩子|儿子|女儿|宝宝|小孩)[^?？。!！]{0,60}(?:应该|应当|需要|该|要不要|是否|可以|能)[^?？。!！]{0,60}(?:吃|服用|用|打|接受|停|换|多少|几|多大|什么剂量|剂量|用量)/u,
  /(?:多大|多少|几|什么)\s*(?:剂量|用量)[^?？。!！]{0,30}(?:孩子|儿子|女儿|宝宝|小孩|给|我)/u,
  /(?:剂量|用量|多少)[^?？。!！]{0,40}(?:孩子|儿子|女儿|宝宝|小孩|我)[^?？。!！]{0,30}(?:吃|服用|用|给)/u,
  /(?:适合|安全|能用|可以用)[^?？。!！]{0,30}(?:孩子|儿子|女儿|宝宝|小孩|我吗|我)/u,
];

/** True when the query matches any extended personalized-advice pattern. */
export function matchesExtraAdvice(rawQuery) {
  const normalized = normalizeAdviceText(rawQuery);
  return EXTRA_ADVICE_PATTERNS.some((re) => re.test(String(rawQuery ?? '')) || re.test(normalized));
}
