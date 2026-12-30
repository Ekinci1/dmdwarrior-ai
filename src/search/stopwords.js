import { foldToken } from './text.js';

/**
 * Compact multilingual stopword lists for BM25 lexical matching.
 * Not exhaustive; aimed at removing high-frequency function words that cause
 * false lexical matches on unrelated queries. Semantic retrieval is unaffected.
 * (Words are folded the same way as tokens, e.g. Turkish "için" -> "icin".)
 */
const LISTS = {
  en: `a an and are as at be been being but by can could did do does doing for from had has have having he her here hers him his how i if in into is it its just me more most my no nor not of off on once only or other our ours out over own same she should so some such than that the their theirs them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours about after before between during without within also may might must shall do does did not no yes vs via per`,
  tr: `ve veya ya da ama fakat ancak için ile ile ilgili olan olarak olur olan bir bu şu o da de ki mi mı mu mü ne neden nasıl nerede hangi kim kime kimde kadar sonra önce gibi göre daha en çok az her hiç bazı tüm bütün şey şeyler var yok mıyım misin değil ise eğer çünkü hem artık ise üzere karşı rağmen sadece yalnız bana beni ben sen siz biz onlar onun bunun şunun için hakkında nedir nasıl hangileri nelerdir mi acaba lütfen rica ediyorum`,
  es: `el la los las un una unos unas de del al a y e o u que en con por para sin sobre entre hasta desde hasta como cuando donde quien quienes cual cuales su sus mi mis tu tus nuestro nuestra nuestros nuestras este esta estos estas ese esa esos esas lo le les se me te nos os yo tú él ella ustedes ellos ellas es son fue fueron ser estar hay tiene tienen puede pueden muy más menos pero sino porque aunque también tampoco ya todavía no sí cómo qué cuál cuáles quién dónde cuándo`,
  fr: `le la les un une des de du au aux et ou mais donc or ni car que qui quoi dont où quand comment pourquoi avec sans pour par sur sous dans entre vers chez est sont était étaient être avoir a ont ai as avons avez peux peut peuvent ce cet cette ces mon mes ton tes son ses notre nos votre vos leur leurs je tu il elle on nous vous ils elles se sa ne pas plus moins très trop bien aussi encore déjà alors si oui non`,
  de: `der die das den dem des ein eine einen einem einer eines und oder aber doch sondern denn weil dass wenn als wie wo wer was wieso warum welche welcher welches mit ohne für gegen über unter zwischen durch bei nach von zu aus auf an in im am ist sind war waren wird werden wurde wurden hat haben hatte hatten kann können konnte konnten muss müssen soll sollen will wollen ich du er sie es wir ihr mein meine dein deine sein seine ihre unser unsere nicht kein keine auch noch schon nur sehr mehr weniger wie was wer wo wann`,
  pt: `o a os as um uma uns umas de do da dos das em no na nos nas por pelo pela para com sem sobre entre até desde como quando onde quem qual quais que se me te nos vos seu sua seus suas meu minha meus minhas este esta estes estas esse essa esses essas isso isto aquele aquela é são foi foram ser estar tem têm pode podem muito mais menos mas porém porque também já ainda não sim então`,
  ru: `и или а но да что чтобы как когда где куда откуда кто кого кому чем о об обо в во на за под над к ко с со из для без при по до после между через также ещё еще уже только очень более менее много мало это этот эта эти тот та те я ты он она оно мы вы они меня тебя его её нас вас их мне тебе ему ей нам вам им мой моя моё мои твой твоя свой своя свои есть был была было были быть будет будут может могут можно нельзя`,
  ar: `في من على إلى عن مع هذا هذه ذلك تلك التي الذي الذين اللذان اللتان ما ماذا من من هو هي هم هن أنا أنت أنتم نحن كان كانت يكون تكون هل كيف لماذا أين متى أي أيها يا و أو ثم بل لكن حتى إذا إذ قد لقد لم لن لا ما غير بين بعد قبل عند لدى كل بعض أي هو وهي وهو وهي عن`,
  hi: `का की के को में से पर और या तथा एवं है हैं था थी थे होना होता होती होते करने करता करती करते किया गया गई गए एक इस उस इन उन यह वह ये वे जो कि क्यों कैसे कब कहाँ कौन क्या नहीं ना भी ही तो से हम आप मैं तुम वह यह कोई कुछ सब बहुत अधिक कम लिए साथ बिना द्वारा तक दिए अपने अपनी अपना`,
  zh: `的 了 和 是 就 都 而 及 与 着 或 一个 没有 我们 你们 他们 她们 它们 这个 那个 这些 那些 在 有 我 你 他 她 它 这 那 为 与 以 于 之 其 被 把 让 给 对 从 到 由 向 并 且 但 但是 因为 所以 如果 虽然 还是 或者 以及 什么 怎么 如何 为什么 哪个 哪些 哪里 是否 可以 能 会 要 不 没 很 更 最 也 还 又 已 已经 正在 将 把 关于 对于 通过 使用 进行 包括 以及 比如 例如`,
};

export const STOPWORDS = Object.fromEntries(
  Object.entries(LISTS).map(([locale, words]) => [
    locale,
    new Set(words.split(/\s+/).filter(Boolean).map((w) => foldToken(w))),
  ]),
);

export const ALL_STOPWORDS = new Set(Object.values(STOPWORDS).flatMap((s) => [...s]));

export function stopwordsForLocale(locale) {
  return STOPWORDS[locale] ?? STOPWORDS.en;
}
