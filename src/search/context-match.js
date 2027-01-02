/**
 * Deterministic external/regulatory query context matching (Phase 9 final fix).
 *
 * Multilingual, source-grounded relevance guard for drug queries that ask about
 * a verified regulator, country/region, document topic (approval, reimbursement,
 * distribution, orphan designation, safety alert, clinical trial) or news:
 *  - query terms are recognized across all 10 supported languages;
 *  - a source must contain the queried concept in its published primary metadata
 *    or in an actual chunk sentence that also mentions the drug;
 *  - a regulator named only incidentally in another agency's sentence is not
 *    treated as that agency's decision;
 *  - no drug-specific branches and no generated content.
 */
import { detectCountries } from './countries.js';
import { detectDrugGroups } from './identifiers.js';
import { hasClinicalTrialCue } from './intents.js';
import { textMentionsAnyAlias } from './drug-aliases.js';
import {
  splitCompleteSentences,
  isBoilerplateSentence,
  isQuestionLikeSentence,
  EXCERPT_MAX_CODE_POINTS,
} from './excerpts.js';

const REGULATOR_PATTERNS = {
  FDA: [
    /(?<![\p{L}\p{N}])FDA(?![\p{L}\p{N}])/iu,
    /Food\s+and\s+Drug\s+Administration/iu,
    /Food\s*&\s*Drug\s+Administration/iu,
    /Administraci[oó]n\s+de\s+(?:Alimentos\s+y\s+Medicamentos|Drogas\s+y\s+Alimentos)/iu,
    /Ag[êe]ncia\s+(?:Americana\s+de\s+)?Alimentos\s+e\s+Medicamentos/iu,
    /Administra[çc][ãa]o\s+de\s+Alimentos\s+e\s+Medicamentos/iu,
    /Agence\s+(?:am[ée]ricaine\s+)?des\s+produits\s+alimentaires\s+et\s+m[ée]dicament(?:aux|eux)/iu,
    /(?:US|U\.S\.)?-?Arzneimittelbeh[öo]rde/iu,
    /(?:US|U\.S\.)?\s*Food\s+and\s+Drug\s+Administration/iu,
    /ABD\s+G[ıi]da\s+ve\s+[İI]la[çc]\s+(?:Dairesi|Kurumu)/iu,
    /G[ıi]da\s+ve\s+[İI]la[çc]\s+(?:Dairesi|Kurumu)/iu,
    /[إا]دارة\s+الغذاء\s+والدواء/iu,
    /الإدارة\s+الأمريكية\s+للأغذية\s+والأدوية/iu,
    /美国食品药品监督管理局|美國食品藥品監督管理局|美国食品药品管理局|美國食品藥品管理局|美国食品和药物管理局|美國食品和藥物管理局/u,
    /Управление\s+по\s+(?:санитарному\s+надзору\s+за\s+качеством\s+)?(?:пищевых\s+продуктов|продуктов|продовольствию)\s+и\s+(?:лекарственных\s+средств|лекарств|медикаментов|медицинских\s+изделий)/iu,
    /Управление\s+по\s+контролю\s+за\s+продуктами\s+и\s+лекарствами/iu,
    /एफडीए/u,
    /अमेरिकी\s+खाद्य\s+(?:एवं|और)\s+औषधि\s+प्रशासन/u,
    /(?:खाद्य\s+और\s+औषधि\s+प्रशासन)/u,
  ],
  EMA: [
    /(?<![\p{L}\p{N}])EMA(?![\p{L}\p{N}])/iu,
    /European\s+Medicines\s+Agency/iu,
    /Agence\s+europ[ée]enne\s+des\s+m[ée]dicaments/iu,
    /Ag[êe]ncia\s+Europeia\s+de\s+Medicamentos/iu,
    /Agencia\s+Europea\s+de\s+Medicamentos/iu,
    /Europ[äa]ische\s+Arzneimittel(?:-?Agentur|beh[öo]rde)/iu,
    /Avrupa\s+[İI]la[çc]\s+(?:Ajans[ıi]|Kurumu)/iu,
    /Европейск\p{L}*\s+агентств\p{L}*\s+(?:по\s+)?лекарственн\p{L}*\s+средств\p{L}*/iu,
    /Европейск\p{L}*\s+лекарственн\p{L}*\s+агентств\p{L}*/iu,
    /وكالة\s+الأدوية\s+الأوروبية/iu,
    /الوكالة\s+الأوروبية\s+للأدوية/iu,
    /欧洲药品管理局|歐洲藥品管理局|欧洲药物管理局|歐洲藥物管理局|欧洲药品局|歐洲藥品局/u,
    /यूरोपीय\s+(?:औषधि|दवा|चिकित्सा)\s+एजेंसी/u,
    /यूरोपीयन\s+मेडिसिन्स\s+एजेंसी/u,
    /ईएमए/u,
  ],
  MHRA: [
    /(?<![\p{L}\p{N}])MHRA(?![\p{L}\p{N}])/iu,
    /Medicines\s+and\s+Healthcare\s+[Pp]roducts\s+Regulatory\s+Agency/iu,
    /Medicines\s+and\s+Healthcare\s+products\s+Regulatory\s+Agency/iu,
    /Agencia\s+Reguladora\s+de\s+Medicamentos\s+y\s+Productos\s+Sanitarios/iu,
    /Agence\s+de\s+r[ée]glementation\s+des\s+m[ée]dicaments\s+et\s+des\s+produits\s+de\s+sant[ée]/iu,
    /Agentur\s+f[üu]r\s+Arzneimittel\s*-?\s*und\s+Gesundheitsprodukte/iu,
    /Arzneimittel\s*-?\s*und\s+Gesundheitsprodukte\s*-?\s*Regulierungsbeh[öo]rde/iu,
    /Ag[êe]ncia\s+Reguladora\s+de\s+Medicamentos\s+e\s+Produtos\s+de\s+Sa[úu]de/iu,
    /[İI]la[çc]\s+ve\s+Sa[ğg]l[ıi]k\s+[ÜU]r[üu]nleri\s+D[üu]zenleme\s+Kurumu/iu,
    /Агентство\s+по\s+регулированию\s+лекарственных\s+средств\s+и\s+(?:медицинских\s+изделий|продуктов\s+здравоохранения)/iu,
    /وكالة\s+تنظيم\s+الأدوية\s+(?:والمنتجات\s+الصحية|ومنتجات\s+الرعاية\s+الصحية)/iu,
    /英国药品和保健产品监管署|英國藥品和保健產品監管署|英国药品和保健品监管局|英國藥品和保健品監管局|英国药品和医疗产品监管署|英國藥品和醫療產品監管署/u,
    /एमएचआरए/u,
    /(?:यूके\s+)?दवा\s+और\s+स्वास्थ्य\s+देखभाल\s+उत्पाद\s+नियामक\s+एजेंसी/u,
  ],
  HEALTH_CANADA: [
    /Health\s+Canada/iu,
    /Sant[ée]\s+Canada/iu,
    /Salud\s+Canad[áa]/iu,
    /Sa[ğg]l[ıi]k\s+Kanada/iu,
    /Kanada\s+Sa[ğg]l[ıi]k/iu,
    /Kanadische\s+Gesundheitsbeh[öo]rde/iu,
    /Gesundheitsbeh[öo]rde\s+Kanada/iu,
    /(?:Minist[ée]rio|Autoridade)\s+da\s+Sa[úu]de\s+do\s+Canad[áa]/iu,
    /Sa[úu]de\s+Canad[áa]/iu,
    /Министерство\s+здравоохранения\s+Канады/iu,
    /Минздрав\s+Канады/iu,
    /Агентство\s+здравоохранения\s+Канады/iu,
    /وزارة\s+الصحة\s+الكندية/iu,
    /هيئة\s+الصحة\s+الكندية/iu,
    /الصحة\s+كندا/iu,
    /加拿大卫生部|加拿大衛生部|加拿大健康局|加拿大衞生部|加拿大卫生署/u,
    /हेल्थ\s+कनाडा/u,
    /कनाडा\s+(?:स्वास्थ्य\s+विभाग|का\s+स्वास्थ्य\s+मंत्रालय|स्वास्थ्य\s+एजेंसी)/u,
  ],
  PMDA: [
    /(?<![\p{L}\p{N}])PMDA(?![\p{L}\p{N}])/iu,
    /Pharmaceuticals?\s+and\s+Medical\s+Devices\s+Agency/iu,
    /Agence\s+japonaise\s+des\s+produits\s+pharmaceutiques\s+et\s+des\s+dispositifs\s+m[ée]dicaux/iu,
    /Agencia\s+(?:japonesa\s+de\s+)?Productos\s+Farmac[ée]uticos\s+y\s+Dispositivos\s+M[ée]dicos/iu,
    /Agenzia\s+(?:giapponese\s+del\s+farmaco|giapponese\s+del\s+farmaco\s+e\s+dei\s+dispositivi\s+medici)/iu,
    /Japanische\s+(?:Agentur|Beh[öo]rde)\s+f[üu]r\s+Arzneimittel\s+und\s+Medizinprodukte/iu,
    /Ag[êe]ncia\s+(?:de\s+|Japonesa\s+de\s+)?Medicamentos\s+e\s+Dispositivos\s+M[ée]dicos/iu,
    /Japonya\s+[İI]la[çc]\s+ve\s+T[ıi]bbi\s+Cihaz\s+(?:Ajans[ıi]|Kurumu)/iu,
    /Японское\s+агентство\s+по\s+(?:лекарственным\s+средствам|фармацевтике)\s+и\s+медицинским\s+изделиям/iu,
    /Управление\s+по\s+лекарственным\s+средствам\s+и\s+медицинским\s+изделиям\s+Японии/iu,
    /وكالة\s+(?:الأدوية|المستحضرات\s+الصيدلانية)\s+والأجهزة\s+الطبية\s+اليابانية/iu,
    /日本药品和医疗器械管理局|日本醫藥品醫療機器綜合機構|日本医药品医疗器械综合机构|日本藥品和醫療器械管理局/u,
    /जापानी\s+(?:औषधि|दवा)\s+और\s+चिकित्सा\s+उपकरण\s+एजेंसी/u,
    /पीएमडीए/u,
  ],
  SWISSMEDIC: [
    /Swiss\s?Medic/iu,
    /Swiss\s+Agency\s+for\s+Therapeutic\s+Products/iu,
    /Instituto\s+Suizo\s+de\s+Productos\s+Terap[ée]uticos/iu,
    /Institut\s+suisse\s+des\s+produits\s+th[ée]rapeutiques/iu,
    /Schweizer(?:ische)?s?\s+(?:Heilmittelinstitut|Arzneimittelbeh[öo]rde)/iu,
    /Schweizerische\s+Zulassungsbeh[öo]rde\s+f[üu]r\s+Heilmittel/iu,
    /Instituto\s+Su[íi][çc]o\s+de\s+Produtos\s+Terap[êe]uticos/iu,
    /Ag[êe]ncia\s+Su[íi][çc]a\s+de\s+Produtos\s+Terap[êe]uticos/iu,
    /Швейцарское\s+агентство\s+по\s+терапевтическим\s+продуктам/iu,
    /Швейцарское\s+агентство\s+по\s+лекарственным\s+средствам/iu,
    /سويس\s*ميديك/iu,
    /المعهد\s+السويسري\s+للمنتجات\s+العلاجية/iu,
    /瑞士(?:治疗产品管理局|藥品管理局|药品管理局|治療產品管理局)/u,
    /स्विसमेडिक/u,
    /स्विस\s+एजेंसी\s+फॉर\s+थेराप्यूटिक\s+प्रोडक्ट्स/u,
    /[İI]svi[çc]re\s+(?:Terap[öo]tik\s+[ÜU]r[üu]nler\s+Ajans[ıi]|[İI]la[çc]\s+Kurumu)/iu,
  ],
  NICE: [
    /(?<![\p{L}\p{N}])NICE(?![\p{L}\p{N}])/iu,
    /National\s+Institute\s+for\s+Health\s+and\s+(?:Care|Clinical)\s+Excellence/iu,
    /Instituto\s+Nacional\s+para\s+la\s+Excelencia\s+en\s+Salud\s+y\s+Atenci[oó]n/iu,
    /Institut\s+national\s+d['’]excellence\s+en\s+sant[ée]\s+et\s+en\s+soins/iu,
    /Nationales\s+Institut\s+f[üu]r\s+Gesundheit\s+und\s+Versorgung/iu,
    /Instituto\s+Nacional\s+de\s+Excel[êe]ncia\s+em\s+Sa[úu]de\s+e\s+Cuidados/iu,
    /Национальный\s+институт\s+(?:здравоохранения\s+и\s+передового\s+опыта|здоровья\s+и\s+совершенства)/iu,
    /المعهد\s+الوطني\s+للتميز\s+في\s+(?:الصحة\s+والرعاية|الرعاية\s+الصحية\s+والاجتماعية)/iu,
    /英国国家卫生与临床优化研究所|英國國家衛生與臨床優化研究所|英国国家卫生与护理卓越研究所/u,
    /राष्ट्रीय\s+(?:स्वास्थ्य\s+और\s+देखभाल|स्वास्थ्य\s+और\s+देखभाल)\s+उत्कृष्टता\s+संस्थान/u,
    /Ulusal\s+Sa[ğg]l[ıi]k\s+ve\s+Bak[ıi]m\s+M[üu]kemmelli[ğg]i\s+Enstit[üu]s[üu]/iu,
  ],
  INESSS: [
    /(?<![\p{L}\p{N}])INESSS(?![\p{L}\p{N}])/iu,
    /Institut\s+national\s+d['’]excellence\s+en\s+sant[ée]\s+et\s+en\s+services\s+sociaux/iu,
    /National\s+Institute\s+of\s+Excellence\s+in\s+Health\s+and\s+Social\s+Services/iu,
    /Instituto\s+Nacional\s+de\s+Excelencia\s+en\s+Salud\s+y\s+Servicios\s+Sociales/iu,
    /المعهد\s+الوطني\s+للتميز\s+في\s+الرعاية\s+الصحية\s+والاجتماعية/iu,
  ],
  EC: [
    /European\s+Commission/iu,
    /Commission\s+europ[ée]enne/iu,
    /Comisi[oó]n\s+Europea/iu,
    /Comiss[ãa]o\s+Europeia/iu,
    /Europ[äa]ische\s+Kommission/iu,
    /Avrupa\s+Komisyonu/iu,
    /AB\s+Komisyonu/iu,
    /Европейская\s+комиссия/iu,
    /المفوضية\s+الأوروبية/iu,
    /欧盟委员会|歐盟委員會|欧洲委员会|歐洲委員會/u,
    /यूरोपीय\s+आयोग/u,
    /(?<![\p{L}\p{N}])EC(?![\p{L}\p{N}])/iu,
  ],
  TGA: [
    /(?<![\p{L}\p{N}])TGA(?![\p{L}\p{N}])/iu,
    /Therapeutic\s+Goods\s+Administration/iu,
    /Administraci[oó]n\s+de\s+Productos\s+Terap[ée]uticos/iu,
    /Administration\s+des\s+produits\s+th[ée]rapeutiques/iu,
    /Administra[çc][ãa]o\s+de\s+Produtos\s+Terap[êe]uticos/iu,
    /Therapeutische\s+G[üu]terverwaltung/iu,
    /Управление\s+терапевтических\s+товаров/iu,
    /إدارة\s+السلع\s+العلاجية/iu,
    /澳大利亚治疗用品管理局|澳大利亞治療用品管理局|澳大利亚治疗商品管理局/u,
    /Terap[öo]tik\s+[ÜU]r[üu]nler\s+[İI]daresi/iu,
    /ऑस्ट्रेलियाई\s+चिकित्सीय\s+सामान\s+प्रशासन/u,
  ],
  NMPA: [
    /(?<![\p{L}\p{N}])NMPA(?![\p{L}\p{N}])/iu,
    /National\s+Medical\s+Products\s+Administration/iu,
    /国家药品监督管理局|國家藥品監督管理局|国家药监局|國家藥監局/u,
    /Administraci[oó]n\s+Nacional\s+de\s+Productos\s+M[ée]dicos/iu,
    /Administration\s+nationale\s+des\s+produits\s+m[ée]dicaux/iu,
    /Nationale\s+Medizinprodukteverwaltung/iu,
    /Administra[çc][ãa]o\s+Nacional\s+de\s+Produtos\s+M[ée]dicos/iu,
    /Национальное\s+управление\s+по\s+медицинским\s+продуктам/iu,
    /الإدارة\s+الوطنية\s+للمنتجات\s+الطبية/iu,
    /राष्ट्रीय\s+चिकित्सा\s+उत्पाद\s+प्रशासन/u,
    /Ulusal\s+T[ıi]bbi\s+[ÜU]r[üu]nler\s+[İI]daresi/iu,
  ],
  MFDS: [
    /(?<![\p{L}\p{N}])MFDS(?![\p{L}\p{N}])/iu,
    /Ministry\s+of\s+Food\s+and\s+Drug\s+Safety/iu,
  ],
};

const REGULATOR_JURISDICTIONS = {
  FDA: ['US'],
  EMA: ['EU'],
  MHRA: ['GB'],
  HEALTH_CANADA: ['CA'],
  PMDA: ['JP'],
  SWISSMEDIC: ['CH'],
  NICE: ['GB'],
  INESSS: ['CA'],
  EC: ['EU'],
  TGA: ['AU'],
  NMPA: ['CN'],
  MFDS: ['KR'],
};

const TOPIC_PATTERNS = {
  approval: [
    /\b(?:approv(?:e|ed|es|ing|al)?|authori[sz](?:e|ed|es|ing|ation)|marketing\s+authori[sz]ation|regulatory\s+approval|green\s+light|licens(?:e|ed|ing)|clearance)\b/iu,
    /(?:onay\p{L}*|ruhsat\p{L}*|izin\p{L}*|tescil\p{L}*)/iu,
    /\b(?:aprob\w*|autorizaci[oó]n\w*|autorizad[oa]s?|homologaci[oó]n|registro)\b/iu,
    /\b(?:approbation|approuv\w*|autorisation\w*|autoris\w*|homologation|mise\s+sur\s+le\s+march[ée])\b/iu,
    /\b(?:Zulassung\w*|zugelassen|Genehmigung\w*|genehmigt|Arzneimittelzulassung)\b/iu,
    /\b(?:aprova[çc][ãa]o|aprov\w*|autoriza[çc][ãa]o|autoriz\w*|homologa[çc][ãa]o)\b/iu,
    /(?:одобр\p{L}*|разреш\p{L}*|авторизаци\p{L}*|регистраци\p{L}*|лицензи\p{L}*)/iu,
    /(?:موافق\p{L}*|وافق\p{L}*|معتمد\p{L}*|اعتماد\p{L}*|[اإأ]عتماد\p{L}*|ترخيص\p{L}*|رخص\p{L}*|[اإأ]جاز\p{L}*)/iu,
    /(?:स्वीकृत[\p{L}\p{M}]*|स्वीकृति[\p{L}\p{M}]*|मंजूर[\p{L}\p{M}]*|मंजूरी[\p{L}\p{M}]*|अनुमोदन[\p{L}\p{M}]*|अनुमोदित[\p{L}\p{M}]*|अनुमति[\p{L}\p{M}]*|अधिकृत[\p{L}\p{M}]*)/iu,
    /(?:批准|获批|獲批|审批|審批|获准|獲准|核准|许可|許可|上市许可|上市許可|通过审批|通過審批)/u,
  ],
  reimbursement: [
    /\b(?:reimburs\w*|refund\w*|coverage\s+(?:decision|policy|scheme|for|of)|public\s+funding|reimbursement\s+(?:scheme|decision))\b/iu,
    /\bcover(?:s|ing)?\s+(?:the\s+)?(?:cost|costs|treatment|drug|medication|therapy|medicine)\b/iu,
    /(?:geri\s*[öo]dem\w*|geri\s*[öo]den\w*|(?:SGK|sosyal\s+g[üu]venlik\s+kurumu|sa[ğg]l[ıi]k\s+sigortas[ıi])[^.]{0,60}kar[şs][ıi]lan\w*)/iu,
    /\b(?:reembols\w*|plan\s+de\s+reembolso)\b|\bcobertura\s+(?:sanitaria|m[ée]dica|del\s+tratamiento|del\s+medicamento|de\s+salud|financiera|del\s+coste)\b|\bcubiert[oa]s?\s+por\s+(?:el\s+)?(?:seguro|sistema|plan|programa|sanidad|mutua|obra\s+social)\b|\bfinanciaci[oó]n\s+(?:p[úu]blica|sanitaria|del\s+tratamiento|del\s+medicamento)\b|\bfinanciad[oa]s?\s+por\s+(?:el\s+)?(?:sistema|seguro|estado|gobierno|sanidad)\b/iu,
    /\b(?:remboursement\w*|rembours[ée]e?s?|pris\s+en\s+charge|prise\s+en\s+charge)\b|\bcouverture\s+(?:sanitaire|m[ée]dicale|du\s+traitement|du\s+m[ée]dicament|par\s+l['’]assurance)\b|\bfinanc[ée]e?s?\s+par\s+(?:l['’]assurance|l['’][ée]tat|le\s+syst[èe]me|la\s+s[ée]curit[ée]\s+sociale)\b|\bfinancement\s+(?:public|du\s+traitement|de\s+la\s+prise)\b/iu,
    /\b(?:Erstattung\w*|Kostenerstattung\w*|erstattet|Verg[üu]tung\w*|Krankenkasse\w*|Kosten[üu]bernahme)\b|\b(?:von\s+den\s+Krankenkassen\s+|von\s+der\s+Krankenkasse\s+)?[üu]bernommen\s+werden\b/iu,
    /\b(?:reembolso\w*|reembolsad[oa]s?|custeio)\b|\bcobertura\s+(?:sanit[áa]ria|m[ée]dica|do\s+tratamento|do\s+medicamento|de\s+sa[úu]de)\b|\bcobert[oa]s?\s+por\s+(?:o\s+)?(?:sistema|seguro|plano|SNS|estado)\b|\bfinanciamento\s+(?:p[úu]blico|do\s+tratamento)\b/iu,
    /(?:возмещени\w*|возмеща\w*|возмести\w*|компенсаци\w*|компенсир\w*|покрыти\w*\s+(?:расходов|затрат|стоимости|лечения)|покрыва\w*\s+(?:расходы|затраты|стоимость)|оплат\w*\s+(?:лечения|препарата|стоимости)|финансирован\w*\s+(?:лечения|программы|за\s+сч[её]т))/iu,
    /(?:تعويض\p{L}*|سداد|كفالة|إعادة\s+الأموال|اعاده\s+الاموال|تغطية\s+(?:صحية|طبية|العلاج|الدواء|التأمين)|تغطيه\s+(?:صحيه|طبيه|العلاج|الدواء|التأمين))/iu,
    /(?:प्रतिपूर्ति[\p{L}\p{M}]*|पुनर्भुगतान[\p{L}\p{M}]*|कवरेज[\p{L}\p{M}]*|खर्च\s+की\s+प्रतिपूर्ति|वित्तीय\s+कवरेज)/iu,
    /(?:报销|報銷|医保|醫保|补偿|補償|费用补偿|費用補償|纳入医保|納入醫保)/u,
  ],
  distribution: [
    /\b(?:distribut\w*|supply\s+agreement|supply\s+and\s+distribution|commerciali[sz]\w*|sold|sales|launch(?:ed|ing)?|market(?:ing)?\s+rights?|licens(?:e|ed|ing)\s+agreement|access\s+to|expands?\s+access|available\s+in)\b/iu,
    /\b(?:distribution|supply|sold|sales|access|available\s+in)\b/iu,
    /(?:da[ğg][ıi]t[ıi]m\w*|da[ğg][ıi]t\w*|ticarile[şs]tir\w*|sat[ıi][şs]\w*|sat[ıi]lacak|pazarlama\w*|eri[şs]im\w*|tedarik\w*|lisans\w*|yay[ıi]l\w*)/iu,
    /\b(?:distribuci[oó]n|distribu\w*|comercializaci[oó]n|comercializ\w*|suministro|ventas?|venta|lanzamiento|acceso|disponible\s+en)\b/iu,
    /\b(?:distribution|distribu\w*|commercialisation|commercialis\w*|approvisionnement|fourniture|ventes?|vente|lancement|acc[èe]s|disponible\s+en)\b/iu,
    /\b(?:Vertrieb\w*|Distribution\w*|vermarkten|Vermarktung\w*|Liefer\w*|Verkauf\w*|verkauft|Markteinf[üu]hrung|Launch\w*|Zugang\w*|verf[üu]gbar\s+in)\b/iu,
    /\b(?:distribui[çc][ãa]o|distribu\w*|comercializa[çc][ãa]o|comercializ\w*|fornecimento|suprimento|vendas?|venda|lan[çc]amento|acesso|dispon[íi]vel\s+em)\b/iu,
    /(?:дистрибу\w*|распространени\w*|распределени\w*|поставк\w*|поставщ\w*|продаж\w*|реализаци\w*|коммерциализаци\w*|доступ\w*|запуск\w*)/iu,
    /(?:توزيع\p{L}*|تسويق\p{L}*|بيع\p{L}*|مبيعات|توريد\p{L}*|إمداد\p{L}*|اطلاق|إطلاق|إتاحة|اتاحة|وصول\p{L}*)/iu,
    /(?:वितरण[\p{L}\p{M}]*|वितरित|व्यावसायिकरण|बिक्री|विक्रय|आपूर्ति|लॉन्च|पहुंच|उपलब्धता)/iu,
    /(?:分销|分銷|分发|分發|配送|商业化|商業化|销售|銷售|上市|供应|供應|可及|可获|可獲|准入|推广|推廣)/u,
  ],
  orphan_designation: [
    /\b(?:orphan\s+(?:drug\s+)?(?:designation|status)|orphan\s+medicinal\s+product|orphan\s+status)\b/iu,
    /\b(?:orphan)\b/iu,
    /(?:yetim\s+(?:ila[çc]\s+)?(?:stat[üu]s[üu]|tasar[ıi]m\w*|ilac[ıi])|yetim\s+ila[çc]|yetim)/iu,
    /(?:medicamento\s+hu[ée]rfano|designaci[oó]n\s+(?:de\s+)?(?:medicamento\s+)?hu[ée]rfano|hu[ée]rfano)/iu,
    /(?:m[ée]dicament\s+orphelin|d[ée]signation\s+(?:de\s+)?m[ée]dicament\s+orphelin|orphelin\w*)/iu,
    /(?:Orphan[- ]?(?:Arzneimittel|Drug|Status)|orphan\w*)/iu,
    /(?:medicamento\s+[óo]rf[ãa]o|designa[çc][ãa]o\s+[óo]rf[ãa]|[óo]rf[ãa]o)/iu,
    /(?:орфанн\w*|статус\w*\s+орфанн\w*)/iu,
    /(?:يتيم\p{L}*|دواء\s+اليتيم|الأيتام)/iu,
    /(?:अनाथ\s+(?:औषधि|दवा)|अनाथ[\p{L}\p{M}]*)/iu,
    /(?:孤儿药|孤兒藥|罕用药|罕用藥|孤儿药资格|孤兒藥資格|孤儿药认定|孤兒藥認定)/u,
  ],
  safety_alert: [
    /\b(?:safety\s+(?:alert|warning|update|advice|notice|communication|concern)|alert|warning|adverse\s+(?:event|effect|reaction)|deaths?|fatal|mortalit\w*|recall|monitoring\s+(?:advice|recommendations?)|drug\s+safety)\b/iu,
    /\b(?:side\s+effect|risk)\b/iu,
    /(?:g[üu]venlik\s+(?:uyar[ıi]s[ıi]|bildirimi|g[üu]ncellemesi|tavsiyesi)|uyar[ıi]\p{L}*|[öo]l[üu]m\p{L}*|[öo]l[üu]mc[üu]l|risk|yan\s+etki|advers\s+olay|geri\s+[çc]a[ğg][ıi]rma|izleme\s+(?:tavsiyesi|[öo]nerisi))/iu,
    /(?:alerta\s+de\s+seguridad|alerta|advertencia|aviso\s+de\s+seguridad|actualizaci[oó]n\s+de\s+seguridad|fallecimientos?|muertes?|mortalidad|mortales|riesgo|efecto(?:s)?\s+secundario|reacci[oó]n\s+adversa|retirada|monitorizaci[oó]n)/iu,
    /(?:alerte\s+de\s+s[ée]curit[ée]|alerte|avertissement|mise\s+en\s+garde|d[ée]c[èe]s|mortalit[ée]|mortel|risque|effet\s+ind[ée]sirable|r[ée]action\s+ind[ée]sirable|retrait|surveillance)/iu,
    /(?<![\p{L}])(?:Sicherheitswarnung|Sicherheitshinweis|Sicherheitsupdate|Warnung|Warnhinweis|Todesf[äa]lle?|Tod|sterblich|Risiko|Nebenwirkung|unerw[üu]nschte\s+Arzneimittelwirkung|R[üu]ckruf|[ÜU]berwachung)(?![\p{L}])/iu,
    /(?:alerta\s+de\s+seguran[çc]a|alerta|aviso\s+de\s+seguran[çc]a|advert[êe]ncia|mortes?|[óo]bitos?|fatal|risco|efeito\s+colateral|rea[çc][ãa]o\s+adversa|recolhimento|monitoramento)/iu,
    /(?:предупреждени\w*\s+о\s+безопасност\w*|предупреждени\w*|оповещени\w*|смертельн\w*|смерт\w*|летальн\w*|риск\w*|побочн\w*|нежелательн\w*|отзыв\w*|мониторинг\w*)/iu,
    /(?:تنبيه\s+سلامة|تحذير\s+سلامة|تحذير\p{L}*|تنبيه\p{L}*|سلامة\p{L}*|وفيات|وفاة|مميت|خطر\p{L}*|أثر\s+جانبي|اثر\s+جانبي|آثار\s+جانبية|سحب\p{L}*|مراقبة)/iu,
    /(?:सुरक्षा\s+(?:चेतावनी|अलर्ट|अपडेट|सलाह)|चेतावनी[\p{L}\p{M}]*|मौत[\p{L}\p{M}]*|मृत्यु[\p{L}\p{M}]*|घातक|जोखिम|दुष्प्रभाव|प्रतिकूल\s+प्रतिक्रिया|वापसी|निगरानी)/iu,
    /(?:安全警示|安全警报|安全警告|安全性更新|预警|警告|死亡|致死|风险|風險|不良反应|不良反應|副作用|召回|监测|監測)/u,
  ],
  safety: [
    /\b(?:safety|side\s+effects?|adverse\s+(?:events?|effects?|reactions?)|risks?)\b/iu,
    /(?:g[üu]venlik|yan\s+etkiler?|advers\s+olay\w*|risk\w*)/iu,
    /(?:seguridad|efectos?\s+secundarios?|reacci[oó]n\s+adversa|riesgos?)/iu,
    /(?:s[ée]curit[ée]|effets?\s+ind[ée]sirables?|r[ée]actions?\s+ind[ée]sirables?|risques?)/iu,
    /(?:Sicherheit|Nebenwirkungen?|unerw[üu]nschte\s+Arzneimittelwirkungen?|Risiken?)/iu,
    /(?:seguran[çc]a|efeitos?\s+colaterais?|rea[çc][õo]es?\s+adversas?|riscos?)/iu,
    /(?:безопасност\w*|побочн\w*|нежелательн\w*|риск\w*)/iu,
    /(?:سلامة\p{L}*|أثر\s+جانبي|اثر\s+جانبي|آثار\s+جانبية|خطر\p{L}*)/iu,
    /(?:सुरक्षा[\p{L}\p{M}]*|दुष्प्रभाव|प्रतिकूल\s+प्रतिक्रिया|जोखिम)/iu,
    /(?:安全|副作用|不良反应|不良反應|风险|風險)/u,
  ],
  clinical_trial: [
    /\bclinical\s+(?:trial|trials|study|studies|research)\b/iu,
    /klinik\s+(?:ara[şs]t[ıi]rma|çal[ıi][şs]ma|deneme)\p{L}*/iu,
    /\bensayos?\s+cl[íi]nicos?\b|\bestudios?\s+cl[íi]nicos?\b|\binvestigaci[oó]n\s+cl[íi]nica\b/iu,
    /\bessais?\s+cliniques?\b|\b[ée]tudes?\s+cliniques?\b|\brecherche\s+clinique\b/iu,
    /\bklinische[rn]?\s+(?:Stud(?:ie|ien)|Pr[üu]fung(?:en)?)\b/iu,
    /\bensaios?\s+cl[íi]nicos?\b|\bestudos?\s+cl[íi]nicos?\b|\bpesquisa\s+cl[íi]nica\b/iu,
    /(?:клиническ\S*\s+(?:исследован|испытан)\S*|(?:исследован|испытан)\S*\s+клиническ\S*)/iu,
    /(?:تجرب(?:ة|ات)\s+سريري\S*|دراس(?:ة|ات)\s+سريري\S*|التجارب?\s+السريري\S*|الدراس\S*\s+السريري\S*)/iu,
    /(?:临床试验|臨床試驗|临床研究|臨床研究|试验|試驗)/u,
    /(?:नैदानिक\s+(?:परीक्षण|ट्रायल|अनुसंधान)|क्लिनिकल\s+(?:परीक्षण|ट्रायल|अनुसंधान))/iu,
  ],
};

const REGION_PATTERNS = {
  EU: [
    /\bEuropean\s+Union\b/iu,
    /(?<![\p{L}\p{N}])EU(?![\p{L}\p{N}])/u,
    /\bUnion\s+europ[ée]enne\b/iu,
    /\bUni[oó]n\s+Europea\b/iu,
    /\bUni[ãa]o\s+Europeia\b/iu,
    /\bEurop[äa]ische\s+Union\b/iu,
    /\bAvrupa\s+Birli[ğg]i\b/iu,
    /(?<![\p{L}\p{N}])AB(?![\p{L}\p{N}])/u,
    /(?<![\p{L}\p{N}])UE(?![\p{L}\p{N}])/u,
    /Европейский\s+союз/iu,
    /(?<![\p{L}\p{N}])ЕС(?![\p{L}\p{N}])/u,
    /الاتحاد\s+الأوروبي/iu,
    /欧盟|歐盟/u,
    /यूरोपीय\s+संघ/u,
  ],
};

// Pre-decision regulatory process cues (submission/application/priority review)
// are not a final approval decision; they are penalized for approval queries
// when the user did not ask about that process stage.
const PRE_APPROVAL_STAGE_PATTERNS = [
  /\b(?:priority\s+review|new\s+drug\s+submission|\bNDS\b|accepted\s+for\s+review|regulatory\s+submission|marketing\s+application|filing)\b/iu,
  /(?:öncelikli\s+inceleme|yeni\s+ila[çc]\s+ba[şs]vurusu|ruhsat\s+ba[şs]vurusu|ba[şs]vuru\p{L}*\s+kabul)/iu,
  /(?:优先审查|優先審查|新药申请|新藥申請|申报|申報|受理)/u,
  /(?:प्राथमिकता\s+समीक्षा|नई\s+दवा\s+प्रस्तुति|नई\s+दवा\s+आवेदन|आवेदन\s+स्वीकार)/iu,
  /(?:revisi[oó]n\s+prioritaria|presentaci[oó]n\s+de\s+nuevo\s+medicamento|solicitud\s+de\s+(?:comercializaci[oó]n|registro))/iu,
  /(?:examen\s+prioritaire|pr[ée]sentation\s+de\s+drogue\s+nouvelle|demande\s+d['’]homologation|dossier\s+de\s+demande)/iu,
  /(?:vorrangige\s+Pr[üu]fung|Pr[üu]fstatus|Zulassungsantrag|Neue\s+Arzneimittelanmeldung)/iu,
  /(?:revis[ãa]o\s+priorit[áa]ria|submiss[ãa]o\s+de\s+novo\s+medicamento|pedido\s+de\s+(?:aprova[çc][ãa]o|registo))/iu,
  /(?:приоритетн\p{L}*\s+(?:рассмотрен|статус|разрешен)\p{L}*|заявк\p{L}*\s+на\s+(?:новый\s+)?препарат|регистрационн\p{L}*\s+заявк\p{L}*)/iu,
  /(?:مراجعة\s+أول\p{L}*|مراجعه\s+اول\p{L}*|طلب\s+(?:دواء|تسجيل|جديد))/iu,
];

const NEWS_CUE_PATTERNS = [
  /\b(?:news|latest|recent|recently|update|updates|developments?|breaking|headline|headlines|announcement|announced)\b/iu,
  /(?:haber\p{L}*|son\s+gel[ıi][şs]me\w*|g[üu]ncel|yeni\s+gel[ıi][şs]me\w*|duyuru\w*)/iu,
  /(?:noticias?|[úu]ltim\w*|actualizaci[oó]n\w*|novedades?|recientes?|anuncio\w*)/iu,
  /(?:actualit[ée]\w*|derni[èe]re\w*|mise\s+[àa]\s+jour|nouvelles?|r[ée]cent\w*|annonce\w*)/iu,
  /(?:nachricht\w*|neuigkeit\w*|neueste\w*|aktuell\w*|meldung\w*|ank[üu]ndigung\w*)/iu,
  /(?:not[íi]cia\w*|[úu]ltim\w*|atualiza[çc][ãa]o\w*|novidades?|recentes?|an[úu]ncio\w*)/iu,
  /(?:новост\w*|последн\w*|обновлен\w*|свеж\w*|анонс\w*)/iu,
  /(?:أخبار|اخبار|أحدث|احدث|آخر|تاخر|تحديث\w*|جديد\w*|إعلان\w*|اعلان\w*)/iu,
  /(?:समाचार|खबर[\p{L}\p{M}]*|ताज़ा|ताजा|अपडेट[\p{L}\p{M}]*|नवीनतम|घोषणा)/iu,
  /(?:新闻|新聞|最新|动态|動態|更新|进展|進展|消息|公告)/u,
];

// CHMP is the EMA scientific committee; recognize it as an EMA actor for EU
// regulatory milestones (while keeping EMA assessment separate from EC final
// marketing authorization in the action classifier below).
REGULATOR_PATTERNS.EMA.push(
  /\bCHMP\b/iu,
  /Committee\s+for\s+Medicinal\s+Products\s+for\s+Human\s+Use/iu,
);

// Tightened safety-alert cues: require an actual alert/warning/update/recall/
// monitoring-advice statement. Generic "risk"/"side effect"/"adverse reaction"
// mentions remain covered by the separate generic `safety` topic.
const STRICT_SAFETY_ALERT_PATTERNS = [
  /\b(?:safety\s+(?:alert|warning|update|advice|notice|communication|concern|recommendation)|drug\s+safety\s+(?:update|alert|communication|notice)|alert(?:s)?|warning(?:s)?|recall(?:s|ed)?|monitoring\s+(?:advice|recommendations?)|advises?\s+against|health(?:care)?\s+professional\s+(?:alert|warning))\b/iu,
  /(?:g[üu]venlik\s+(?:uyar[ıi]s[ıi]|bildirimi|g[üu]ncellemesi|tavsiyesi|duyurusu|önerisi)|uyar[ıi](?:s[ıi]|n[ıi]|lar)?|geri\s+[çc]a[ğg][ıi]rma|ila[çc]\s+g[üu]venli[ğg]i|izleme\s+(?:tavsiyesi|[öo]nerisi))/iu,
  /(?:alerta(?:s)?(?:\s+de\s+seguridad)?|advertencia(?:s)?|aviso\s+de\s+seguridad|actualizaci[oó]n\s+de\s+seguridad|retirada(?:s)?|recomendaciones?\s+de\s+monitorizaci[oó]n|advierte|seguridad\s+del\s+medicamento)/iu,
  /(?:alerte(?:s)?(?:\s+de\s+s[ée]curit[ée])?|avertissement(?:s)?|mise\s+en\s+garde|retrait(?:s)?|surveillance\s+(?:recommand[ée]e|renforc[ée])|s[ée]curit[ée]\s+(?:des?\s+)?m[ée]dicaments?|recommandations?\s+(?:de\s+|sur\s+la\s+)?surveillance|mise\s+[àa]\s+jour[^.]{0,40}s[ée]curit[ée]|signale)/iu,
  /(?:Sicherheitswarnung|Sicherheitshinweis|Sicherheitsupdate|Warnung|Warnhinweis|R[üu]ckruf|Arzneimittelsicherheit|[ÜU]berwachungsempfehlung|empfiehlt\s+(?:eine\s+)?[ÜU]berwachung)/iu,
  /(?:alerta(?:s)?(?:\s+de\s+seguran[çc]a)?|aviso\s+de\s+seguran[çc]a|advert[êe]ncia(?:s)?|atualiza[çc][ãa]o\s+de\s+seguran[çc]a|recolhimento|monitoramento\s+recomendado|seguran[çc]a\s+do\s+medicamento)/iu,
  /(?:предупреждени\p{L}*\s+о\s+безопасност\p{L}*|предупреждени\p{L}*|оповещени\p{L}*|обновлени\p{L}*[^.]{0,40}безопасност\p{L}*|информаци\p{L}*\s+о\s+безопасност\p{L}*|отзыв\p{L}*|рекомендац\p{L}*\s+по\s+мониторингу|безопасност\p{L}*\s+(?:лекарственн\p{L}*|препарат\p{L}*))/iu,
  /(?:تنبيه\s+سلامة|تحذير\s+سلامة|تحذير\p{L}*|تنبيه\p{L}*|تحديث\p{L}*[^.]{0,40}سلامة\s+الأدوية|تحديث\s+السلامة|سلامة\s+الدواء|سلامة\s+الأدوية|سحب\p{L}*|مراقبة\s+موصى\s+بها)/iu,
  /(?:सुरक्षा\s+(?:चेतावनी|अलर्ट|अपडेट|सूचना|सलाह)|चेतावनी[\p{L}\p{M}]*|दवा\s+सुरक्षा\s+अपडेट|वापसी|निगरानी\s+की\s+सिफारिश)/iu,
  /(?:安全警示|安全警报|安全警告|安全性更新|安全通报|安全公告|药物安全|藥品安全|召回|监测建议|監測建議)/u,
];
TOPIC_PATTERNS.safety_alert = STRICT_SAFETY_ALERT_PATTERNS;

const POSITIVE_OPINION_PATTERNS = [
  /\b(?:positive|favou?rable)\s+(?:opinion|recommendation|assessment)\b/iu,
  /\bCHMP\b[^.]{0,60}\bopinion\b/iu,
  /(?:olumlu|pozitif)\s+g[öo]r[üu][şs]/iu,
  /\b(?:opini[oó]n\s+(?:positiva|favorable)|parecer\s+(?:positivo|favor[áa]vel)|opini[ãa]o\s+(?:positiva|favor[áa]vel))\b/iu,
  /\bavis\s+(?:positif|favorable)\b/iu,
  /(?:positive[sn]?|positives)\s+(?:Stellungnahme|Gutachten|Empfehlung|Votum)/iu,
  /(?:положительн\p{L}*\s+заключени\p{L}*|благоприятн\p{L}*\s+заключени\p{L}*)/iu,
  /(?:رأي\s+(?:إيجابي|ايجابي|موات)|توصية\s+(?:إيجابية|ايجابية))/iu,
  /(?:सकारात्मक\s+(?:राय|मत|सिफारिश|अनुशंसा)|अनुकूल\s+(?:राय|मत))/iu,
  /(?:(?:积极|積極|正面|有利)(?:意见|意見|评价|評價|建议|建議))/u,
];

const RECOMMEND_APPROVAL_PATTERNS = [
  /\b(?:recommend\w*|suggest\w*)\b/iu,
  /(?:öner\w*|tavsiye\s+et\w*)/iu,
  /\b(?:recomend\w*|suger\w*|sugir\w*)\b/iu,
  /\b(?:recommand\w*|sugg[èe]r\w*)\b/iu,
  /\b(?:empfiehl\w*|empfahl\w*|empfohlen\w*|schl[äa]gt\s+vor|vorgeschlagen|Empfehlung\w*)\b/iu,
  /\b(?:recomend\w*|suger\w*|sugir\w*)\b/iu,
  /(?:рекоменд\w*|предлож\w*|предлаг\w*)/iu,
  /(?:أوص\w*|توصي\w*|يوصي\w*|اقترح\w*)/iu,
  /(?:अनुशंसा[\p{L}\p{M}]*|सिफारिश[\p{L}\p{M}]*|सुझा\w*|सुझाव[\p{L}\p{M}]*)/iu,
  /(?:推荐|推薦|建议|建議)/u,
];

const REGULATORY_REJECTION_PATTERNS = [
  /\b(?:reject(?:s|ed|ing|ion)?|refus(?:e|ed|es|al)|declin(?:e|ed|es|ing)|negative\s+opinion|unfavou?rable\s+opinion|complete\s+response\s+letter|withdr(?:ew|awn|aw)|not\s+(?:recommend(?:ed)?|approv(?:ed)?|authori[sz]ed)|did\s+not\s+(?:recommend|approve|authori[sz]e)|does\s+not\s+(?:recommend|approve|authori[sz]e)|never\s+(?:approved|authori[sz]ed)|failed\s+to\s+(?:approve|authori[sz]e|recommend)|turn(?:ed|s)?\s+down)\b/iu,
  /(?:redded\w*|ret\w*|olumsuz\s+g[öo]r[üu][şs]|onaylanmad\w*|onay\s+vermedi|geri\s+[çc]ek\w*|iptal\w*|vermedi)/iu,
  /\b(?:rechaz\w*|deneg\w*|negad\w*|opini[oó]n\s+(?:negativa|desfavorable)|retir\w*|no\s+(?:aprob\w*|autoriz\w*|recomend\w*))\b/iu,
  /\b(?:rejet\w*|refus\w*|d[ée]clin\w*|opinion\s+(?:n[ée]gative|d[ée]favorable)|retir\w*|non\s+(?:approuv\w*|autoris\w*|recommand\w*))\b/iu,
  /\b(?:abgelehnt|Ablehnung|verweigert|zur[üu]ckgezogen|R[üu]cknahme|negativ(?:e|es|er)?\s+(?:Stellungnahme|Gutachten|Votum)|nicht\s+(?:zugelassen|genehmigt|empfohlen))\b/iu,
  /\b(?:rejeit\w*|recus\w*|negad\w*|opini[ãa]o\s+(?:negativa|desfavor[áa]vel)|retirad\w*|n[ãa]o\s+(?:aprov\w*|autoriz\w*|recomend\w*))\b/iu,
  /(?:отклон\w*|отказ\w*|отозв\w*|негативн\w*\s+заключени\w*|не\s+(?:одобр\w*|разреш\w*|рекоменд\w*))/iu,
  /(?:رفض\w*|سحب\w*|رأي\s+(?:سلبي|غير\s+موات)|لم\s+(?:يوافق|يعتمد|يوص))/iu,
  /(?:अस्वीकृत\w*|अस्वीकार\w*|नकारात्मक\s+(?:राय|मत)|वापस\s+लिया|स्वीकृत\s+नहीं)/iu,
  /(?:拒绝|拒絕|驳回|駁回|撤回|负面意见|負面意見|否定意见|不予批准|未获批准|未獲批准)/u,
];

const PENDING_APPROVAL_PATTERNS = [
  ...PRE_APPROVAL_STAGE_PATTERNS,
  /\b(?:if\s+(?:approved|authori[sz]ed|cleared)|would\s+(?:become|be\s+approved|be\s+authori[sz]ed)|expected\s+(?:decision|approval|to\s+be)|await(?:s|ing)?\s+(?:a\s+)?(?:decision|approval|review|authori[sz]ation)|pending\s+(?:approval|review|decision|authori[sz]ation)|under\s+(?:review|evaluation|assessment|regulatory\s+review)|being\s+(?:reviewed|evaluated|assessed)|in\s+review|intermediate\s+step|will\s+(?:now\s+)?be\s+sent\s+to|sent\s+to\s+the\s+European\s+Commission|adoption\s+of\s+a\s+decision|once\s+(?:a\s+)?marketing\s+authori[sz]ation\s+has\s+been\s+granted|application\s+(?:submitted|filed|accepted|under)|(?:new\s+drug\s+)?submission|marketing\s+application|regulatory\s+submission|filing|reviewing\s+\w+\s+for\s+approval)\b/iu,
  /(?:henüz\s+(?:onaylanmad|sonuçlanmad)|değerlendirme\s+aşamas|ba[şs]vuru|inceleme\s+sürec|bekleniyor|onay\s+beklen|koşullu\s+onay|ara\s+adım|Komisyona\s+gönderil)/iu,
  /(?:pendiente|en\s+revisi[oó]n|en\s+evaluaci[oó]n|en\s+espera|solicitud|presentaci[oó]n|paso\s+intermedio|se\s+enviar[áa]\s+a\s+la\s+Comisi[oó]n|una\s+vez\s+concedida)/iu,
  /(?:en\s+attente|en\s+cours\s+d['’]examen|[ée]valuation\s+en\s+cours|demande|soumission|étape\s+interm[ée]diaire|sera\s+envoy[ée]\s+[àa]\s+la\s+Commission|une\s+fois\s+accord[ée]e)/iu,
  /(?:ausstehend|in\s+Pr[üu]fung|in\s+Bewertung|erwartet|Antrag|Einreichung|Zwischenschritt|an\s+die\s+Kommission\s+gesendet|sobald\s+eine\s+Genehmigung\s+erteilt)/iu,
  /(?:pendente|em\s+revis[ãa]o|em\s+avalia[çc][ãa]o|aguardando|pedido|submiss[ãa]o|passo\s+intermedi[áa]rio|ser[áa]\s+enviad[oa]\s+[àa]\s+Comiss[ãa]o|ap[óo]s\s+a\s+concess[ãa]o)/iu,
  /(?:ожида\w*|на\s+рассмотрени\w*|на\s+оценк\w*|заявк\w*|подан\w*|промежуточн\w*\s+этап\w*|будет\s+направлен\w*\s+в\s+Европейскую\s+комисси\w*|после\s+предоставления)/iu,
  /(?:قيد\s+(?:المراجعة|التقييم)|بانتظار|معلق|طلب\s+تسجيل|تقديم\s+الطلب|خطوة\s+وسيطة|سيتم\s+إرساله\s+إلى\s+المفوضية|بمجرد\s+منح)/iu,
  /(?:अपेक्षित|समीक्षा\s+में|मूल्यांकन\s+में|लंबित|आवेदन|प्रस्तुति|मध्यवर्ती\s+चरण|आयोग\s+को\s+भेजा\s+जाएगा|एक\s+बार\s+स्वीकृति\s+मिलने\s+पर)/iu,
  /(?:待定|等待|审评中|審評中|审查中|審查中|评估中|評估中|申请中|申請中|提交申请|提交申請|中间步骤|中間步驟|将提交给欧盟委员会|將提交給歐盟委員會|一旦获得批准|一旦獲得批准)/u,
];

const REGULATORY_ASSESSMENT_PATTERNS = [
  /\b(?:assessment|assess(?:ed|ing|es)?|evaluation|evaluat(?:ed|ing|es)?|review(?:ed|ing)?|scrutin(?:y|ized|ised|izing)|under\s+review|being\s+(?:evaluated|assessed|reviewed)|regulatory\s+review)\b/iu,
  /(?:de[ğg]erlendir\w*|incele\w*|tetkik\w*|inceleme\w*)/iu,
  /\b(?:evaluaci[oó]n\w*|evaluad[oa]s?|evaluar|revisi[oó]n\w*|revisad[oa]s?|revisar|valoraci[oó]n)\b/iu,
  /(?<![\p{L}\p{N}])(?:[ée]valuation\w*|[ée]valu[ée]e?s?|[ée]valuer|examen|examin[ée]e?s?|revue|expertise|analyse\s+r[ée]glementaire)(?![\p{L}\p{N}])/iu,
  /\b(?:Bewertung\w*|bewertet|Beurteilung\w*|beurteilt|Pr[üu]fung\w*|gepr[üu]ft|[ÜU]berpr[üu]fung|Begutachtung|Gutachten)\b/iu,
  /\b(?:avalia[çc][ãa]o\w*|avaliad[oa]s?|avaliar|revis[ãa]o\w*|revisad[oa]s?|revisar|an[áa]lise\s+regulat[óo]ria)\b/iu,
  /(?:оценк\w*|оцен\w*|оценива\w*|экспертиз\w*|рассмотрен\w*|рассматрива\w*|проверк\w*|анализ\w*)/iu,
  /(?:تقييم\w*|مراجعة\w*|فحص\w*|دراسة\s+تنظيمية)/iu,
  /(?:मूल्यांकन[\p{L}\p{M}]*|समीक्षा[\p{L}\p{M}]*|जांच[\p{L}\p{M}]*|निरीक्षण[\p{L}\p{M}]*)/iu,
  /(?:评估|評估|审查|審查|评价|評價|审核|審核|审评|審評)/u,
];

TOPIC_PATTERNS.chmp_opinion = POSITIVE_OPINION_PATTERNS;
TOPIC_PATTERNS.regulatory_rejection = REGULATORY_REJECTION_PATTERNS;
TOPIC_PATTERNS.pending_approval = PENDING_APPROVAL_PATTERNS;
TOPIC_PATTERNS.regulatory_assessment = REGULATORY_ASSESSMENT_PATTERNS;

const NEGATION_WINDOW_RE = /(?:\b(?:not|never|no|none|without|cannot|can['’]t|won['’]t|wouldn['’]t|isn['’]t|aren['’]t|wasn['’]t|weren['’]t|hasn['’]t|haven['’]t|hadn['’]t|didn['’]t|doesn['’]t|don['’]t|failed\s+to|refused\s+to|declined\s+to|unable\s+to|no\s+longer)\b|(?:de[ğg]il|olmad[ıi]|olmayan|vermedi|etmedi|hen[üu]z|reddetti)|(?:\bno\b|\bnunca\b|\bsin\b)|(?:\bpas\b|\bjamais\b|\baucun\w*\b|\bnon\b|\bsans\b)|(?:\bnicht\b|\bkein\w*\b|\bnie\b|\bniemals\b|\bohne\b)|(?:\bn[ãa]o\b|\bnunca\b|\bsem\b)|(?:не\b|нет\b|никогда|без\b|отказ)|(?:لم\b|لن\b|ليس\b|غير\b|دون\b)|(?:नहीं|नही|बिना|कभी\s+नहीं)|(?:未|没|沒有|没有|尚未|还未|還未|并未|並未|不是|无|無))/iu;

const TOPIC_LABELS = Object.keys(TOPIC_PATTERNS);

function testAny(patterns, text) {
  return patterns.some((re) => re.test(text));
}

function regexPositions(pattern, text) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const re = new RegExp(pattern.source, flags);
  const out = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    out.push([m.index, m.index + m[0].length]);
    if (m[0].length === 0) re.lastIndex++;
  }
  return out;
}

function patternPositions(patterns, text) {
  const out = [];
  for (const pattern of patterns) out.push(...regexPositions(pattern, text));
  return out;
}

function spanDistance(a, b) {
  if (a[1] <= b[0]) return b[0] - a[1];
  if (b[1] <= a[0]) return a[0] - b[1];
  return 0;
}

/**
 * True when the queried regulator is the closest named regulator to a decision
 * / topic cue in this sentence. This rejects incidental mentions such as
 * "Swissmedic approval ... assessment results from the European Medicines Agency"
 * when the user asked about EMA.
 */
function normalizeDigits(raw) {
  return String(raw ?? '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x0966));
}

function extractYears(text) {
  const normalized = normalizeDigits(text);
  const years = new Set();
  for (const m of normalized.matchAll(/(?<!\d)(20\d{2})(?!\d)/g)) years.add(Number(m[1]));
  return [...years].sort();
}

/**
 * Analyze external/regulatory constraints in a query (pure, deterministic).
 * @param {string} rawQuery
 * @param {string} [locale]
 */
export function analyzeQueryContext(rawQuery, locale = 'en') {
  const query = String(rawQuery ?? '').normalize('NFKC');
  const regulators = Object.entries(REGULATOR_PATTERNS)
    .filter(([, patterns]) => testAny(patterns, query))
    .map(([id]) => id)
    .sort();
  let countries = detectCountries(query);
  // In Spanish/Portuguese, lowercase "usa" is the verb "uses" (e.g. "¿Para qué
  // se usa AGAMREE?"), not the country alias "USA". Require an explicit country
  // form before treating this token as the United States.
  if (countries.includes('US')
    && /(?:^|[^\p{L}])usa(?:$|[^\p{L}])/iu.test(query)
    && !/(?:\bUSA\b|\bU\.S\.A?\.?|\bUS\b|EE\.UU\.?|Estados Unidos|United States|Estados Unidos de América)/u.test(query)) {
    countries = countries.filter((code) => code !== 'US');
  }
  const regions = Object.entries(REGION_PATTERNS)
    .filter(([, patterns]) => testAny(patterns, query))
    .map(([id]) => id)
    .sort();
  let topics = [];
  for (const topic of TOPIC_LABELS) {
    if (topic === 'safety' || topic === 'clinical_trial') continue;
    if (testAny(TOPIC_PATTERNS[topic], query)) topics.push(topic);
  }
  // "pending approval" / "approval rejected" / "EMA assessment for approval"
  // are process-stage or rejection queries, not final-approval queries.
  if (topics.includes('pending_approval') || topics.includes('regulatory_rejection') || topics.includes('regulatory_assessment')) {
    topics = topics.filter((topic) => topic !== 'approval');
  }
  const safetyAlertCue = testAny(TOPIC_PATTERNS.safety_alert, query);
  if (!safetyAlertCue && testAny(TOPIC_PATTERNS.safety, query)) topics.push('safety');
  // Clinical-trial wording is a strict concept only when explicit trial/study
  // language is used (generic "phase 3 results" is handled by existing policy).
  const explicitTrialTopic = testAny(TOPIC_PATTERNS.clinical_trial, query);
  if (explicitTrialTopic) topics.push('clinical_trial');
  const newsCue = testAny(NEWS_CUE_PATTERNS, query);
  const processCue = testAny(PRE_APPROVAL_STAGE_PATTERNS, query);
  const years = extractYears(query);
  const explicitTrial = explicitTrialTopic || hasClinicalTrialCue(query);
  const hasStrictContext = regulators.length > 0 || countries.length > 0 || regions.length > 0 || topics.length > 0;
  const yearFilter = newsCue && years.length > 0 ? years : [];
  return {
    locale,
    regulators,
    countries,
    regions,
    topics,
    newsCue,
    years,
    yearFilter,
    explicitTrial,
    processCue,
    hasStrictContext,
    hasConstraints: hasStrictContext || newsCue,
    forceArticle: newsCue && !explicitTrial,
  };
}

function mentionsDrug(sentence, aliases, drugGroupIds, locale) {
  if (!sentence) return false;
  if (Array.isArray(aliases) && aliases.length > 0 && textMentionsAnyAlias(sentence, aliases, locale, { tokenFallback: true })) return true;
  if (Array.isArray(drugGroupIds) && drugGroupIds.length > 0) {
    const groups = detectDrugGroups(sentence);
    if (groups.some((id) => drugGroupIds.includes(id))) return true;
  }
  return false;
}

function dateYear(doc) {
  for (const value of [doc?.modified_at, doc?.published_at]) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const ms = Date.parse(value.trim());
    if (Number.isFinite(ms)) return new Date(ms).getUTCFullYear();
  }
  return null;
}

function cleanSentence(sentence) {
  return String(sentence ?? '').trim().replace(/^[\s•·▪◦●■□▶►*–—-]+/u, '').trim();
}

function splitSentencesFromChunks(chunkTexts) {
  const sentences = [];
  for (const chunk of chunkTexts || []) {
    if (typeof chunk !== 'string' || !chunk.trim()) continue;
    const parts = splitCompleteSentences(chunk).map(cleanSentence).filter(Boolean);
    if (parts.length > 0) sentences.push(...parts);
    else {
      for (const line of chunk.split(/\r?\n+/)) {
        const trimmed = cleanSentence(line);
        if (trimmed) sentences.push(trimmed);
      }
    }
  }
  const out = [];
  for (const sentence of sentences) {
    if (out.length === 0 || out[out.length - 1] !== sentence) out.push(sentence);
  }
  return out;
}

function passageUsable(sentence) {
  return [...sentence].length <= EXCERPT_MAX_CODE_POINTS
    && !isBoilerplateSentence(sentence)
    && !isQuestionLikeSentence(sentence);
}

function mergeSpans(list, gap = 0) {
  const sorted = [...list]
    .filter((s) => s && s.end > s.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  for (const span of sorted) {
    const last = out[out.length - 1];
    if (last && span.start <= last.end + gap) {
      last.end = Math.max(last.end, span.end);
    } else {
      out.push({ start: span.start, end: span.end });
    }
  }
  return out;
}

function patternSpans(patterns, text) {
  return mergeSpans(patternPositions(patterns, text).map(([start, end]) => ({ start, end })));
}

function collectRegulatorMentions(text) {
  const mentions = [];
  for (const [id, patterns] of Object.entries(REGULATOR_PATTERNS)) {
    const spans = patternSpans(patterns, text);
    for (const span of spans) mentions.push({ id, start: span.start, end: span.end });
  }
  return mentions.sort((a, b) => a.start - b.start || a.end - b.end);
}

function findDrugMentionSpans(text, aliases) {
  const source = String(text ?? '').normalize('NFKC');
  const lower = source.toLowerCase();
  const spans = [];
  const aliasList = [...new Set((aliases || [])
    .map((a) => String(a ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim())
    .filter((a) => a.length >= 2))];
  for (const alias of aliasList) {
    const target = alias.toLowerCase();
    let from = 0;
    while (from <= lower.length) {
      const idx = lower.indexOf(target, from);
      if (idx < 0) break;
      const before = idx > 0 ? [...lower.slice(0, idx)].slice(-1)[0] : '';
      const after = [...lower.slice(idx + target.length)].slice(0, 1)[0] || '';
      const hasHan = /[\p{Script=Han}]/u.test(target);
      const ok = hasHan || (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after));
      if (ok) spans.push({ start: idx, end: idx + target.length });
      from = idx + Math.max(1, target.length);
    }
  }
  return mergeSpans(spans);
}

// Count clusters of drug mentions: a drug name plus its parenthetical alias
// (e.g. "Duvyzat (givinostat)") is one entity mention cluster; mentions spread
// apart in a clause are treated as separate drugs.
function drugMentionClusters(spans) {
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  let clusters = 0;
  let lastEnd = -Infinity;
  for (const span of sorted) {
    if (span.start > lastEnd + 30) clusters++;
    lastEnd = Math.max(lastEnd, span.end);
  }
  return clusters;
}

const CONDITIONAL_RE = new RegExp([
  '\\b(?:if|would|were\\s+to|could|might|expected\\s+to|potentially|once)\\b',
  '(?<![\\p{L}])(?:eğer|olacak|olabilir|bekleniyor)(?![\\p{L}])',
  '(?<![\\p{L}])(?:si|sería|podría|esperad[oa])(?![\\p{L}])',
  '(?<![\\p{L}])(?:si|serait|pourrait|attendu)(?![\\p{L}])',
  '(?<![\\p{L}])(?:wenn|würde|könnte|erwartet)(?![\\p{L}])',
  '(?<![\\p{L}])(?:se|seria|poderia|esperad[oa])(?![\\p{L}])',
  '(?<![\\p{L}])(?:если|будет|мог\\s+бы|ожида\\w*)(?![\\p{L}])',
  '(?<![\\p{L}])(?:إذا|لو|سيتم|قد)(?![\\p{L}])',
  '(?<![\\p{L}])(?:अगर|यदि|होगा|सकता)(?![\\p{L}])',
  '(?<![\\p{L}])(?:如果|若|将|可能)',
].join('|'), 'iu');

const FINAL_DECISION_VERB_RE = /(?:\b(?:approved|authori[sz]ed|cleared|licensed|granted|given|approves|authori[sz]es|grants|gives)\b|(?:onaylad[ıi]|onayland[ıi]|ruhsatland[ıi]|verdi|verildi)|(?:aprob[óo]|aprobad[oa]s?|autoriz[óo]|autorizad[oa]s?|concedi[óo]|concedid[oa]s?|otorg[óo]|otorgad[oa]s?)|(?:approuv[ée]e?s?|autoris[ée]e?s?|accord[ée]e?s?|octroy[ée]e?s?)|(?:genehmigt|zugelassen|erteilt|bewilligt)|(?:aprov(?:ou|ado|ada|aram)|autoriz(?:ou|ado|ada|aram)|conced(?:eu|ido|ida))|(?:одобр(?:ил|ен|ена|ены|или)|разреш(?:ил|ён|ена|ены|или)|выдан[аоы]?|выдал[аи]?)|(?:وافق|اعتمد|أجاز|منح)|(?:स्वीकृत|मंजूर|अनुमोदित|प्रदान)|(?:批准|获批|獲批|获准|獲准|授予))/iu;

function clauseSplits(text) {
  const raw = String(text ?? '');
  const splitter = /(?:\n|;|(?:,\s*|\s+)(?<![\p{L}\p{N}])(?:but|while|whereas|however|although|though|yet|mais|aber|pero|mas|ama|ancak|sin\s+embargo|cependant|jedoch|однако|но|لكن|ومع\s+ذلك|लेकिन|हालांकि|然而|但是)(?![\p{L}\p{N}])\s*)/iu;
  return raw.split(splitter).map((part) => part.trim()).filter(Boolean);
}

function isCueNegated(text, start, end) {
  const beforeRaw = text.slice(0, start);
  const boundary = Math.max(
    beforeRaw.lastIndexOf(','),
    beforeRaw.lastIndexOf(';'),
    beforeRaw.lastIndexOf('—'),
    beforeRaw.lastIndexOf('–'),
  );
  const before = beforeRaw.slice(Math.max(boundary + 1, beforeRaw.length - 65)).trim();
  const afterPart = text.slice(end);
  const afterBoundary = afterPart.search(/[,;.!?\n]/u);
  const after = (afterBoundary >= 0 ? afterPart.slice(0, afterBoundary) : afterPart.slice(0, 45)).trim();
  return NEGATION_WINDOW_RE.test(before) || NEGATION_WINDOW_RE.test(after);
}

const REIMBURSEMENT_PROCEDURAL_RE = /(?:decisions?\s+(?:about|on|regarding)\s+(?:price\s+and\s+)?reimbursement[^.]{0,100}(?:will|shall|take\s+place|Member\s+State)|price\s+and\s+reimbursement[^.]{0,80}(?:will\s+take\s+place|Member\s+State)|once\s+(?:a\s+)?(?:marketing\s+)?authori[sz]ation[^.]{0,100}reimbursement|decisiones?\s+sobre\s+(?:el\s+)?precio\s+y\s+(?:el\s+)?reembolso|d[ée]cisions?\s+(?:concernant|sur)\s+les?\s+prix\s+et\s+(?:le\s+)?remboursement|Entscheidungen?\s+[üu]ber\s+Preis\s+und\s+Erstattung|decis[õo]es?\s+sobre\s+pre[çc]o\s+e\s+reembolso|решени\w*\s+о\s+цен\w*\s+и\s+возмещени\w*|قرارات\s+بشأن\s+السعر\s+والتعويض|मूल्य\s+और\s+प्रतिपूर्ति|价格和报销|價格和報銷|定价和报销|定價和報銷|fiyat\s+ve\s+geri\s+[öo]deme|geri\s+[öo]deme\s+kararlar)/iu;
const PATIENT_SUPPORT_RE = /(?:financial\s+support|insurance\s+support|assistance\s+is\s+available|clarification\s+regarding|financial\s+assistance|patient\s+assistance|soutien\s+financier|assistance\s+financi[èe]re|mali\s+destek|finansal\s+destek|वित्तीय\s+सहायता|आर्थिक\s+सहायता|finanzielle\s+Unterst[üu]tzung|ayuda\s+financiera|apoio\s+financeiro|финансов\w*\s+поддержк|دعم\s+مالي|مساعدة\s+مالية|经济支持|經濟支持|患者援助)/iu;
const INSURANCE_TERM_RE = /(?:\binsurance\b|assurance|sigorta|बीमा|Versicherung|seguro|страхов\w*|تأمين|保险|保險)/iu;

function overlapsSpan(span, container) {
  return span.start < container.end && container.start < span.end;
}

function textHasUnnegatedFinalVerb(clause, excludedSpans) {
  const re = new RegExp(FINAL_DECISION_VERB_RE.source, FINAL_DECISION_VERB_RE.flags.includes('g')
    ? FINAL_DECISION_VERB_RE.flags
    : `${FINAL_DECISION_VERB_RE.flags}g`);
  let match;
  while ((match = re.exec(clause)) !== null) {
    const span = { start: match.index, end: match.index + match[0].length };
    if (match[0].length === 0) { re.lastIndex++; continue; }
    if ((excludedSpans || []).some((ex) => overlapsSpan(span, ex))) continue;
    if (isCueNegated(clause, span.start, span.end)) continue;
    return true;
  }
  return false;
}

/**
 * Extract clause-level regulatory action evidence with agency/drug association.
 * @param {string} clause
 * @param {{aliases?: string[], drugGroupIds?: string[], locale?: string}} [options]
 * @returns {Array<object>}
 */
export function extractClauseActionEvidence(clause, { aliases = [], drugGroupIds = [], locale = 'en' } = {}) {
  const text = String(clause ?? '').trim();
  if (!text) return [];
  const regMentions = collectRegulatorMentions(text);
  const drugSpans = findDrugMentionSpans(text, aliases);
  const drugPresent = drugSpans.length > 0 || mentionsDrug(text, aliases, drugGroupIds, locale);
  if (!drugPresent) return [];

  const approvalRaw = patternSpans(TOPIC_PATTERNS.approval, text);
  const opinionRaw = patternSpans(POSITIVE_OPINION_PATTERNS, text);
  const recommendRaw = patternSpans(RECOMMEND_APPROVAL_PATTERNS, text);
  const rejectRaw = patternSpans(REGULATORY_REJECTION_PATTERNS, text);
  const pendingRaw = patternSpans(PENDING_APPROVAL_PATTERNS, text);
  const assessRaw = patternSpans(REGULATORY_ASSESSMENT_PATTERNS, text);
  const conditional = CONDITIONAL_RE.test(text);

  const rawItems = [];
  const rejectionExtra = [];
  const validRecommend = [];

  for (const span of opinionRaw) {
    if (isCueNegated(text, span.start, span.end)) {
      rejectionExtra.push(span);
      continue;
    }
    rawItems.push({ class: 'positive_opinion', ...span });
  }
  for (const span of recommendRaw) {
    const hasApprovalContext = approvalRaw.length > 0 || opinionRaw.length > 0;
    const hasRegulatorContext = regMentions.length > 0;
    if (!hasApprovalContext && !hasRegulatorContext) continue;
    if (isCueNegated(text, span.start, span.end)) {
      rejectionExtra.push(span);
      continue;
    }
    if (conditional) continue;
    if (pendingRaw.some((p) => overlapsSpan(span, p))) continue;
    if (hasApprovalContext) {
      validRecommend.push(span);
      rawItems.push({ class: 'positive_opinion', ...span });
    } else {
      // Regulator recommendation/guidance (e.g. NICE recommending use) is a
      // distinct non-approval action; it does not satisfy approval queries.
      rawItems.push({ class: 'recommendation', ...span });
    }
  }

  for (const span of approvalRaw) {
    if (isCueNegated(text, span.start, span.end)) {
      rejectionExtra.push(span);
      continue;
    }
    const mergedIntoOpinion = [...opinionRaw, ...validRecommend].some((pos) => {
      const distance = spanDistance([pos.start, pos.end], [span.start, span.end]);
      if (distance > 100) return false;
      const betweenStart = Math.min(pos.end, span.end);
      const betweenEnd = Math.max(pos.start, span.start);
      if (betweenEnd <= betweenStart) return true;
      const regulatorBetween = regMentions.some((r) => r.start >= betweenStart && r.start < betweenEnd);
      return !regulatorBetween;
    });
    if (mergedIntoOpinion) continue;
    if (conditional) continue;
    if (pendingRaw.length > 0) {
      if (pendingRaw.some((p) => overlapsSpan(span, p))) continue;
      if (!textHasUnnegatedFinalVerb(text, pendingRaw)) continue;
    }
    rawItems.push({ class: 'final_authorization', ...span });
  }

  const rejectionSpans = mergeSpans([...rejectRaw, ...rejectionExtra], 3);
  for (const span of rejectionSpans) rawItems.push({ class: 'rejection', ...span });

  for (const span of pendingRaw) {
    if (isCueNegated(text, span.start, span.end)) continue;
    rawItems.push({ class: 'pending', ...span });
  }
  for (const span of assessRaw) {
    if (isCueNegated(text, span.start, span.end)) continue;
    rawItems.push({ class: 'assessment', ...span });
  }

  const clauseMentionsReimbursement = patternSpans(TOPIC_PATTERNS.reimbursement, text).length > 0;
  const futureProcedural = REIMBURSEMENT_PROCEDURAL_RE.test(text)
    || (clauseMentionsReimbursement && pendingRaw.length > 0);
  const patientSupportContext = PATIENT_SUPPORT_RE.test(text) && INSURANCE_TERM_RE.test(text);
  const otherClasses = [
    ['reimbursement', TOPIC_PATTERNS.reimbursement],
    ['distribution', TOPIC_PATTERNS.distribution],
    ['orphan_designation', TOPIC_PATTERNS.orphan_designation],
    ['safety_alert', TOPIC_PATTERNS.safety_alert],
    ['safety', TOPIC_PATTERNS.safety],
    ['clinical_trial', TOPIC_PATTERNS.clinical_trial],
  ];
  for (const [cls, patterns] of otherClasses) {
    for (const span of patternSpans(patterns, text)) {
      if (isCueNegated(text, span.start, span.end)) continue;
      // Future procedural text ("once authorization is granted, decisions on
      // price and reimbursement will take place...") is not a reimbursement
      // decision/recommendation.
      if (cls === 'reimbursement' && (futureProcedural || patientSupportContext)) continue;
      if (cls === 'safety' && patternSpans(TOPIC_PATTERNS.safety_alert, text).some((sa) => overlapsSpan(span, sa))) continue;
      rawItems.push({ class: cls, ...span });
    }
  }
  if (rawItems.length === 0) return [];

  // Merge adjacent cues of the same class when no regulator mention lies between
  // them (pieces of one coordinated action phrase, e.g. "approved and authorized").
  const byClass = new Map();
  for (const item of rawItems) {
    if (!byClass.has(item.class)) byClass.set(item.class, []);
    byClass.get(item.class).push(item);
  }
  const items = [];
  for (const [cls, list] of byClass.entries()) {
    const sorted = [...list].sort((a, b) => a.start - b.start || a.end - b.end);
    const merged = [];
    for (const item of sorted) {
      const last = merged[merged.length - 1];
      const regulatorBetween = last && regMentions.some((r) => r.start >= last.end - 2 && r.start < item.start + 2);
      if (last && item.start <= last.end + 35 && !regulatorBetween) {
        last.end = Math.max(last.end, item.end);
      } else {
        merged.push({ class: cls, start: item.start, end: item.end });
      }
    }
    for (const item of merged) items.push(item);
  }
  if (items.length === 0) return [];

  const singleDrugCluster = drugMentionClusters(drugSpans) <= 1;
  for (const item of items) {
    item.regulators = [];
    item.drugMention = false;
  }
  // Regulator association: nearest action cue; additionally a regulator that
  // precedes coordinated actions acts on each following action unless another
  // regulator intervenes (the nearest one owns the subsequent action).
  for (const mention of regMentions) {
    let best = null;
    let bestDist = Infinity;
    for (const item of items) {
      const dist = spanDistance([mention.start, mention.end], [item.start, item.end]);
      if (dist < bestDist) { bestDist = dist; best = item; }
    }
    if (best) best.regulators.push(mention.id);
    for (const item of items) {
      if (item.start > mention.start && item.start - mention.end <= 180) {
        const otherBetween = regMentions.some((other) => other !== mention
          && other.id !== mention.id
          && other.start >= mention.start && other.start < item.start);
        if (!otherBetween) item.regulators.push(mention.id);
      }
    }
  }
  for (const item of items) item.regulators = [...new Set(item.regulators)];

  // Drug association: single-entity clauses attach the drug to each action
  // item; otherwise the nearest action cue owns each drug mention.
  if (singleDrugCluster) {
    for (const item of items) item.drugMention = true;
  } else {
    for (const ds of drugSpans) {
      let best = null;
      let bestDist = Infinity;
      for (const item of items) {
        const dist = spanDistance([ds.start, ds.end], [item.start, item.end]);
        if (dist < bestDist) { bestDist = dist; best = item; }
      }
      if (best) best.drugMention = true;
    }
  }

  const countries = detectCountries(text);
  const regions = Object.entries(REGION_PATTERNS)
    .filter(([, patterns]) => testAny(patterns, text))
    .map(([id]) => id);
  return items.map((item) => ({
    class: item.class,
    start: item.start,
    end: item.end,
    regulators: item.regulators,
    drugMention: item.drugMention,
    countries,
    regions,
    clause: text,
  }));
}

function classesForTopic(topic) {
  switch (topic) {
    case 'approval': return ['final_authorization', 'positive_opinion'];
    case 'chmp_opinion': return ['positive_opinion'];
    case 'regulatory_rejection': return ['rejection'];
    case 'pending_approval': return ['pending'];
    case 'regulatory_assessment': return ['assessment'];
    case 'reimbursement': return ['reimbursement'];
    case 'distribution': return ['distribution'];
    case 'orphan_designation': return ['orphan_designation'];
    case 'safety_alert': return ['safety_alert'];
    case 'safety': return ['safety_alert', 'safety'];
    case 'clinical_trial': return ['clinical_trial'];
    default: return [];
  }
}

const ANY_DECISION_CLASSES = [
  'final_authorization', 'positive_opinion', 'recommendation', 'rejection', 'pending', 'assessment',
  'reimbursement', 'distribution', 'orphan_designation', 'safety_alert', 'safety', 'clinical_trial',
];

function allowedClassesForRegulator(regulatorId, topics) {
  if (topics.length === 0) return ANY_DECISION_CLASSES;
  const classes = new Set();
  for (const topic of topics) {
    if (topic === 'approval') {
      if (regulatorId === 'EC') classes.add('final_authorization');
      else if (regulatorId === 'EMA') { classes.add('final_authorization'); classes.add('positive_opinion'); }
      else classes.add('final_authorization');
    } else {
      for (const cls of classesForTopic(topic)) classes.add(cls);
    }
  }
  return [...classes];
}

/**
 * Evaluate whether a document actually supports the query's external context.
 * @param {object} params
 * @param {object} params.doc indexed source document
 * @param {string[]} params.chunkTexts published chunk texts for the document
 * @param {object} params.queryContext result of analyzeQueryContext
 * @param {string[]} [params.aliases] verified drug aliases for dynamic entities
 * @param {string[]} [params.drugGroupIds] curated drug group ids
 * @param {string} [params.locale]
 */
export function evaluateDocumentContext({
  doc,
  chunkTexts = [],
  queryContext,
  aliases = [],
  drugGroupIds = [],
  locale = 'en',
}) {
  const ctx = queryContext;
  if (!ctx || !ctx.hasConstraints) {
    return { ok: true, score: 0, primaryMatch: false, passage: null, evidence: null };
  }
  if (ctx.forceArticle && doc?.source_type !== 'article') {
    return { ok: false, score: 0, primaryMatch: false, passage: null, evidence: { reason: 'news_requires_article' } };
  }
  if (ctx.yearFilter.length > 0) {
    const year = dateYear(doc);
    if (year === null || !ctx.yearFilter.includes(year)) {
      return { ok: false, score: 0, primaryMatch: false, passage: null, evidence: { reason: 'news_year_mismatch', year } };
    }
  }
  const title = String(doc?.title ?? '');
  const description = String(doc?.description ?? '');
  const primaryText = `${title}\n${description}`;
  const sentences = splitSentencesFromChunks(chunkTexts);
  if (sentences.length === 0) {
    return { ok: false, score: 0, primaryMatch: false, passage: null, evidence: { reason: 'no_published_passage' } };
  }
  const drugSentences = [];
  for (let i = 0; i < sentences.length; i++) {
    if (mentionsDrug(sentences[i], aliases, drugGroupIds, locale)) drugSentences.push({ text: sentences[i], index: i });
  }
  const clinicalTrialPrimaryDrug = drugSentences.length === 0
    && doc?.source_type === 'clinical_trial'
    && ctx.topics.length > 0
    && ctx.topics.every((topic) => topic === 'clinical_trial')
    && mentionsDrug(`${primaryText}\n${doc?.trial?.studyTitle || ''}`, aliases, drugGroupIds, locale);
  if (drugSentences.length === 0 && !clinicalTrialPrimaryDrug) {
    return { ok: false, score: 0, primaryMatch: false, passage: null, evidence: { reason: 'no_drug_passage' } };
  }

  const actionEvidence = [];
  for (const item of drugSentences) {
    for (const clause of clauseSplits(item.text)) {
      const found = extractClauseActionEvidence(clause, { aliases, drugGroupIds, locale });
      for (const ev of found) {
        if (!ev.drugMention) continue;
        actionEvidence.push({ ...ev, sentence: item.text, sentenceIndex: item.index });
      }
    }
  }
  // Published page metadata (title/description) is a legitimate source-grounded
  // context statement for explicit direct-regulator context (for example a
  // localized "Safety alert ... MHRA ... Duvyzat" title/description whose body
  // paraphrase uses different wording). Question-like metadata is excluded.
  for (const line of [title, description]) {
    if (!String(line ?? '').trim()) continue;
    const sentencesInLine = splitCompleteSentences(line);
    const units = sentencesInLine.length > 0 ? sentencesInLine : [line];
    for (const unit of units) {
      const trimmed = String(unit ?? '').trim();
      if (!trimmed || /[?？؟]/u.test(trimmed)) continue;
      for (const clause of clauseSplits(trimmed)) {
        const found = extractClauseActionEvidence(clause, { aliases, drugGroupIds, locale });
        for (const ev of found) {
          if (!ev.drugMention) continue;
          actionEvidence.push({
            ...ev, sentence: '', sentenceIndex: 10000, clause, fromPrimary: true,
          });
        }
      }
    }
  }

  const evidence = {
    regulators: {},
    topics: {},
    countries: {},
    regions: {},
    source: doc?.source_type || null,
    matched_classes: [],
  };
  const qualifyingItems = [];
  const addQualifying = (items) => {
    for (const item of items) {
      if (!qualifyingItems.includes(item)) qualifyingItems.push(item);
    }
  };

  // ---- Regulator context ----
  let regulatorPrimaryHits = 0;
  let regulatorTitleHits = 0;
  for (const regulatorId of ctx.regulators) {
    const regPatterns = REGULATOR_PATTERNS[regulatorId] || [];
    const regInTitle = testAny(regPatterns, title);
    const regInPrimary = regInTitle || testAny(regPatterns, description);
    const allowedClasses = allowedClassesForRegulator(regulatorId, ctx.topics);
    const matched = actionEvidence.filter((ev) => ev.regulators.includes(regulatorId) && allowedClasses.includes(ev.class));
    evidence.regulators[regulatorId] = {
      primary: regInPrimary,
      title: regInTitle,
      passage: matched.length > 0,
      classes: [...new Set(matched.map((m) => m.class))],
    };
    if (matched.length === 0) {
      return { ok: false, score: 0, primaryMatch: false, passage: null, evidence };
    }
    addQualifying(matched);
    if (regInPrimary) regulatorPrimaryHits++;
    if (regInTitle) regulatorTitleHits++;
  }

  // ---- Topic context ----
  let topicPrimaryHits = 0;
  let topicTitleHits = 0;
  for (const topic of ctx.topics) {
    const patterns = TOPIC_PATTERNS[topic] || [];
    const allowed = classesForTopic(topic);
    const topicInTitle = testAny(patterns, title);
    const primaryHit = topicInTitle || testAny(patterns, description);
    let matched = actionEvidence.filter((ev) => allowed.includes(ev.class));
    if (ctx.regulators.length > 0) {
      matched = matched.filter((ev) => ev.regulators.some((id) => ctx.regulators.includes(id)));
    }
    if (topic === 'clinical_trial' && doc?.source_type === 'clinical_trial' && matched.length === 0
      && (drugSentences.length > 0 || clinicalTrialPrimaryDrug)) {
      const first = drugSentences[0] || null;
      matched = [{
        class: 'clinical_trial',
        sentence: first?.text || '',
        clause: first?.text || primaryText,
        drugMention: true,
        regulators: [],
        countries: first ? detectCountries(first.text) : (Array.isArray(doc?.trial?.countries) ? doc.trial.countries : detectCountries(primaryText)),
        regions: [],
        synthetic: true,
      }];
    }
    evidence.topics[topic] = {
      primary: primaryHit,
      title: topicInTitle,
      passage: matched.length > 0,
      classes: [...new Set(matched.map((m) => m.class))],
    };
    if (matched.length === 0) {
      return { ok: false, score: 0, primaryMatch: false, passage: null, evidence };
    }
    addQualifying(matched);
    if (primaryHit) topicPrimaryHits++;
    if (topicInTitle) topicTitleHits++;
  }

  // ---- Country / region context ----
  let countryPrimaryHits = 0;
  let countryTitleHits = 0;
  if (ctx.countries.length > 0) {
    const primaryCountries = detectCountries(primaryText);
    const titleCountries = detectCountries(title);
    const impliedJurisdictions = new Set(ctx.regulators.flatMap((id) => REGULATOR_JURISDICTIONS[id] || []));
    const countryItems = qualifyingItems.length > 0 ? qualifyingItems : actionEvidence;
    for (const code of ctx.countries) {
      const trialHit = doc?.source_type === 'clinical_trial'
        && Array.isArray(doc?.trial?.countries)
        && doc.trial.countries.includes(code);
      const regulatorJurisdictionHit = impliedJurisdictions.has(code)
        && ctx.regulators.some((id) => evidence.regulators[id]?.passage);
      const titleHit = titleCountries.includes(code);
      const primaryHit = primaryCountries.includes(code);
      const actingAgencyHit = countryItems.some((ev) => (ev.regulators || [])
        .some((id) => (REGULATOR_JURISDICTIONS[id] || []).includes(code)));
      const passageHit = countryItems.some((ev) => (ev.countries || []).includes(code)) || actingAgencyHit;
      evidence.countries[code] = {
        primary: primaryHit || trialHit || regulatorJurisdictionHit,
        title: titleHit,
        passage: passageHit || trialHit || regulatorJurisdictionHit,
      };
      if (!trialHit && !primaryHit && !passageHit && !regulatorJurisdictionHit) {
        return { ok: false, score: 0, primaryMatch: false, passage: null, evidence };
      }
      if (primaryHit || trialHit || regulatorJurisdictionHit) countryPrimaryHits++;
      if (titleHit) countryTitleHits++;
    }
  }
  let regionPrimaryHits = 0;
  let regionTitleHits = 0;
  if (ctx.regions.length > 0) {
    const regionItems = qualifyingItems.length > 0 ? qualifyingItems : actionEvidence;
    for (const region of ctx.regions) {
      const patterns = REGION_PATTERNS[region] || [];
      const titleHit = testAny(patterns, title);
      const primaryHit = titleHit || testAny(patterns, description);
      const jurisdictionHit = region === 'EU' && regionItems.some((ev) => (ev.regulators || [])
        .some((id) => (REGULATOR_JURISDICTIONS[id] || []).includes('EU')));
      const passageHit = regionItems.some((ev) => (ev.regions || []).includes(region)) || jurisdictionHit;
      evidence.regions[region] = { primary: primaryHit, title: titleHit, passage: passageHit };
      if (!primaryHit && !passageHit) {
        return { ok: false, score: 0, primaryMatch: false, passage: null, evidence };
      }
      if (primaryHit) regionPrimaryHits++;
      if (titleHit) regionTitleHits++;
    }
  }

  // ---- Safe passage selection ----
  const allContextPatterns = [
    ...ctx.regulators.flatMap((id) => REGULATOR_PATTERNS[id] || []),
    ...ctx.regions.flatMap((id) => REGION_PATTERNS[id] || []),
    ...ctx.topics.flatMap((id) => TOPIC_PATTERNS[id] || []),
  ];
  const candidateItems = qualifyingItems.length > 0
    ? qualifyingItems
    : actionEvidence.map((ev) => ({ ...ev, sentence: ev.sentence, sentenceIndex: ev.sentenceIndex }));
  let best = null;
  for (const item of candidateItems) {
    const text = item.sentence || '';
    if (!text) continue;
    if (ctx.regulators.length > 0 && !ctx.regulators.some((id) => testAny(REGULATOR_PATTERNS[id] || [], text))) continue;
    if (ctx.topics.length > 0 && !ctx.topics.some((topic) => testAny(TOPIC_PATTERNS[topic] || [], text))) continue;
    if (ctx.countries.length > 0 && !ctx.countries.some((code) => (item.countries || []).includes(code) || detectCountries(text).includes(code))) continue;
    if (ctx.regions.length > 0 && !ctx.regions.some((id) => testAny(REGION_PATTERNS[id] || [], text) || (item.regions || []).includes(id))) continue;
    let score = 0;
    if (allContextPatterns.some((re) => re.test(text))) score += 3;
    if (ctx.topics.some((topic) => testAny(TOPIC_PATTERNS[topic] || [], text))) score += 2;
    if (ctx.regulators.some((id) => testAny(REGULATOR_PATTERNS[id] || [], text))) score += 2;
    if (ctx.topics.includes('approval') && item.class === 'final_authorization') score += 0.5;
    if (item.class === 'positive_opinion') score += 0.25;
    if (passageUsable(text)) score += 1;
    if (isBoilerplateSentence(text) || isQuestionLikeSentence(text)) score -= 4;
    score -= Math.min(item.sentenceIndex ?? 0, 50) * 0.001;
    const usable = passageUsable(text);
    if (!best || score > best.score) best = { score, text, usable, class: item.class };
  }
  const passage = best && best.usable ? best.text : null;

  const facetCount = ctx.regulators.length + ctx.topics.length + ctx.countries.length + ctx.regions.length;
  const primaryHits = regulatorPrimaryHits + topicPrimaryHits + countryPrimaryHits + regionPrimaryHits;
  const titleHits = regulatorTitleHits + topicTitleHits + countryTitleHits + regionTitleHits;
  const primaryMatch = facetCount > 0 && primaryHits === facetCount;
  const primaryRatio = facetCount > 0 ? primaryHits / facetCount : 0;
  const weightedTitleFacets = facetCount + ctx.topics.length;
  const weightedTitleHits = titleHits + topicTitleHits;
  const titleRatio = weightedTitleFacets > 0 ? weightedTitleHits / weightedTitleFacets : 0;
  const preApprovalPenalty = !ctx.processCue && ctx.topics.includes('approval')
    && testAny(PRE_APPROVAL_STAGE_PATTERNS, primaryText) ? 0.15 : 0;
  const finalBonus = ctx.topics.includes('approval') && qualifyingItems.some((ev) => ev.class === 'final_authorization') ? 0.02 : 0;
  const directTitleBonus = facetCount > 0 && titleRatio >= 0.999 ? 0.1 : 0;
  const score = Math.max(0.05, Math.min(1,
    0.35 + 0.25 * primaryRatio + 0.25 * titleRatio + (passage ? 0.15 : 0) - preApprovalPenalty + finalBonus + directTitleBonus));
  evidence.matched_classes = [...new Set(qualifyingItems.map((ev) => ev.class))];
  evidence.regulatorsMatched = ctx.regulators.filter((id) => evidence.regulators[id]?.passage).length;
  evidence.topicsMatched = ctx.topics.filter((topic) => evidence.topics[topic]?.passage).length;
  evidence.countriesMatched = ctx.countries.filter((code) => evidence.countries[code]?.passage).length;
  evidence.regionsMatched = ctx.regions.filter((region) => evidence.regions[region]?.passage).length;
  return { ok: true, score, primaryMatch, passage, evidence };
}
