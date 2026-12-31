/**
 * Canonical country recognition for multilingual search (Phase 9 relevance).
 *
 * The Clinical Trials Hub publishes verified trial locations (JSON-LD
 * `MedicalStudy.studyLocation` Country names) and the index stores canonical
 * ISO 3166-1 alpha-2 ids in document trial metadata. This module maps:
 *  - verified trial country names (any of the 10 supported locales) -> ISO id
 *  - natural-language country mentions in queries (any supported language,
 *    accents optional, common inflections/aliases) -> ISO id
 *
 * Uses the built-in ICU `Intl.DisplayNames` data (no network/dependency) for
 * all ISO regions in the 10 supported locales, plus curated common aliases.
 */
export const COUNTRY_LOCALES = ['en', 'tr', 'zh', 'hi', 'es', 'fr', 'de', 'pt', 'ru', 'ar'];

const ISO_CODES = `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.split(' ');

const EXTRA_ALIASES = {
  TR: [
    'Turkey', 'Turkiye', 'Türkiye', 'Turkish', 'Türk', 'Turchia',
    'تürkiye', 'तुर्की', 'तुर्किये', 'तुर्किए', 'تركية',
  ],
  US: [
    'USA', 'United States of America', 'America', 'American',
    'EE.UU.', 'EEUU', 'Estados Unidos de América', 'Estados Unidos da América',
    'США', 'Соединённые Штаты Америки', 'Соединенные Штаты Америки', 'Америка',
    'ABD', 'Amerika', 'Amerika Birleşik Devletleri',
    'États-Unis d’Amérique', 'Etats-Unis d’Amerique',
    'Vereinigte Staaten von Amerika', 'Vereinigten Staaten von Amerika', 'Vereinigten Staaten',
    'أمريكا', 'الولايات المتحدة الأمريكية',
    '美利坚合众国', '美利堅合眾國', 'अमेरिका', 'संयुक्त राज्य अमेरिका', 'यूएसए',
  ],
  GB: [
    'UK', 'Great Britain', 'Britain', 'British', 'England', 'English',
    'İngiltere', 'İngiliz', 'Birleşik Krallık',
    'Gran Bretaña', 'Inglaterra', 'Reino Unido', 'Británico',
    'Grande-Bretagne', 'Angleterre', 'Royaume-Uni', 'Britannique',
    'Großbritannien', 'Grossbritannien', 'England', 'Vereinigtes Königreich', 'Vereinigten Königreich', 'Britisch',
    'Grã-Bretanha', 'Inglaterra', 'Reino Unido', 'Britânico',
    'Британия', 'Англия', 'Великобритания', 'Британский',
    'بريطانيا', 'إنجلترا', 'المملكة المتحدة', 'الإنجليزية',
    '大不列颠', '大不列顛', '英格兰', '英格蘭',
    'ब्रिटेन', 'इंग्लैंड', 'यूनाइटेड किंगडम', 'ब्रिटिश',
  ],
  CN: [
    'China', 'Chinese', 'PRC', 'Mainland China', 'People\'s Republic of China',
    'Çin', 'Çinli', 'Chine', 'Chinois', 'Chinesisch', 'Китай', 'Китайская Народная Республика', 'Китайский',
    '中国', '中国大陆', '中國大陸', '中华', 'চীন',
  ],
  HK: ['Hong Kong', 'Hong Kong SAR', 'Hong Kong SAR China', 'Hongkong', 'Hong Kong S.A.R.', '香港', '中国香港', '中國香港', '香港特别行政区'],
  TW: ['Taiwan', 'Taiwanese', 'Chinese Taipei', '台湾', '台灣', '臺灣', '中华民国', '中華民國'],
  KR: [
    'Korea', 'South Korea', 'Republic of Korea', 'S. Korea', 'Korean',
    'Güney Kore', 'Kore', 'Corée du Sud', 'Südkorea', 'Coreia do Sul', 'Южная Корея', 'Республика Корея', 'Корея',
    'كوريا الجنوبية', 'كوريا', '韩国', '南韩', '南韓', 'दक्षिण कोरिया', 'कोरिया',
  ],
  RU: [
    'Russia', 'Russian Federation', 'Russian', 'Россия', 'РФ', 'Российская Федерация', 'Русский',
    'Rusya', 'Russie', 'Russland', 'Rússia', 'روسيا', '俄罗斯', '俄国', 'रूस', 'रूसी',
  ],
  NL: ['Netherlands', 'The Netherlands', 'Holland', 'Dutch', 'Hollanda', 'Hollande', 'Niederlande', 'Niederlanden', 'Holanda', 'Нидерланды', 'Голландия', 'هولندا', '荷兰', '荷蘭', 'नीदरलैंड', 'हॉलैंड'],
  DE: ['Germany', 'German', 'Deutschland', 'Deutsch', 'Almanya', 'Alman', 'Allemagne', 'Allemand', 'Alemania', 'Alemán', 'Alemanha', 'Alemão', 'Германия', 'Немецкий', 'ألمانيا', '德国', '德國', 'जर्मनी', 'जर्मन'],
  FR: ['France', 'French', 'Fransa', 'Fransız', 'Frankreich', 'Französisch', 'Francia', 'Francés', 'França', 'Francês', 'Франция', 'Французский', 'فرنسا', '法国', '法國', 'फ़्रांस', 'फ्रांस', 'फ्रेंच'],
  ES: ['Spain', 'Spanish', 'İspanya', 'İspanyol', 'Espagne', 'Espagnol', 'Spanien', 'Spanisch', 'España', 'Español', 'Espanha', 'Espanhol', 'Испания', 'Испанский', 'إسبانيا', '西班牙', 'स्पेन', 'स्पेनिश'],
  IT: ['Italy', 'Italian', 'İtalya', 'İtalyan', 'Italie', 'Italien', 'Italienisch', 'Italia', 'Italiano', 'Itália', 'Италия', 'Итальянский', 'إيطاليا', '意大利', 'इटली', 'इतालवी'],
  JP: ['Japan', 'Japanese', 'Japonya', 'Japon', 'Japonais', 'Japanisch', 'Japón', 'Japonês', 'Япония', 'Японский', 'اليابان', '日本', 'जापान', 'जापानी'],
  CA: ['Canada', 'Canadian', 'Kanada', 'Kanadalı', 'Canadien', 'Kanadier', 'Canadiense', 'Canadense', 'Канада', 'Канадский', 'كندا', '加拿大', 'कनाडा', 'कनाडाई'],
  AU: ['Australia', 'Australian', 'Avustralya', 'Avustralyalı', 'Australie', 'Australien', 'Australier', 'Austrália', 'Австралия', 'Австралийский', 'أستراليا', '澳大利亚', '澳洲', 'ऑस्ट्रेलिया', 'ऑस्ट्रेलियाई'],
  BE: ['Belgium', 'Belgian', 'Belçika', 'Belçikalı', 'Belgique', 'Belgien', 'Bélgica', 'Belga', 'Бельгия', 'Бельгийский', 'بلجيكا', '比利时', 'बेल्जियम'],
  PL: ['Poland', 'Polish', 'Polonya', 'Polonyalı', 'Pologne', 'Polen', 'Polonia', 'Polonês', 'Польша', 'Польский', 'بولندا', '波兰', 'पोलैंड'],
  IL: ['Israel', 'Israeli', 'İsrail', 'İsrailli', 'Israël', 'Israelí', 'Израиль', 'إسرائيل', '以色列', 'इज़राइल'],
  JO: ['Jordan', 'Jordanian', 'Ürdün', 'Ürdünlü', 'Jordanie', 'Jordania', 'Jordânia', 'Иордания', 'الأردن', '约旦', 'जॉर्डन'],
  IE: ['Ireland', 'Irish', 'İrlanda', 'İrlandalı', 'Irlande', 'Irlanda', 'Irlandês', 'Ирландия', 'أيرلندا', '爱尔兰', 'आयरलैंड'],
  SE: ['Sweden', 'Swedish', 'İsveç', 'İsveçli', 'Suède', 'Schweden', 'Suecia', 'Suécia', 'Швеция', 'Швеции', 'السويد', '瑞典', 'स्वीडन'],
  DK: ['Denmark', 'Danish', 'Danimarka', 'Danimarkalı', 'Danemark', 'Dänemark', 'Dinamarca', 'Дания', 'الدانمرك', '丹麦', 'डेनमार्क'],
  UA: ['Ukraine', 'Ukrainian', 'Ukrayna', 'Ukraynalı', 'Ukraine', 'Ukrainisch', 'Ucrania', 'Ucrânia', 'Украина', 'Украине', 'أوكرانيا', '乌克兰', 'यूक्रेन'],
  RU_ALIASES_END: [],
  BY: ['Belarus', 'Belarusian', 'Belarusça', 'Biélorussie', 'Belarus', 'Bielorrusia', 'Bielorrússia', 'Беларусь', 'Белоруссия', 'بيلاروس', '白俄罗斯', 'बेलारूस'],
  RS: ['Serbia', 'Serbian', 'Sırbistan', 'Sırp', 'Serbie', 'Serbien', 'Serbia', 'Servia', 'Сербия', 'Сербии', 'صربيا', '塞尔维亚', 'सर्बिया'],
  GE: ['Georgia', 'Georgian', 'Gürcistan', 'Gürcü', 'Géorgie', 'Georgien', 'Geórgia', 'Грузия', 'Грузии', 'جورجيا', '格鲁吉亚', 'जॉर्जिया'],
  NZ: ['New Zealand', 'New Zealander', 'Yeni Zelanda', 'Nouvelle-Zélande', 'Neuseeland', 'Nueva Zelanda', 'Nova Zelândia', 'Новая Зеландия', 'نيوزيلندا', '新西兰', 'न्यूज़ीलैंड'],
  PR: ['Puerto Rico', 'Puerto Rican', 'Porto Riko', 'Porto Rico', 'Пуэрто-Рико', 'بورتوريكو', '波多黎各', 'पोर्टो रिको'],
};
// Remove accidental placeholder key.
delete EXTRA_ALIASES.RU_ALIASES_END;

const STRICT_CASE_ALIASES = {
  US: [/\bUS\b/u, /\bU\.S\.(?:A\.)?\b/u, /\bUSA\b/u, /\bABD\b/u],
  GB: [/\bUK\b/u, /\bU\.K\.\b/u],
  AE: [/\bUAE\b/u, /\bU\.A\.E\.\b/u],
};

function normalizeCountryText(raw) {
  // Fold Turkish dotted/dotless I before lowercasing so capital İ does not leave
  // a combining dot behind (e.g. İspanya -> ispanya, İtalya -> italya).
  let s = String(raw ?? '').normalize('NFKC')
    .replace(/İ/g, 'i').replace(/I/g, 'i').replace(/ı/g, 'i')
    .toLowerCase();
  // Arabic: strip harakat/tatweel and fold alef/ya/ta-marbuta variants.
  s = s
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\u093C]/g, '');
  // Latin/Cyrillic diacritics fold without destroying Devanagari/Arabic marks.
  s = s.replace(/[\p{Script=Latin}\p{Script=Cyrillic}]+/gu, (seg) => seg.normalize('NFD').replace(/\p{M}+/gu, ''));
  s = s
    .replace(/ß/g, 'ss').replace(/đ/g, 'd').replace(/ø/g, 'o').replace(/ł/g, 'l')
    .replace(/æ/g, 'ae').replace(/œ/g, 'oe').replace(/ё/g, 'е');
  s = s
    .replace(/[’'`´.]/g, '')
    .replace(/[-‐‑‒–—―_/\\]+/g, ' ')
    .replace(/[(),;:!?¿¡"“”«»()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

function isNonSpacedScriptAlias(alias) {
  return /[\p{Script=Han}\p{Script=Arabic}\p{Script=Devanagari}]/u.test(alias);
}

function buildAliasIndex() {
  const entries = []; // { id, alias, kind: 'token'|'phrase'|'substring', strictPrefix: boolean }
  const exactMap = new Map(); // normalized name -> Set(id)
  const seen = new Set();
  const addAlias = (id, alias, source = 'auto') => {
    const norm = normalizeCountryText(alias);
    if (!norm) return;
    if (!exactMap.has(norm)) exactMap.set(norm, new Set());
    exactMap.get(norm).add(id);
    const key = `${id}|${norm}`;
    if (seen.has(key)) return;
    seen.add(key);
    const kind = norm.includes(' ') ? 'phrase' : (isNonSpacedScriptAlias(norm) ? 'substring' : 'token');
    entries.push({ id, alias: norm, kind, source });
    if (kind === 'token' && /\p{Script=Cyrillic}/u.test(norm) && norm.length >= 4 && /[аяьй]$/u.test(norm)) {
      const stem = norm.slice(0, -1);
      if (stem.length >= 4 && !seen.has(`${id}|${stem}`)) {
        seen.add(`${id}|${stem}`);
        entries.push({ id, alias: stem, kind: 'token-stem', source: `${source}:stem` });
      }
    }
  };

  for (const locale of COUNTRY_LOCALES) {
    let displayNames;
    try { displayNames = new Intl.DisplayNames([locale], { type: 'region' }); } catch { displayNames = null; }
    if (!displayNames) continue;
    for (const code of ISO_CODES) {
      let name;
      try { name = displayNames.of(code); } catch { name = null; }
      if (!name || name === code || /unknown/i.test(name)) continue;
      addAlias(code, name);
    }
  }
  for (const code of ISO_CODES) {
    for (const alias of EXTRA_ALIASES[code] || []) addAlias(code, alias, 'extra');
  }
  // Sort longer aliases first so a token like "nigeria" matches Nigeria, not Niger.
  entries.sort((a, b) => b.alias.length - a.alias.length || a.alias.localeCompare(b.alias));
  return { entries, exactMap };
}

let indexCache = null;
function getIndex() {
  if (!indexCache) indexCache = buildAliasIndex();
  return indexCache;
}

/** Return ISO alpha-2 country ids recognized in a query/string (deterministic). */
export function detectCountries(rawText) {
  const raw = String(rawText ?? '');
  if (!raw.trim()) return [];
  const norm = normalizeCountryText(raw);
  if (!norm) return [];
  const { entries } = getIndex();
  const isWordChar = (ch) => Boolean(ch) && /[\p{L}\p{N}]/u.test(ch);
  const wordMatches = [...norm.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({
    text: m[0], start: m.index, end: m.index + m[0].length,
  }));
  const matches = [];
  const addSpanMatch = (id, start, end, alias) => matches.push({ id, start, end, alias });
  for (const entry of entries) {
    const alias = entry.alias;
    if (entry.kind === 'substring') {
      let from = 0;
      while (from < norm.length) {
        const idx = norm.indexOf(alias, from);
        if (idx < 0) break;
        addSpanMatch(entry.id, idx, idx + alias.length, alias);
        from = idx + Math.max(1, alias.length);
      }
    } else if (entry.kind === 'phrase') {
      let from = 0;
      while (from < norm.length) {
        const idx = norm.indexOf(alias, from);
        if (idx < 0) break;
        if (!isWordChar(norm[idx - 1]) && !isWordChar(norm[idx + alias.length])) {
          addSpanMatch(entry.id, idx, idx + alias.length, alias);
        }
        from = idx + Math.max(1, alias.length);
      }
    } else {
      for (const word of wordMatches) {
        const exact = word.text === alias;
        const prefixed = alias.length >= 4 && word.text.startsWith(alias)
          && word.text.length <= alias.length + (entry.kind === 'token-stem' ? 5 : 6);
        if (exact || prefixed) addSpanMatch(entry.id, word.start, word.start + alias.length, alias);
      }
    }
  }
  // Drop nested matches such as "中国" inside "中国香港特别行政区" when the
  // longer verified country name identifies a different country (HK).
  const kept = matches.filter((m) => !matches.some((n) => n.id !== m.id
    && n.start <= m.start && n.end >= m.end
    && (n.end - n.start) > (m.end - m.start)));
  const hits = new Set(kept.map((m) => m.id));
  for (const [id, patterns] of Object.entries(STRICT_CASE_ALIASES)) {
    if (patterns.some((re) => re.test(raw))) hits.add(id);
  }
  return [...hits].sort();
}

/** Map one verified location name (e.g. JSON-LD studyLocation Country) to an ISO id. */
export function normalizeCountryName(rawName) {
  const norm = normalizeCountryText(rawName);
  if (!norm) return null;
  const { exactMap } = getIndex();
  const exact = exactMap.get(norm);
  if (exact && exact.size === 1) return [...exact][0];
  if (exact && exact.size > 1) return [...exact].sort()[0];
  const detected = detectCountries(rawName);
  return detected.length === 1 ? detected[0] : null;
}

/** Localized display name (used by audit reports/tests; not exposed via public API). */
export function getLocalizedCountryName(id, locale = 'en') {
  const code = String(id || '').toUpperCase();
  const loc = COUNTRY_LOCALES.includes(locale) ? locale : 'en';
  try {
    const name = new Intl.DisplayNames([loc], { type: 'region' }).of(code);
    if (name && name !== code && !/unknown/i.test(name)) return name;
  } catch { /* ignore */ }
  return code;
}

export function isValidCountryId(id) {
  return typeof id === 'string' && /^[A-Z]{2}$/.test(id) && ISO_CODES.includes(id);
}

export function listCountryIds() {
  return [...ISO_CODES];
}
