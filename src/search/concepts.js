/**
 * Phase 9 multilingual semantic concept understanding.
 *
 * Data-driven concept families support contextual phrase recognition, layperson
 * terminology and medical-term mapping without replacing hybrid E5/BM25
 * retrieval. Concept matching is retrieval/evidence only: it never produces
 * answer text and does not alter exact identifier guardrails.
 */
import { foldText, tokenize, foldToken } from './text.js';
import { tokensRelated, lightStem, stripDomainPhrases } from './query-focus.js';
import { stopwordsForLocale } from './stopwords.js';

export const CONCEPT_LOCALES = ['en', 'tr', 'zh', 'hi', 'es', 'fr', 'de', 'pt', 'ru', 'ar'];

const DIFFICULTY_HEADS = {
  en: ['difficulty', 'difficulties', 'problem', 'problems', 'issue', 'issues', 'trouble', 'troubles', 'struggle', 'struggles', 'struggling', 'challenge', 'challenges', 'disability', 'disabilities', 'disorder', 'disorders', 'weakness', 'weaknesses', 'hard', 'harder', 'understand', 'understanding', 'delayed', 'delay', 'delays', 'late', 'effort', 'effortful'],
  tr: ['güçlük', 'güçlüğü', 'güçlükleri', 'güçlükler', 'güçlükte', 'güçlükten', 'zorluk', 'zorluğu', 'zorlukları', 'zorluklar', 'zorlanma', 'zorlanıyor', 'zorlanıyorlar', 'sorun', 'sorunu', 'sorunları', 'sorunlar', 'problem', 'problemi', 'problemleri', 'problemler', 'bozukluk', 'bozukluğu', 'bozuklukları', 'eksiklik', 'eksikliği', 'eksiklikleri', 'sıkıntı', 'sıkıntısı', 'gecikme', 'gecikmesi', 'gecikmeler', 'gecikmiş'],
  es: ['dificultad', 'dificultades', 'problema', 'problemas', 'trastorno', 'trastornos', 'desafío', 'desafíos', 'reto', 'retos', 'cuesta', 'cuestan', 'mal', 'difícil', 'dificultan', 'retraso', 'retrasos', 'retrasa', 'retrasado', 'esfuerza', 'esfuerzan', 'esfuerzo', 'lucha', 'luchan'],
  fr: ['difficulté', 'difficultés', 'problème', 'problèmes', 'trouble', 'troubles', 'défi', 'défis', 'mal', 'peine', 'difficile', 'retard', 'retards', 'retardé', 'effort', 'efforts'],
  de: ['schwierigkeit', 'schwierigkeiten', 'problem', 'probleme', 'störung', 'störungen', 'schwäche', 'schwächen', 'beeinträchtigung', 'beeinträchtigungen', 'schwer', 'schwierig', 'verzögerung', 'verzögerungen', 'verzögert', 'mühe', 'anstrengung'],
  pt: ['dificuldade', 'dificuldades', 'problema', 'problemas', 'transtorno', 'transtornos', 'desafio', 'desafios', 'custa', 'custam', 'difícil', 'mal', 'atraso', 'atrasos', 'atrasado', 'esforço', 'esforco', 'luta'],
  ru: ['трудность', 'трудности', 'трудностей', 'трудностям', 'проблема', 'проблемы', 'проблем', 'нарушение', 'нарушения', 'нарушений', 'сложность', 'сложности', 'сложно', 'трудно', 'тяжело', 'сбой', 'сбои', 'задержка', 'задержки', 'задержек', 'задержку', 'задержкой', 'замедление', 'усилие', 'усилия'],
  ar: ['صعوبة', 'صعوبات', 'مشكلة', 'مشاكل', 'اضطراب', 'اضطرابات', 'عسر', 'ضعف', 'يعاني', 'تعاني', 'تواجه', 'تأخر', 'تاخر', 'تأخرت', 'تأخير'],
  hi: ['कठिनाई', 'कठिनाइयाँ', 'कठिनाइयां', 'समस्या', 'समस्याएँ', 'समस्याएं', 'परेशानी', 'परेशानियाँ', 'दिक्कत', 'दिक्कतें', 'विकार', 'अक्षमता', 'अक्षमताओं', 'कमजोरी', 'मुश्किल', 'कठिन', 'कष्ट', 'देरी', 'विलंब', 'देर', 'परिश्रम', 'कोशिश'],
  zh: ['困难', '障碍', '问题', '吃力', '吃力感', '困难问题', '迟缓', '发育迟缓', '延迟'],
};

const CONCEPTS = {
  learning_difficulty: {
    root: 'learning_difficulty',
    modifiers: {
      en: ['learning', 'learn', 'learns', 'learned', 'learnt', 'struggle'],
      tr: ['öğrenme', 'öğrenmede', 'öğrenmeyi', 'öğrenmenin', 'öğrenirken', 'öğreniyor', 'öğrenmek', 'öğrenmekte', 'öğrenmekten'],
      es: ['aprendizaje', 'aprender', 'aprende', 'aprenden', 'aprendiendo'],
      fr: ['apprentissage', 'apprendre', 'apprennent', 'apprend'],
      de: ['lernen', 'lern', 'lernt', 'lernst', 'lernend', 'lernende', 'lernender'],
      pt: ['aprendizagem', 'aprender', 'aprende', 'aprendem', 'aprendendo'],
      ru: ['обучение', 'обучения', 'обучению', 'обучении', 'обучением', 'учиться', 'учатся', 'учеба', 'учебе', 'учебы', 'учебные', 'учебный', 'учебная'],
      ar: ['التعلم', 'تعلم', 'تعلمية', 'تعليمي', 'تعليمية', 'الدراسة', 'دراسي', 'دراسية'],
      hi: ['सीखने', 'सीखना', 'सिखने', 'अधिगम'],
      zh: ['学习', '学业', '学'],
    },
    aliases: {
      en: ['learning disability', 'learning disabilities', 'learning difficulty', 'learning difficulties', 'learning problem', 'learning problems', 'learning disorder', 'learning disorders', 'learning issue', 'learning issues', 'trouble learning', 'struggle with learning', 'struggles with learning'],
      tr: ['öğrenme güçlüğü', 'öğrenme güçlükleri', 'öğrenme güçlüğü', 'öğrenme sorunu', 'öğrenme sorunları', 'öğrenme zorluğu', 'öğrenme zorlukları', 'öğrenmede zorlanma'],
      es: ['dificultades de aprendizaje', 'dificultad de aprendizaje', 'problemas de aprendizaje', 'trastorno del aprendizaje', 'dificultad para aprender', 'dificultades del aprendizaje'],
      fr: ["difficultés d'apprentissage", "difficulté d'apprentissage", "problèmes d'apprentissage", "trouble de l'apprentissage", "troubles d'apprentissage", 'difficultés scolaires', 'difficulté scolaire'],
      de: ['Lernschwierigkeiten', 'Lernschwierigkeit', 'Lernprobleme', 'Lernproblem', 'Lernstörung', 'Lernstörungen', 'Lernschwäche', 'Lernschwächen', 'Lernbeeinträchtigung', 'Lernbeeinträchtigungen'],
      pt: ['dificuldades de aprendizagem', 'dificuldade de aprendizagem', 'problemas de aprendizagem', 'transtorno de aprendizagem', 'dificuldade para aprender', 'dificuldades da aprendizagem', 'dificuldade escolar'],
      ru: ['трудности обучения', 'трудности в обучении', 'проблемы с обучением', 'нарушение обучения', 'учебные трудности', 'проблемы обучения', 'трудности с обучением', 'трудности в учебе'],
      ar: ['صعوبات التعلم', 'صعوبة في التعلم', 'مشاكل التعلم', 'اضطراب التعلم', 'صعوبة التعلم', 'صعوبات تعلمية', 'مشاكل في التعلم', 'صعوبات في التعلم'],
      hi: ['सीखने में कठिनाई', 'सीखने की समस्या', 'सीखने में परेशानी', 'अधिगम विकार', 'अधिगम कठिनाई', 'सीखने की समस्याएँ', 'सीखने की परेशानियाँ'],
      zh: ['学习困难', '学习障碍', '学习问题', '学习吃力', '学习方面的障碍', '学习方面的困难', '学习困难问题', '学习困难的问题'],
    },
    canonical: {
      en: ['learning disabilities', 'learning difficulties'],
      tr: ['öğrenme güçlükleri', 'öğrenme güçlüğü'],
      es: ['dificultades de aprendizaje', 'dificultad de aprendizaje'],
      fr: ["troubles d'apprentissage", "difficultés d'apprentissage"],
      de: ['Lernschwierigkeiten', 'Lernprobleme'],
      pt: ['dificuldades de aprendizagem', 'dificuldade de aprendizagem'],
      ru: ['трудности в обучении', 'трудности обучения'],
      ar: ['صعوبات التعلم', 'صعوبة في التعلم'],
      hi: ['सीखने में कठिनाई', 'अधिगम विकार'],
      zh: ['学习障碍', '学习困难'],
    },
  },
  reading_difficulty: {
    root: 'learning_difficulty',
    modifiers: {
      en: ['reading', 'read', 'reads', 'literacy'],
      tr: ['okuma', 'okumada', 'okumayı', 'okumak', 'okumakta', 'okurken', 'okuyamama', 'okuyamıyor'],
      es: ['lectura', 'leer', 'lee', 'leen', 'leyendo'],
      fr: ['lecture', 'lire', 'lisent', 'lit'],
      de: ['lesen', 'lese', 'liest', 'lesend', 'leseschwäche', 'leseschwierigkeiten', 'leseprobleme'],
      pt: ['leitura', 'ler', 'leem', 'lendo'],
      ru: ['чтение', 'чтения', 'чтению', 'чтении', 'читать', 'читает', 'читают', 'читаю'],
      ar: ['القراءة', 'قراءة', 'القراءه', 'قراءه', 'يقرأ', 'تقرأ'],
      hi: ['पढ़ने', 'पढ़ना', 'पढ़ाई', 'वाचन', 'रीडिंग'],
      zh: ['阅读', '读书', '识字', '读'],
    },
    aliases: {
      en: ['reading disability', 'reading disabilities', 'reading difficulty', 'reading difficulties', 'reading problem', 'reading problems', 'trouble reading', 'difficulty reading'],
      tr: ['okuma güçlüğü', 'okuma güçlükleri', 'okuma sorunu', 'okumada zorlanma'],
      es: ['dificultad de lectura', 'dificultades de lectura', 'problemas de lectura', 'dificultad para leer'],
      fr: ['difficulté de lecture', 'difficultés de lecture', 'difficulté à lire', 'problèmes de lecture'],
      de: ['Leseschwierigkeiten', 'Leseschwäche', 'Leseprobleme', 'Lese-Rechtschreib-Schwäche'],
      pt: ['dificuldade de leitura', 'dificuldades de leitura', 'problemas de leitura', 'dificuldade para ler'],
      ru: ['трудности с чтением', 'трудности чтения', 'нарушение чтения', 'проблемы с чтением'],
      ar: ['صعوبة القراءة', 'صعوبات القراءة', 'مشاكل القراءة', 'صعوبة في القراءة'],
      hi: ['पढ़ने में कठिनाई', 'पढ़ने में परेशानी', 'पढ़ने की समस्या'],
      zh: ['阅读困难', '阅读障碍', '阅读吃力', '读写困难'],
    },
    canonical: {
      en: ['reading difficulties', 'dyslexia', 'learning disabilities'],
      tr: ['okuma güçlüğü', 'disleksi', 'öğrenme güçlükleri'],
      es: ['dificultades de lectura', 'dislexia', 'dificultades de aprendizaje'],
      fr: ['difficultés de lecture', 'dyslexie', "troubles d'apprentissage"],
      de: ['Leseschwierigkeiten', 'Legasthenie', 'Lernschwierigkeiten'],
      pt: ['dificuldades de leitura', 'dislexia', 'dificuldades de aprendizagem'],
      ru: ['трудности с чтением', 'дислексия', 'трудности обучения'],
      ar: ['صعوبة القراءة', 'عسر القراءة', 'صعوبات التعلم'],
      hi: ['पढ़ने में कठिनाई', 'डिस्लेक्सिया', 'सीखने में कठिनाई'],
      zh: ['阅读困难', '阅读障碍', '学习障碍'],
    },
  },
  writing_difficulty: {
    root: 'learning_difficulty',
    modifiers: {
      en: ['writing', 'write', 'writes', 'handwriting', 'spelling'],
      tr: ['yazma', 'yazmada', 'yazmayı', 'yazmak', 'yazarken', 'yazamama', 'yazamıyor', 'yazılı'],
      es: ['escritura', 'escribir', 'escribe', 'escriben', 'escribiendo'],
      fr: ['écriture', 'écrire', 'écrivent', 'écrit'],
      de: ['schreiben', 'schreibe', 'schreibst', 'schreibt', 'schreibend', 'schreibschwäche', 'schreibschwierigkeiten', 'rechtschreibung'],
      pt: ['escrita', 'escrever', 'escreve', 'escrevem', 'escrevendo'],
      ru: ['письмо', 'письма', 'письму', 'письме', 'писать', 'пишет', 'пишут', 'письменный'],
      ar: ['الكتابة', 'كتابة', 'يكتب', 'تكتب'],
      hi: ['लिखने', 'लिखना', 'लेखन', 'लिखता', 'लिखती'],
      zh: ['书写', '写作', '写字'],
    },
    aliases: {
      en: ['writing disability', 'writing difficulties', 'writing difficulty', 'writing problem', 'writing problems', 'trouble writing', 'difficulty writing'],
      tr: ['yazma güçlüğü', 'yazma güçlükleri', 'yazma sorunu', 'yazılı anlatım güçlüğü', 'yazmada zorlanma'],
      es: ['dificultad de escritura', 'dificultades de escritura', 'dificultad para escribir', 'problemas de escritura'],
      fr: ["difficulté d'écriture", "difficultés d'écriture", 'difficulté à écrire', "problèmes d'écriture"],
      de: ['Schreibschwierigkeiten', 'Schreibschwäche', 'Rechtschreibschwäche', 'Schreibprobleme'],
      pt: ['dificuldade de escrita', 'dificuldades de escrita', 'dificuldade para escrever', 'problemas de escrita'],
      ru: ['трудности с письмом', 'трудности письма', 'нарушение письма', 'проблемы с письмом'],
      ar: ['صعوبة الكتابة', 'صعوبات الكتابة', 'مشاكل الكتابة', 'صعوبة في الكتابة'],
      hi: ['लिखने में कठिनाई', 'लिखने में परेशानी', 'लेखन विकार'],
      zh: ['书写困难', '书写障碍', '书写吃力', '写作困难'],
    },
    canonical: {
      en: ['writing difficulties', 'dysgraphia', 'learning disabilities'],
      tr: ['yazma güçlüğü', 'disgrafi', 'öğrenme güçlükleri'],
      es: ['dificultades de escritura', 'disgrafía', 'dificultades de aprendizaje'],
      fr: ["difficultés d'écriture", 'dysgraphie', "troubles d'apprentissage"],
      de: ['Schreibschwierigkeiten', 'Dysgraphie', 'Lernschwierigkeiten'],
      pt: ['dificuldades de escrita', 'disgrafia', 'dificuldades de aprendizagem'],
      ru: ['трудности с письмом', 'дисграфия', 'трудности обучения'],
      ar: ['صعوبة الكتابة', 'عسر الكتابة', 'صعوبات التعلم'],
      hi: ['लिखने में कठिनाई', 'डिस्ग्राफिया', 'सीखने में कठिनाई'],
      zh: ['书写困难', '书写障碍', '学习障碍'],
    },
  },
  math_difficulty: {
    root: 'learning_difficulty',
    modifiers: {
      en: ['math', 'maths', 'mathematics', 'arithmetic', 'calculation', 'calculating', 'numbers'],
      tr: ['matematik', 'matematikte', 'matematiği', 'matematiğini', 'matematiksel', 'hesaplama', 'hesap'],
      es: ['matemáticas', 'matematicas', 'matemática', 'calculo', 'cálculo', 'calcular', 'números'],
      fr: ['mathématiques', 'maths', 'calcul', 'calculer', 'nombres'],
      de: ['mathematik', 'mathe', 'rechnen', 'rechen', 'zahlen'],
      pt: ['matemática', 'matematica', 'cálculo', 'calculo', 'calcular', 'números'],
      ru: ['математика', 'математики', 'математике', 'математику', 'счет', 'счёта', 'считать', 'вычисления'],
      ar: ['الرياضيات', 'رياضيات', 'الحساب', 'حساب', 'يحسب'],
      hi: ['गणित', 'हिसाब', 'गिनती', 'अंकगणित'],
      zh: ['数学', '计算', '算术'],
    },
    aliases: {
      en: ['math disability', 'math difficulties', 'math difficulty', 'math problem', 'math problems', 'mathematics difficulties', 'dyscalculia'],
      tr: ['matematik güçlüğü', 'matematik güçlükleri', 'matematik sorunu', 'matematikte zorlanma', 'hesaplama güçlüğü'],
      es: ['dificultad en matemáticas', 'dificultades en matemáticas', 'dificultad para las matemáticas', 'problemas de matemáticas', 'discalculia'],
      fr: ['difficulté en mathématiques', 'difficultés en mathématiques', 'problèmes de mathématiques', 'dyscalculie'],
      de: ['Rechenschwierigkeiten', 'Rechenschwäche', 'Matheschwierigkeiten', 'Matheprobleme', 'Dyskalkulie'],
      pt: ['dificuldade em matemática', 'dificuldades em matemática', 'problemas de matemática', 'discalculia'],
      ru: ['трудности с математикой', 'трудности в математике', 'проблемы с математикой', 'дискалькулия'],
      ar: ['صعوبة في الرياضيات', 'صعوبات الرياضيات', 'صعوبة الحساب', 'عسر الحساب'],
      hi: ['गणित में कठिनाई', 'गणित में परेशानी', 'गणित की समस्या', 'डिस्कैल्कुलिया'],
      zh: ['数学困难', '数学障碍', '计算障碍', '计算困难'],
    },
    canonical: {
      en: ['math difficulties', 'dyscalculia', 'learning disabilities'],
      tr: ['matematik güçlüğü', 'diskalkuli', 'öğrenme güçlükleri'],
      es: ['dificultades en matemáticas', 'discalculia', 'dificultades de aprendizaje'],
      fr: ['difficultés en mathématiques', 'dyscalculie', "troubles d'apprentissage"],
      de: ['Rechenschwierigkeiten', 'Dyskalkulie', 'Lernschwierigkeiten'],
      pt: ['dificuldades em matemática', 'discalculia', 'dificuldades de aprendizagem'],
      ru: ['трудности с математикой', 'дискалькулия', 'трудности обучения'],
      ar: ['صعوبة الحساب', 'عسر الحساب', 'صعوبات التعلم'],
      hi: ['गणित में कठिनाई', 'डिस्कैल्कुलिया', 'सीखने में कठिनाई'],
      zh: ['数学困难', '计算障碍', '学习障碍'],
    },
  },
  dyslexia: {
    root: 'learning_difficulty',
    aliases: {
      en: ['dyslexia', 'dyslexic', 'developmental dyslexia'],
      tr: ['disleksi', 'dislektik'],
      es: ['dislexia'],
      fr: ['dyslexie'],
      de: ['Legasthenie', 'Dyslexie', 'Lese-Rechtschreib-Schwäche'],
      pt: ['dislexia'],
      ru: ['дислексия', 'дислексией', 'дислексии'],
      ar: ['عسر القراءة', 'ديسلكسيا', 'الديسلكسيا'],
      hi: ['डिस्लेक्सिया', 'डिस्लेक्सिया'],
      zh: ['阅读障碍', '读写困难', '失读症', '阅读困难'],
    },
    canonical: {
      en: ['dyslexia', 'learning disabilities'], tr: ['disleksi', 'öğrenme güçlükleri'], es: ['dislexia', 'dificultades de aprendizaje'], fr: ['dyslexie', "troubles d'apprentissage"], de: ['Legasthenie', 'Lernschwierigkeiten'], pt: ['dislexia', 'dificuldades de aprendizagem'], ru: ['дислексия', 'трудности обучения'], ar: ['عسر القراءة', 'صعوبات التعلم'], hi: ['डिस्लेक्सिया', 'सीखने में कठिनाई'], zh: ['阅读障碍', '学习障碍'],
    },
  },
  dysgraphia: {
    root: 'learning_difficulty',
    aliases: {
      en: ['dysgraphia', 'dysgraphic'],
      tr: ['disgrafi'],
      es: ['disgrafía', 'disgrafia'],
      fr: ['dysgraphie'],
      de: ['Dysgraphie'],
      pt: ['disgrafia'],
      ru: ['дисграфия', 'дисграфией', 'дисграфии'],
      ar: ['عسر الكتابة', 'ديسجرافيا'],
      hi: ['डिस्ग्राफिया', 'डिस्ग्राफ़िया'],
      zh: ['书写障碍', '书写困难', '书写表达障碍'],
    },
    canonical: {
      en: ['dysgraphia', 'learning disabilities'], tr: ['disgrafi', 'yazma güçlüğü', 'öğrenme güçlükleri'], es: ['disgrafía', 'dificultades de aprendizaje'], fr: ['dysgraphie', "troubles d'apprentissage"], de: ['Dysgraphie', 'Lernschwierigkeiten'], pt: ['disgrafia', 'dificuldades de aprendizagem'], ru: ['дисграфия', 'трудности обучения'], ar: ['عسر الكتابة', 'صعوبات التعلم'], hi: ['डिस्ग्राफिया', 'सीखने में कठिनाई'], zh: ['书写障碍', '学习障碍'],
    },
  },
  dyscalculia: {
    root: 'learning_difficulty',
    aliases: {
      en: ['dyscalculia', 'dyscalculic'],
      tr: ['diskalkuli'],
      es: ['discalculia'],
      fr: ['dyscalculie'],
      de: ['Dyskalkulie'],
      pt: ['discalculia'],
      ru: ['дискалькулия', 'дискалькулией', 'дискалькулии'],
      ar: ['عسر الحساب', 'ديسكالكوليا'],
      hi: ['डिस्कैल्कुलिया', 'डिस्कैलकुलिया'],
      zh: ['计算障碍', '计算困难', '数学障碍'],
    },
    canonical: {
      en: ['dyscalculia', 'learning disabilities'], tr: ['diskalkuli', 'matematik güçlüğü', 'öğrenme güçlükleri'], es: ['discalculia', 'dificultades de aprendizaje'], fr: ['dyscalculie', "troubles d'apprentissage"], de: ['Dyskalkulie', 'Lernschwierigkeiten'], pt: ['discalculia', 'dificuldades de aprendizagem'], ru: ['дискалькулия', 'трудности обучения'], ar: ['عسر الحساب', 'صعوبات التعلم'], hi: ['डिस्कैल्कुलिया', 'सीखने में कठिनाई'], zh: ['计算障碍', '学习障碍'],
    },
  },
  attention_difficulty: {
    root: 'learning_difficulty',
    modifiers: {
      en: ['attention', 'concentration', 'focus', 'focusing'],
      tr: ['dikkat', 'dikkati', 'dikkatini', 'odaklanma', 'konsantrasyon'],
      es: ['atención', 'atencion', 'concentración', 'concentracion', 'enfocar'],
      fr: ['attention', 'concentration', 'concentrer'],
      de: ['aufmerksamkeit', 'konzentration', 'konzentrieren', 'fokus'],
      pt: ['atenção', 'atencao', 'concentração', 'concentracao', 'foco'],
      ru: ['внимание', 'внимания', 'концентрация', 'концентрации', 'сосредоточиться', 'фокус'],
      ar: ['الانتباه', 'انتباه', 'التركيز', 'تركيز'],
      hi: ['ध्यान', 'एकाग्रता', 'मन', 'फोकस'],
      zh: ['注意力', '专注', '注意', '专心'],
    },
    aliases: {
      en: ['attention deficit', 'attention problem', 'attention problems', 'attention difficulties', 'attention difficulty', 'trouble concentrating', 'difficulty concentrating'],
      tr: ['dikkat eksikliği', 'dikkat sorunu', 'dikkat sorunları', 'dikkat güçlüğü', 'dikkat dağınıklığı'],
      es: ['déficit de atención', 'problemas de atención', 'dificultad de atención', 'dificultad para concentrarse'],
      fr: ["déficit d'attention", "problèmes d'attention", "difficulté d'attention", 'difficulté à se concentrer'],
      de: ['Aufmerksamkeitsdefizit', 'Aufmerksamkeitsprobleme', 'Aufmerksamkeitsschwierigkeiten', 'Konzentrationsschwierigkeiten'],
      pt: ['déficit de atenção', 'problemas de atenção', 'dificuldade de atenção', 'dificuldade para se concentrar'],
      ru: ['дефицит внимания', 'проблемы с вниманием', 'трудности с вниманием', 'нарушение внимания'],
      ar: ['ضعف الانتباه', 'مشاكل الانتباه', 'صعوبة الانتباه', 'اضطراب الانتباه'],
      hi: ['ध्यान की कमी', 'ध्यान की समस्या', 'ध्यान में कठिनाई'],
      zh: ['注意力缺陷', '注意力问题', '注意力困难', '注意力不集中'],
    },
    canonical: {
      en: ['attention problems', 'learning disabilities'], tr: ['dikkat sorunları', 'öğrenme güçlükleri'], es: ['problemas de atención', 'dificultades de aprendizaje'], fr: ["problèmes d'attention", "troubles d'apprentissage"], de: ['Aufmerksamkeitsprobleme', 'Lernschwierigkeiten'], pt: ['problemas de atenção', 'dificuldades de aprendizagem'], ru: ['проблемы с вниманием', 'трудности обучения'], ar: ['مشاكل الانتباه', 'صعوبات التعلم'], hi: ['ध्यान की समस्या', 'सीखने में कठिनाई'], zh: ['注意力问题', '学习障碍'],
    },
  },
  swallowing_difficulty: {
    root: 'swallowing_difficulty',
    modifiers: {
      en: ['swallowing', 'swallow', 'swallows', 'swallowed', 'deglutition'],
      tr: ['yutma', 'yutmada', 'yutmayı', 'yutmak', 'yutkunma', 'yutkunmada', 'yutkunmak', 'yutamama'],
      es: ['tragar', 'trago', 'deglución', 'deglucion', 'deglutir'],
      fr: ['avaler', 'déglutition', 'deglutition', 'avale'],
      de: ['schlucken', 'schluck'],
      pt: ['engolir', 'deglutição', 'degluticao', 'deglutir', 'engole'],
      ru: ['глотание', 'глотания', 'глотанию', 'глотании', 'глотать', 'глотнуть', 'проглотить', 'проглатывание'],
      ar: ['البلع', 'بلع', 'الابتلاع', 'ابتلاع', 'يبلع', 'تبلع'],
      hi: ['निगलने', 'निगलना', 'निगल', 'ग्रास', 'निगलता', 'निगलती'],
      zh: ['吞咽', '咽下', '吞'],
    },
    aliases: {
      en: ['dysphagia', 'swallowing difficulty', 'swallowing difficulties', 'difficulty swallowing', 'trouble swallowing', 'swallowing problem', 'swallowing problems'],
      tr: ['disfaji', 'yutma güçlüğü', 'yutma güçlükleri', 'yutkunma sorunu', 'yutma sorunu', 'yutmada zorlanma'],
      es: ['disfagia', 'dificultad para tragar', 'dificultad al tragar', 'problemas para tragar', 'problemas al tragar'],
      fr: ['dysphagie', 'difficulté à avaler', 'difficultés à avaler', 'problème pour avaler', 'problèmes pour avaler'],
      de: ['Dysphagie', 'Schluckbeschwerden', 'Schluckstörung', 'Schluckstörungen', 'Schluckbeschwerde', 'Probleme beim Schlucken'],
      pt: ['disfagia', 'dificuldade para engolir', 'dificuldade de deglutição', 'problemas ao engolir', 'problemas para engolir'],
      ru: ['дисфагия', 'трудности с глотанием', 'затруднение глотания', 'проблемы с глотанием'],
      ar: ['عسر البلع', 'صعوبة البلع', 'صعوبة في البلع', 'مشكلة في البلع', 'مشاكل البلع'],
      hi: ['डिस्फेजिया', 'निगलने में कठिनाई', 'निगलने में परेशानी', 'निगलने की समस्या'],
      zh: ['吞咽困难', '吞咽障碍', '吞咽有问题', '吞咽问题'],
    },
    canonical: {
      en: ['swallowing difficulty', 'dysphagia'], tr: ['yutma güçlüğü', 'disfaji'], es: ['dificultad para tragar', 'disfagia'], fr: ['difficultés à avaler', 'dysphagie'], de: ['Schluckbeschwerden', 'Dysphagie'], pt: ['dificuldade de deglutição', 'disfagia'], ru: ['затруднение глотания', 'дисфагия'], ar: ['صعوبة البلع', 'عسر البلع'], hi: ['निगलने में कठिनाई', 'डिस्फेजिया'], zh: ['吞咽困难', '吞咽障碍'],
    },
  },
  breathing_difficulty: {
    root: 'breathing_difficulty',
    modifiers: {
      en: ['breathing', 'breathe', 'breath', 'breaths', 'respiratory', 'respiration'],
      tr: ['solunum', 'solunumu', 'solunumda', 'nefes', 'nefesi', 'solumak'],
      es: ['respirar', 'respiración', 'respiracion', 'respira', 'respiran', 'aliento'],
      fr: ['respirer', 'respiration', 'respire', 'respirent', 'souffle'],
      de: ['atmen', 'atmung', 'atem', 'atemwegs', 'atemwege', 'atemnot'],
      pt: ['respirar', 'respiração', 'respiracao', 'respira', 'respiram', 'fôlego'],
      ru: ['дыхание', 'дыхания', 'дыханию', 'дыхании', 'дышать', 'дышит', 'дышат', 'респираторный', 'респираторных'],
      ar: ['التنفس', 'تنفس', 'يتنفس', 'تتنفس'],
      hi: ['सांस', 'श्वसन', 'साँस', 'सांस लेने', 'साँस लेने'],
      zh: ['呼吸', '喘气', '换气'],
    },
    aliases: {
      en: ['dyspnea', 'shortness of breath', 'breathing difficulty', 'breathing difficulties', 'difficulty breathing', 'trouble breathing', 'breathing problems', 'breathing problem', 'respiratory health', 'respiratory care', 'respiratory problems', 'respiratory disease'],
      tr: ['dispne', 'nefes darlığı', 'solunum güçlüğü', 'solunum güçlükleri', 'solunum sorunu', 'solunum sorunları', 'nefes alma güçlüğü', 'solunum sağlığı', 'solunum bakımı'],
      es: ['disnea', 'falta de aire', 'dificultad para respirar', 'dificultad al respirar', 'problemas para respirar', 'problemas respiratorios', 'salud respiratoria', 'atención respiratoria'],
      fr: ['dyspnée', 'essoufflement', 'difficulté à respirer', 'difficultés à respirer', 'problèmes respiratoires', 'santé respiratoire', 'soins respiratoires'],
      de: ['Dyspnoe', 'Atemnot', 'Atembeschwerden', 'Atemprobleme', 'Atmungsprobleme', 'Atemwegsgesundheitsversorgung', 'Atemwegsgesundheit', 'Atemgesundheit', 'Atemtherapie'],
      pt: ['dispneia', 'falta de ar', 'dificuldade para respirar', 'dificuldade ao respirar', 'problemas para respirar', 'problemas respiratórios', 'saúde respiratória', 'cuidados respiratórios'],
      ru: ['одышка', 'затруднение дыхания', 'трудности с дыханием', 'проблемы с дыханием', 'дыхательная недостаточность', 'респираторных заболеваний', 'дыхательная терапия'],
      ar: ['ضيق التنفس', 'صعوبة التنفس', 'صعوبة في التنفس', 'مشاكل التنفس', 'الرعاية الصحية التنفسية', 'الصحية التنفسية', 'التنفسية', 'أمراض الجهاز التنفسي'],
      hi: ['डिस्पनिया', 'सांस की तकलीफ', 'सांस लेने में कठिनाई', 'सांस लेने में परेशानी', 'श्वसन समस्या', 'श्वसन स्वास्थ्य', 'सांस की समस्या'],
      zh: ['呼吸困难', '呼吸障碍', '呼吸衰竭', '睡眠呼吸障碍', '呼吸问题', '呼吸系统健康', '呼吸护理', '呼吸系统'],
    },
    canonical: {
      en: ['respiratory health', 'breathing difficulties', 'shortness of breath'], tr: ['solunum sağlığı', 'solunum güçlüğü', 'nefes darlığı'], es: ['salud respiratoria', 'dificultad para respirar', 'disnea'], fr: ['santé respiratoire', 'difficulté à respirer', 'dyspnée'], de: ['Atemwegsgesundheitsversorgung', 'Atembeschwerden', 'Atemnot'], pt: ['saúde respiratória', 'dificuldade para respirar', 'dispneia'], ru: ['респираторных заболеваний', 'затруднение дыхания', 'одышка'], ar: ['الرعاية الصحية التنفسية', 'صعوبة التنفس', 'ضيق التنفس'], hi: ['श्वसन स्वास्थ्य देखभाल', 'सांस लेने में कठिनाई', 'सांस की तकलीफ'], zh: ['呼吸系统健康', '呼吸困难', '呼吸衰竭'],
    },
  },
  speech_difficulty: {
    root: 'speech_difficulty',
    modifiers: {
      en: ['speech', 'speaking', 'speak', 'speaks', 'language', 'talking', 'talk', 'verbal', 'communication'],
      tr: ['konuşma', 'konuşmada', 'konuşmayı', 'konuşmak', 'konuşamama', 'dil', 'dil gelişimi', 'dil gelişiminde'],
      es: ['habla', 'lenguaje', 'hablar', 'comunicación', 'comunicacion'],
      fr: ['parole', 'langage', 'parler', 'communication'],
      de: ['sprache', 'sprechen', 'sprachverzögerung', 'sprachentwicklung', 'sprachstörung', 'sprachstörungen', 'sprachschwierigkeiten', 'sprachschwäche'],
      pt: ['fala', 'linguagem', 'falar', 'comunicação', 'comunicacao'],
      ru: ['речь', 'речи', 'речью', 'речевой', 'речевого', 'говорить', 'разговор', 'язык', 'речевое'],
      ar: ['النطق', 'نطق', 'الكلام', 'كلام', 'اللغة', 'لغة', 'التحدث', 'تحدث'],
      hi: ['बोलने', 'बोलना', 'भाषा', 'वाक्', 'वाणी', 'बोली', 'संवाद'],
      zh: ['言语', '语言', '说话', '讲话', '表达', '发音'],
    },
    aliases: {
      en: ['speech delay', 'speech delays', 'language delay', 'language delays', 'speech difficulty', 'speech difficulties', 'speech problem', 'speech problems', 'speech disorder', 'speech impairment', 'trouble speaking', 'difficulty speaking', 'late talker'],
      tr: ['konuşma gecikmesi', 'konuşma gecikmeleri', 'dil gelişimi gecikmesi', 'dil gecikmesi', 'konuşma güçlüğü', 'konuşma güçlükleri', 'konuşma sorunu', 'konuşma sorunları', 'konuşma bozukluğu'],
      es: ['retraso del habla', 'retraso del lenguaje', 'trastorno del habla', 'dificultad para hablar', 'dificultades del habla', 'problemas del habla', 'trastorno del lenguaje'],
      fr: ['retard de langage', 'retard de parole', "trouble du langage", 'difficulté à parler', 'difficultés de langage', 'troubles du langage'],
      de: ['Sprachverzögerung', 'Sprachentwicklungsstörung', 'Sprachstörung', 'Sprachstörungen', 'Sprachschwierigkeiten', 'Sprachschwäche', 'Probleme beim Sprechen'],
      pt: ['atraso na fala', 'atraso de fala', 'atraso de linguagem', 'atraso na linguagem', 'dificuldade para falar', 'distúrbio de linguagem', 'transtorno de linguagem', 'problemas de fala'],
      ru: ['задержка речи', 'задержка речевого развития', 'нарушение речи', 'трудности с речью', 'речевые нарушения', 'проблемы с речью'],
      ar: ['تأخر النطق', 'تأخر الكلام', 'تأخر اللغة', 'اضطراب النطق', 'صعوبة الكلام', 'صعوبة في الكلام', 'مشاكل النطق', 'مشاكل الكلام'],
      hi: ['बोलने में देरी', 'भाषा विकास में देरी', 'वाक् विलंब', 'बोलने में कठिनाई', 'बोलने में परेशानी', 'भाषा विकार'],
      zh: ['语言发育迟缓', '言语迟缓', '语言延迟', '语言障碍', '言语困难', '说话困难', '表达困难'],
    },
    canonical: {
      en: ['speech delay', 'speech difficulties'], tr: ['konuşma gecikmesi', 'konuşma güçlüğü'], es: ['retraso del habla', 'dificultad para hablar'], fr: ['retard de langage', 'difficulté à parler'], de: ['Sprachverzögerung', 'Sprachschwierigkeiten'], pt: ['atraso na fala', 'dificuldade para falar'], ru: ['задержка речи', 'трудности с речью'], ar: ['تأخر النطق', 'صعوبة الكلام'], hi: ['बोलने में देरी', 'वाक् विलंब'], zh: ['语言发育迟缓', '言语困难'],
    },
  },
  constipation: {
    root: 'constipation',
    aliases: {
      en: ['constipation', 'constipated', 'bowel problems'],
      tr: ['kabızlık', 'kabızlığın', 'kabızlığı', 'kabız', 'konstipasyon', 'konstipasyonu'],
      es: ['estreñimiento', 'estrenimiento', 'estreñido', 'constipación'],
      fr: ['constipation', 'constipé', 'constipée'],
      de: ['Verstopfung', 'verstopft', 'Obstipation'],
      pt: ['constipação', 'constipacao', 'constipado', 'prisão de ventre', 'prisao de ventre'],
      ru: ['запор', 'запора', 'запором', 'запоры', 'констипация'],
      ar: ['الإمساك', 'امساك', 'إمساك', 'ممسك'],
      hi: ['कब्ज', 'कब्ज़', 'कब्ज से'],
      zh: ['便秘'],
    },
    canonical: {
      en: ['constipation'], tr: ['kabızlık', 'konstipasyon'], es: ['estreñimiento'], fr: ['constipation'], de: ['Verstopfung'], pt: ['constipação', 'prisão de ventre'], ru: ['запор'], ar: ['الإمساك'], hi: ['कब्ज'], zh: ['便秘'],
    },
  },
  nutrition: {
    root: 'nutrition',
    aliases: {
      en: ['nutrition', 'diet', 'dietary', 'food'],
      tr: ['beslenme', 'besin', 'beslenmesi', 'beslenmede'],
      es: ['nutrición', 'nutricion', 'alimentación', 'alimentacion', 'dieta'],
      fr: ['nutrition', 'alimentation', 'régime', 'regime'],
      de: ['Ernährung', 'Ernahrung', 'Nahrung', 'Essen'],
      pt: ['nutrição', 'nutricao', 'alimentação', 'alimentacao', 'dieta'],
      ru: ['питание', 'питания', 'питанию', 'питании', 'диета', 'еда'],
      ar: ['التغذية', 'تغذية', 'غذاء', 'غذائي', 'نظام غذائي'],
      hi: ['पोषण', 'आहार', 'खानपान', 'भोजन'],
      zh: ['营养', '饮食', '膳食'],
    },
    canonical: {
      en: ['nutrition'], tr: ['beslenme'], es: ['nutrición'], fr: ['nutrition'], de: ['Ernährung'], pt: ['nutrição'], ru: ['питание'], ar: ['التغذية'], hi: ['पोषण'], zh: ['营养'],
    },
  },
  walking_difficulty: {
    root: 'walking_difficulty',
    modifiers: {
      en: ['walking', 'walk', 'walks', 'ambulation', 'gait'],
      tr: ['yürüme', 'yürümede', 'yürümek', 'yürürken', 'yürüyememe', 'yürüyemiyor'],
      es: ['caminar', 'marcha', 'camina', 'caminando'],
      fr: ['marcher', 'marche', 'marchent'],
      de: ['gehen', 'laufen', 'gang'],
      pt: ['andar', 'caminhada', 'caminhar', 'marcha'],
      ru: ['ходьба', 'ходьбе', 'ходить', 'походка'],
      ar: ['المشي', 'مشي', 'يسير', 'السير'],
      hi: ['चलने', 'चलना', 'चाल', 'चलने में'],
      zh: ['走路', '行走', '步行'],
    },
    aliases: {
      en: ['difficulty walking', 'walking difficulty', 'walking difficulties', 'trouble walking', 'gait problems', 'walking problems'],
      tr: ['yürüme güçlüğü', 'yürümede zorlanma', 'yürüme sorunu', 'yürüyememe'],
      es: ['dificultad para caminar', 'problemas para caminar', 'dificultad al caminar'],
      fr: ['difficulté à marcher', 'difficultés à marcher', 'troubles de la marche'],
      de: ['Gehschwierigkeiten', 'Gangschwierigkeiten', 'Schwierigkeiten beim Gehen', 'Gehstörung'],
      pt: ['dificuldade para andar', 'dificuldade para caminhar', 'dificuldades de marcha'],
      ru: ['трудности при ходьбе', 'трудности с ходьбой', 'нарушение походки', 'проблемы с ходьбой'],
      ar: ['صعوبة المشي', 'صعوبة في المشي', 'مشاكل المشي'],
      hi: ['चलने में कठिनाई', 'चलने में परेशानी', 'चलने की समस्या'],
      zh: ['走路困难', '行走困难', '步行困难'],
    },
    canonical: {
      en: ['difficulty walking', 'walking difficulties'], tr: ['yürüme güçlüğü'], es: ['dificultad para caminar'], fr: ['difficulté à marcher'], de: ['Gehschwierigkeiten'], pt: ['dificuldade para andar'], ru: ['трудности при ходьбе'], ar: ['صعوبة المشي'], hi: ['चलने में कठिनाई'], zh: ['走路困难'],
    },
  },
  stairs_difficulty: {
    root: 'stairs_difficulty',
    modifiers: {
      en: ['stairs', 'stair', 'staircase', 'climbing'],
      tr: ['merdiven', 'merdivenler', 'merdivenden', 'merdivenlerden', 'çıkma', 'çıkmada', 'çıkmak'],
      es: ['escaleras', 'escalera', 'subir'],
      fr: ['escaliers', 'escalier', 'monter'],
      de: ['treppen', 'treppe', 'treppensteigen'],
      pt: ['escadas', 'escada', 'subir'],
      ru: ['лестница', 'лестнице', 'лестницы', 'подниматься', 'подъем'],
      ar: ['السلالم', 'سلالم', 'الدرج', 'درج', 'صعود'],
      hi: ['सीढ़ियाँ', 'सीढ़ी', 'सीढ़ियां', 'चढ़ने'],
      zh: ['楼梯', '爬楼', '上楼梯'],
    },
    aliases: {
      en: ['climbing stairs', 'difficulty climbing stairs', 'stairs difficulty', 'problems climbing stairs'],
      tr: ['merdiven çıkma güçlüğü', 'merdiven çıkmada zorlanma', 'merdiven çıkma sorunu', 'merdiven çıkmada güçlük'],
      es: ['dificultad para subir escaleras', 'problemas para subir escaleras', 'dificultad al subir escaleras'],
      fr: ['difficulté à monter les escaliers', 'difficultés à monter les escaliers', 'problèmes pour monter les escaliers'],
      de: ['Schwierigkeiten beim Treppensteigen', 'Treppensteigen fällt schwer', 'Treppensteigschwierigkeiten'],
      pt: ['dificuldade para subir escadas', 'dificuldade ao subir escadas', 'problemas para subir escadas'],
      ru: ['трудно подниматься по лестнице', 'трудности с лестницей', 'проблемы при подъеме по лестнице', 'подъем по лестнице'],
      ar: ['صعوبة صعود الدرج', 'صعوبة صعود السلالم', 'مشاكل صعود الدرج'],
      hi: ['सीढ़ियाँ चढ़ने में कठिनाई', 'सीढ़ियां चढ़ने में परेशानी', 'सीढ़ी चढ़ने की समस्या'],
      zh: ['爬楼梯困难', '上楼梯困难', '爬楼困难'],
    },
    canonical: {
      en: ['time to climb four stairs', 'climbing stairs'], tr: ['merdiven çıkma güçlüğü'], es: ['dificultad para subir escaleras'], fr: ['difficulté à monter les escaliers'], de: ['Schwierigkeiten beim Treppensteigen'], pt: ['dificuldade para subir escadas'], ru: ['подъем по лестнице'], ar: ['صعوبة صعود الدرج'], hi: ['सीढ़ियाँ चढ़ने में कठिनाई'], zh: ['爬楼梯困难'],
    },
  },
  sleep_difficulty: {
    root: 'sleep_difficulty',
    modifiers: {
      en: ['sleep', 'sleeping', 'asleep', 'bedtime'],
      tr: ['uyku', 'uykusu', 'uyumak', 'uyurken', 'uyuyamama', 'uykusuzluk'],
      es: ['sueño', 'sueno', 'dormir', 'durmiendo'],
      fr: ['sommeil', 'dormir', 'dort'],
      de: ['schlaf', 'schlafen', 'schlafstörung', 'schlafstörungen', 'einschlafen'],
      pt: ['sono', 'dormir', 'dormindo'],
      ru: ['сон', 'сна', 'сну', 'спать', 'засыпать', 'бессонница'],
      ar: ['النوم', 'نوم', 'ينام', 'الأرق'],
      hi: ['नींद', 'सोना', 'सोने', 'अनिद्रा'],
      zh: ['睡眠', '睡觉', '入睡'],
    },
    aliases: {
      en: ['sleep problems', 'sleep difficulties', 'sleep difficulty', 'trouble sleeping', 'difficulty sleeping', 'sleep disorder', 'sleep apnea'],
      tr: ['uyku güçlüğü', 'uyku sorunu', 'uyku sorunları', 'uyumakta zorlanma', 'uyku bozukluğu', 'uyku apnesi'],
      es: ['problemas de sueño', 'dificultad para dormir', 'dificultades de sueño', 'trastorno del sueño'],
      fr: ['problèmes de sommeil', 'difficulté à dormir', 'difficultés de sommeil', 'trouble du sommeil'],
      de: ['Schlafprobleme', 'Schlafschwierigkeiten', 'Schlafstörung', 'Schlafstörungen', 'Probleme beim Schlafen', 'Schlafapnoe'],
      pt: ['problemas de sono', 'dificuldade para dormir', 'dificuldades de sono', 'distúrbio do sono', 'apneia do sono'],
      ru: ['проблемы со сном', 'трудности со сном', 'нарушение сна', 'сонное апноэ'],
      ar: ['صعوبة النوم', 'مشاكل النوم', 'اضطراب النوم', 'انقطاع النفس النومي'],
      hi: ['नींद में कठिनाई', 'नींद की समस्या', 'सोने में परेशानी', 'नींद की समस्याएँ'],
      zh: ['睡眠困难', '睡眠问题', '睡眠障碍', '睡眠呼吸暂停'],
    },
    canonical: {
      en: ['bipap machine', 'sleep problems'], tr: ['bipap cihazı', 'uyku sorunları'], es: ['máquina bipap', 'problemas de sueño'], fr: ['machine bipap', 'problèmes de sommeil'], de: ['bipap gerät', 'schlafprobleme'], pt: ['aparelho bipap', 'problemas de sono'], ru: ['аппарат bipap', 'проблемы со сном'], ar: ['جهاز bipap', 'مشاكل النوم'], hi: ['बाईपैप मशीन', 'नींद की समस्या'], zh: ['bipap 呼吸机', '睡眠问题'],
    },
  },
};

export const CONCEPT_IDS = Object.keys(CONCEPTS);
const ROOT_MEMBERS = {};
for (const [id, def] of Object.entries(CONCEPTS)) {
  const root = def.root || id;
  if (!ROOT_MEMBERS[root]) ROOT_MEMBERS[root] = [];
  ROOT_MEMBERS[root].push(id);
}
export function conceptFamilyMembers(rootOrId) {
  const def = CONCEPTS[rootOrId];
  const root = def?.root || rootOrId;
  return ROOT_MEMBERS[root] || [rootOrId];
}
export function conceptRoot(id) {
  return CONCEPTS[id]?.root || id;
}

const NEGATION = {
  before: {
    en: ['not', 'no', 'without', 'never', 'non', 'none'],
    tr: [],
    es: ['no', 'sin', 'nunca', 'tampoco', 'ni'],
    fr: ['pas', 'sans', 'jamais', 'ni', 'non'],
    de: ['kein', 'keine', 'keinen', 'keinem', 'keiner', 'nicht', 'ohne', 'nie'],
    pt: ['não', 'nao', 'sem', 'nunca', 'nem'],
    ru: ['не', 'нет', 'без', 'никогда', 'ни'],
    ar: ['ليس', 'ليست', 'غير', 'بدون', 'لا', 'لم', 'لن'],
    hi: ['नहीं', 'न', 'बिना', 'मत'],
    zh: ['不是', '没有', '并非', '无', '未', '非', '不'],
  },
  after: {
    en: ['no', 'not'], tr: ['değil', 'değildir', 'olmayan', 'olmayanlar', 'yok', 'yoksun'], es: ['no'], fr: ['pas'], de: ['nicht'], pt: ['não', 'nao'], ru: ['не', 'нет'], ar: ['ليس', 'ليست'], hi: ['नहीं', 'न'], zh: ['不是', '没有'],
  },
};

function foldForNegation(token, locale) {
  return locale === 'zh' ? foldText(token) : foldToken(token);
}

function editDistance(a, b, limit = 2) {
  const aa = [...a];
  const bb = [...b];
  if (Math.abs(aa.length - bb.length) > limit) return limit + 1;
  let prev = Array.from({ length: bb.length + 1 }, (_, i) => i);
  for (let i = 1; i <= aa.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= bb.length; j++) {
      const cost = aa[i - 1] === bb[j - 1] ? 0 : 1;
      const val = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      cur.push(val);
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > limit) return limit + 1;
    prev = cur;
  }
  return prev[bb.length];
}

function hammingAtMostOne(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { diff++; if (diff > 1) return false; }
  return true;
}

function fuzzyWords(a, b) {
  if (!a || !b || a === b) return false;
  const la = [...a].length;
  const lb = [...b].length;
  const minLen = Math.min(la, lb);
  if (minLen < 5) return false;
  const maxLen = Math.max(la, lb);
  const limit = maxLen >= 7 ? 2 : 1;
  if (limit / maxLen > 0.34) return false;
  if (editDistance(a, b, limit) > limit) return false;
  // Two-edit matches are only accepted when the words share a substantial
  // prefix; this prevents real medical terms (e.g. distrofia vs disgrafia,
  // disfagia vs disgrafia) from being treated as typos of each other.
  if (limit === 2) {
    let prefix = 0;
    const n = Math.min(la, lb);
    while (prefix < n && a[prefix] === b[prefix]) prefix++;
    const lenDiff = Math.abs(la - lb);
    if (lenDiff === 0 && prefix < Math.min(4, minLen - 1)) return false;
    if (lenDiff > 0 && prefix < 2) return false;
  }
  return true;
}

function wordRelated(textWord, termWord, locale, { fuzzy = false } = {}) {
  if (!textWord || !termWord) return false;
  if (textWord === termWord) return true;
  if (fuzzy && /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Devanagari}]/u.test(textWord) && fuzzyWords(textWord, termWord)) return true;
  return tokensRelated(textWord, termWord, locale);
}

function normalizeCjk(value) {
  return foldText(String(value ?? '')).replace(/[\s\p{P}\p{S}]+/gu, '');
}

function normalizeCjkText(value) {
  return normalizeCjk(stripDomainPhrases(String(value ?? ''), 'zh'));
}

function rawTokens(text, locale) {
  return tokenize(String(text ?? ''), locale).map(foldToken).filter(Boolean);
}

function prepWords(value, locale) {
  if (locale === 'zh') return normalizeCjk(value);
  const words = rawTokens(value, locale);
  return words.length > 0 ? words : [foldToken(String(value ?? ''))];
}

function prepOptionalList(value, locale) {
  if (!value) return [];
  return value.map((v) => prepWords(v, locale)).filter((v) => (locale === 'zh' ? v.length > 0 : v.length > 0));
}

/** Fast occurrence-equivalence key used for document evidence matching. */
function evidenceKey(token, locale) {
  // lightStem memoizes folded tokens internally, so no second token cache is needed.
  return locale === 'zh' ? token : lightStem(foldToken(token), locale);
}

function keyPrefixLength(locale) {
  return locale === 'ar' || locale === 'hi' ? 3 : 4;
}

function buildPrefixIndex(keys, locale) {
  const pLen = keyPrefixLength(locale);
  const map = new Map();
  for (const key of keys) {
    if (key.length < pLen) continue;
    const prefix = key.slice(0, pLen);
    let arr = map.get(prefix);
    if (!arr) { arr = []; map.set(prefix, arr); }
    arr.push(key);
  }
  return map;
}

function prepareFast(prep, locale) {
  if (locale === 'zh') {
    prep.fast = { canonicalAliases: prep.canonical.map(normalizeCjk).filter(Boolean) };
    return prep;
  }
  const keysOf = (seq) => seq.map((w) => evidenceKey(w, locale));
  const modifierKeys = [...new Set(keysOf(prep.modifiers))];
  const headKeys = [...new Set(keysOf(prep.heads))];
  prep.fast = {
    aliases: prep.aliases.map(keysOf),
    canonicalAliases: prep.canonical.map((term) => rawTokens(term, locale).map((t) => evidenceKey(t, locale))).filter((a) => a.length > 0),
    modifierKeys,
    headKeys,
    modifiers: new Set(modifierKeys),
    heads: new Set(headKeys),
    modifierPrefix: buildPrefixIndex(modifierKeys, locale),
    headPrefix: buildPrefixIndex(headKeys, locale),
  };
  return prep;
}

function mergeCanonicalFast(preps, locale) {
  if (locale === 'zh') {
    return { canonicalAliases: [...new Set(preps.flatMap((p) => p.fast.canonicalAliases || []))] };
  }
  const aliases = [...new Set(preps.flatMap((p) => p.fast.canonicalAliases || []).map((seq) => seq.join('\u0001')))]
    .map((joined) => joined ? joined.split('\u0001') : []);
  return {
    aliases: aliases.filter((seq) => seq.length > 0),
    modifierKeys: [], headKeys: [], modifiers: new Set(), heads: new Set(), modifierPrefix: new Map(), headPrefix: new Map(),
  };
}

function mergeFast(preps, locale) {
  const aliases = preps.flatMap((p) => p.fast.aliases);
  const modifierKeys = [...new Set(preps.flatMap((p) => p.fast.modifierKeys))];
  const headKeys = [...new Set(preps.flatMap((p) => p.fast.headKeys))];
  return {
    aliases,
    modifierKeys,
    headKeys,
    modifiers: new Set(modifierKeys),
    heads: new Set(headKeys),
    modifierPrefix: buildPrefixIndex(modifierKeys, locale),
    headPrefix: buildPrefixIndex(headKeys, locale),
  };
}

// Cache normalized concept data per locale (definitions only, never user data).
const preparedCache = new Map();
function preparedLocale(locale) {
  const loc = CONCEPT_LOCALES.includes(locale) ? locale : 'en';
  if (preparedCache.has(loc)) return preparedCache.get(loc);
  const prepared = {};
  const stop = stopwordsForLocale(loc);
  for (const id of CONCEPT_IDS) {
    const def = CONCEPTS[id];
    const locDef = def.locales?.[loc] || {};
    const baseAliases = locDef.aliases || def.aliases?.[loc] || [];
    const modifiers = loc === 'zh'
      ? prepOptionalList(def.modifiers?.[loc], loc)
      : (def.modifiers?.[loc] || []).flatMap((v) => rawTokens(v, loc)).filter((t) => !stop.has(t));
    const heads = loc === 'zh'
      ? prepOptionalList(DIFFICULTY_HEADS[loc].map((v) => v), loc)
      : DIFFICULTY_HEADS[loc].flatMap((v) => rawTokens(v, loc)).filter((t) => !stop.has(t));
    const extraHeads = loc === 'zh'
      ? []
      : (def.extraHeads?.[loc] || []).flatMap((v) => rawTokens(v, loc)).filter((t) => !stop.has(t));
    const aliases = loc === 'zh'
      ? [...new Set(baseAliases.map(normalizeCjk).filter(Boolean))]
      : baseAliases.map((v) => rawTokens(v, loc)).filter((v) => v.length > 0);
    const canonical = (def.canonical?.[loc] || []).filter(Boolean);
    prepared[id] = prepareFast({
      id, root: def.root || id, locale: loc, modifiers, heads: [...heads, ...extraHeads], aliases, canonical,
    }, loc);
  }
  preparedCache.set(loc, prepared);
  return prepared;
}

function cjkAliasMatch(segment, alias, { fuzzy = false } = {}) {
  if (!alias || alias.length > segment.length) return false;
  if (segment.includes(alias)) return true;
  if (!fuzzy || [...alias].length < 3) return false;
  const a = [...alias];
  const s = [...segment];
  for (let i = 0; i + a.length <= s.length; i++) {
    if (hammingAtMostOne(s.slice(i, i + a.length).join(''), alias)) return true;
  }
  return false;
}

function cjkPatternMatch(segment, modifiers, heads, { fuzzy = false, maxGap = 4 } = {}) {
  const crossesBoundary = (gap) => CJK_NEGATION_BOUNDARY.some((c) => gap.includes(c));
  for (const m of modifiers) {
    let from = 0;
    while (from <= segment.length - m.length) {
      const idx = segment.indexOf(m, from);
      if (idx < 0) break;
      const modStart = idx;
      const modEnd = idx + m.length;
      for (const h of heads) {
        const after = segment.indexOf(h, modEnd);
        if (after >= 0 && after - modEnd <= maxGap && !crossesBoundary(segment.slice(modEnd, after))) return true;
        const beforeStart = modStart - h.length;
        if (beforeStart >= 0) {
          const between = segment.slice(beforeStart + h.length, modStart);
          if (between.length <= maxGap) {
            const before = segment.slice(beforeStart, modStart);
            if (!crossesBoundary(between) && (before === h || (fuzzy && h.length >= 2 && hammingAtMostOne(before, h)))) return true;
          }
        }
      }
      from = idx + 1;
    }
  }
  if (!fuzzy) return false;
  // Typo-tolerant query-side fallback: allow one substituted character in the modifier.
  for (const h of heads) {
    let from = 0;
    while (from + h.length <= segment.length) {
      const hi = segment.indexOf(h, from);
      if (hi < 0) break;
      for (const m of modifiers) {
        if ([...m].length < 3) continue;
        const candidateAfter = segment.slice(Math.max(0, hi - [...m].length), hi);
        if (candidateAfter.length === m.length && hammingAtMostOne(candidateAfter, m)) return true;
      }
      from = hi + 1;
    }
  }
  return false;
}

function tokenSequenceMatch(words, seq, locale, { fuzzy = false } = {}) {
  if (!seq || seq.length === 0 || words.length < seq.length) return false;
  for (let start = 0; start + seq.length <= words.length; start++) {
    let ok = true;
    for (let j = 0; j < seq.length; j++) {
      if (!wordRelated(words[start + j], seq[j], locale, { fuzzy })) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

function tokenPatternMatch(words, modifiers, heads, locale, { fuzzy = false, maxGap = 4 } = {}) {
  if (!modifiers.length || !heads.length) return false;
  for (let i = 0; i < words.length; i++) {
    const isMod = modifiers.some((m) => wordRelated(words[i], m, locale, { fuzzy }));
    const isHead = heads.some((h) => wordRelated(words[i], h, locale, { fuzzy }));
    if (isMod && isHead) continue;
    if (isMod) {
      for (let d = 1; d <= maxGap + 1 && i + d < words.length; d++) {
        if (words.slice(i + 1, i + d).some((w) => isBoundaryToken(w, locale))) break;
        if (heads.some((h) => wordRelated(words[i + d], h, locale, { fuzzy }))) return true;
      }
    }
    if (isHead) {
      for (let d = 1; d <= maxGap + 1 && i + d < words.length; d++) {
        if (words.slice(i + 1, i + d).some((w) => isBoundaryToken(w, locale))) break;
        if (modifiers.some((m) => wordRelated(words[i + d], m, locale, { fuzzy }))) return true;
      }
    }
  }
  return false;
}

function segmentText(text, locale) {
  const s = String(text ?? '');
  if (locale === 'zh') {
    return s.split(/[。！？；.!?;؛\n]+/u).map(normalizeCjkText).filter(Boolean);
  }
  return s.split(/[.!?؟;؛।\n]+/u).map((part) => rawTokens(part, locale)).filter((part) => part.length > 0);
}

function conceptMatchesPrepared(prep, wordsOrString, locale, { fuzzy = false } = {}) {
  if (locale === 'zh') {
    const segment = wordsOrString;
    for (const alias of prep.aliases) if (cjkAliasMatch(segment, alias, { fuzzy })) return true;
    if (prep.modifiers.length > 0 && prep.heads.length > 0 && cjkPatternMatch(segment, prep.modifiers, prep.heads, { fuzzy })) return true;
    return false;
  }
  for (const alias of prep.aliases) if (tokenSequenceMatch(wordsOrString, alias, locale, { fuzzy })) return true;
  if (prep.modifiers.length > 0 && prep.heads.length > 0 && tokenPatternMatch(wordsOrString, prep.modifiers, prep.heads, locale, { fuzzy })) return true;
  return false;
}

/** Find all occurrences (word spans) of one concept in a query. */
function findOccurrences(query, locale, prep, { fuzzy = true, words: providedWords = null, cjk: providedCjk = null } = {}) {
  const occurrences = [];
  if (locale === 'zh') {
    const segment = providedCjk ?? normalizeCjkText(query);
    if (!segment) return occurrences;
    for (const alias of prep.aliases) {
      let from = 0;
      while (from <= segment.length - alias.length) {
        const idx = segment.indexOf(alias, from);
        if (idx >= 0) {
          occurrences.push({ start: idx, end: idx + alias.length - 1 });
          from = idx + 1;
        } else if (fuzzy && [...alias].length >= 3) {
          let found = false;
          for (let i = 0; i + alias.length <= segment.length; i++) {
            const slice = segment.slice(i, i + alias.length);
            if (hammingAtMostOne(slice, alias)) { occurrences.push({ start: i, end: i + alias.length - 1 }); found = true; break; }
          }
          if (!found) break;
          from += 1;
        } else break;
      }
    }
    if (prep.modifiers.length > 0 && prep.heads.length > 0) {
      for (const m of prep.modifiers) {
        let from = 0;
        while (from <= segment.length - m.length) {
          const idx = segment.indexOf(m, from);
          if (idx < 0) break;
          for (const h of prep.heads) {
            const after = segment.indexOf(h, idx + m.length);
            if (after >= 0 && after - (idx + m.length) <= 4 && !CJK_NEGATION_BOUNDARY.some((c) => segment.slice(idx + m.length, after).includes(c))) {
              occurrences.push({ start: idx, end: after + h.length - 1 });
            }
            const beforeStart = idx - h.length;
            if (beforeStart >= 0 && segment.slice(beforeStart, idx) === h
              && !CJK_NEGATION_BOUNDARY.some((c) => segment.slice(beforeStart + h.length, idx).includes(c))) {
              occurrences.push({ start: beforeStart, end: idx + m.length - 1 });
            }
          }
          from = idx + 1;
        }
      }
    }
    return dedupeSpans(occurrences);
  }
  const words = providedWords ?? rawTokens(query, locale);
  if (!words.length) return occurrences;
  for (const alias of prep.aliases) {
    for (let start = 0; start + alias.length <= words.length; start++) {
      let ok = true;
      for (let j = 0; j < alias.length; j++) if (!wordRelated(words[start + j], alias[j], locale, { fuzzy })) { ok = false; break; }
      if (ok) occurrences.push({ start, end: start + alias.length - 1 });
    }
  }
  if (prep.modifiers.length > 0 && prep.heads.length > 0) {
    for (let i = 0; i < words.length; i++) {
      for (let j = i + 1; j <= i + 5 && j < words.length; j++) {
        const gapHasBoundary = words.slice(i + 1, j).some((w) => isBoundaryToken(w, locale));
        if (gapHasBoundary) break;
        const iMod = prep.modifiers.some((m) => wordRelated(words[i], m, locale, { fuzzy }));
        const iHead = prep.heads.some((h) => wordRelated(words[i], h, locale, { fuzzy }));
        const jMod = prep.modifiers.some((m) => wordRelated(words[j], m, locale, { fuzzy }));
        const jHead = prep.heads.some((h) => wordRelated(words[j], h, locale, { fuzzy }));
        if ((iMod && jHead) || (iHead && jMod)) occurrences.push({ start: i, end: j });
      }
    }
  }
  return dedupeSpans(occurrences);
}

function dedupeSpans(spans) {
  const out = [];
  for (const s of spans) {
    if (!out.some((x) => x.start === s.start && x.end === s.end)) out.push(s);
  }
  return out;
}

const CONTRAST = {
  en: ['but', 'yet', 'instead', 'rather', 'however'],
  tr: ['ama', 'fakat', 'ancak', 'lakin'],
  es: ['sino', 'pero', 'mas', 'aunque'],
  fr: ['mais', 'cependant', 'toutefois'],
  de: ['sondern', 'aber', 'jedoch'],
  pt: ['mas', 'porém', 'porem', 'entretanto'],
  ru: ['а', 'но', 'однако'],
  ar: ['بل', 'لكن', 'لكنّ'],
  hi: ['बल्कि', 'लेकिन', 'पर', 'किंतु'],
  zh: ['而是', '但是', '不过', '但'],
};
const CJK_NEGATION_BOUNDARY = ['不是', '没有', '并非', '而是', '但是', '不过', '无', '未'];
const CONTRAST_BY_LOCALE = Object.fromEntries(Object.entries(CONTRAST).map(([loc, list]) => [loc, new Set(list.map((c) => foldForNegation(c, loc)))]));
const BEFORE_BY_LOCALE = Object.fromEntries(Object.entries(NEGATION.before).map(([loc, list]) => [loc, new Set(list.map((c) => foldForNegation(c, loc)))]));
const AFTER_BY_LOCALE = Object.fromEntries(Object.entries(NEGATION.after).map(([loc, list]) => [loc, new Set(list.map((c) => foldForNegation(c, loc)))]));

function isNegatedOccurrence(query, locale, occ, providedWords = null, providedCjk = null) {
  if (locale === 'zh') {
    const segment = providedCjk ?? normalizeCjkText(query);
    const before = segment.slice(Math.max(0, occ.start - 8), occ.start);
    const after = segment.slice(occ.end + 1, occ.end + 5);
    let lastContrast = -1;
    for (const c of CONTRAST.zh) {
      const idx = before.lastIndexOf(c);
      if (idx > lastContrast) lastContrast = idx + c.length;
    }
    const negScope = before.slice(Math.max(0, lastContrast));
    const negBefore = NEGATION.before.zh || [];
    return negBefore.some((c) => negScope.includes(c)) || NEGATION.after.zh.some((c) => after.includes(c));
  }
  const words = providedWords ?? rawTokens(query, locale);
  const contrastSet = CONTRAST_BY_LOCALE[locale] || new Set();
  const beforeAll = words.slice(0, occ.start).map((w) => foldForNegation(w, locale));
  let lastContrast = -1;
  for (let i = 0; i < beforeAll.length; i++) if (contrastSet.has(beforeAll[i])) lastContrast = i;
  const negScope = beforeAll.slice(Math.max(lastContrast + 1, beforeAll.length - 6));
  const beforeCues = BEFORE_BY_LOCALE[locale] || new Set();
  const afterCues = AFTER_BY_LOCALE[locale] || new Set();
  const after = words.slice(occ.end + 1, occ.end + 3).map((w) => foldForNegation(w, locale));
  return negScope.some((w) => beforeCues.has(w)) || after.some((w) => afterCues.has(w));
}

function isBoundaryToken(word, locale) {
  const folded = foldForNegation(word, locale);
  return (BEFORE_BY_LOCALE[locale]?.has(folded) || false)
    || (AFTER_BY_LOCALE[locale]?.has(folded) || false)
    || (CONTRAST_BY_LOCALE[locale]?.has(folded) || false);
}

/**
 * Analyze a natural-language query into positive/negated concepts and families.
 * @returns {object} conceptInfo used by SearchEngine and concept matcher
 */
export function analyzeQueryConcepts(query, locale = 'en') {
  const loc = CONCEPT_LOCALES.includes(locale) ? locale : 'en';
  const prepared = preparedLocale(loc);
  const positive = new Set();
  const negated = new Set();
  const occurrences = {};
  // Domain phrases (DMD, Duchenne, muscular dystrophy, etc.) are background:
  // strip them before concept/token matching so they cannot fuzzy-match a
  // different concept (e.g. Spanish distrofia vs disgrafia).
  const conceptQuery = stripDomainPhrases(String(query ?? ''), loc);
  // Tokenize the query once and reuse it across every concept lexicon scan.
  const queryWords = loc === 'zh' ? null : rawTokens(conceptQuery, loc);
  const queryCjk = loc === 'zh' ? normalizeCjkText(conceptQuery) : null;
  for (const id of CONCEPT_IDS) {
    const occ = findOccurrences(conceptQuery, loc, prepared[id], { fuzzy: true, words: queryWords, cjk: queryCjk });
    if (occ.length === 0) continue;
    occurrences[id] = occ;
    const nonNeg = occ.some((o) => !isNegatedOccurrence(conceptQuery, loc, o, queryWords, queryCjk));
    if (nonNeg) positive.add(id);
    else negated.add(id);
  }
  const families = [...new Set([...positive].map((id) => prepared[id].root))].filter((root) => !negated.has(root));
  const targetIds = new Set();
  for (const root of families) for (const id of ROOT_MEMBERS[root] || [root]) targetIds.add(id);
  const conceptWeights = new Map();
  for (const id of targetIds) {
    const root = prepared[id].root;
    if (positive.has(id)) conceptWeights.set(id, 1.0);
    else if (id === root) conceptWeights.set(id, 0.92);
    else conceptWeights.set(id, 0.8);
  }
  // Canonical concept queries for semantic vectors / lexical retrieval.
  const canonicalQueries = [];
  const seen = new Set();
  const addCanonical = (id) => {
    for (const text of prepared[id]?.canonical || []) {
      const key = foldText(text);
      if (!seen.has(key)) { seen.add(key); canonicalQueries.push(text); }
    }
  };
  for (const id of positive) {
    addCanonical(id);
    const root = prepared[id].root;
    if (root !== id) addCanonical(root);
  }
  const canonicalForLex = canonicalQueries.slice(0, 6);
  const vectorQueries = [];
  for (const root of families) {
    const primary = prepared[root]?.canonical?.[0]
      || [...positive].map((id) => prepared[id]).find((p) => p?.root === root)?.canonical?.[0];
    if (primary) vectorQueries.push(primary);
  }
  // Retrieval expansion tokens are canonical terms only (not user query text).
  const conceptLexTokens = [];
  for (const text of canonicalForLex) {
    for (const t of tokenize(text, loc)) {
      const folded = foldToken(t);
      if (folded && !conceptLexTokens.includes(folded)) conceptLexTokens.push(folded);
    }
  }
  return {
    locale: loc,
    positiveConceptIds: [...positive],
    negatedConceptIds: [...negated],
    families,
    targetConceptIds: [...targetIds],
    conceptWeights,
    occurrences,
    canonicalQueries: canonicalForLex,
    vectorQueries: [...new Set(vectorQueries)],
    conceptLexTokens,
    hasConcepts: families.length > 0,
  };
}

const FAST_TEXT_CACHE = new Map();
const FAST_TEXT_CACHE_MAX = 1800;
function computeFastTextKeys(text, locale) {
  const parts = text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu);
  if (!parts || parts.length === 0) return [];
  return parts.map((token) => evidenceKey(foldToken(token), locale));
}

function fastTextKeys(text, locale) {
  const str = String(text ?? '');
  if (!str || str.length > 1600) return computeFastTextKeys(str, locale);
  let cache = FAST_TEXT_CACHE.get(locale);
  if (!cache) { cache = new Map(); FAST_TEXT_CACHE.set(locale, cache); }
  const cached = cache.get(str);
  if (cached) return cached;
  const keys = computeFastTextKeys(str, locale);
  if (cache.size >= FAST_TEXT_CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(str, keys);
  return keys;
}

function keyRelated(a, b, locale) {
  if (!a || !b) return false;
  if (a === b) return true;
  const minLen = Math.min(a.length, b.length);
  const maxLen = Math.max(a.length, b.length);
  if (locale === 'ar' || locale === 'hi') {
    return minLen >= 3 && (a.startsWith(b) || b.startsWith(a));
  }
  if (locale === 'tr') {
    return minLen >= 4 && minLen >= maxLen * 0.5 && (a.startsWith(b) || b.startsWith(a));
  }
  if (minLen >= 5 && minLen >= maxLen * 0.5 && (a.startsWith(b) || b.startsWith(a))) return true;
  if (minLen >= 5 && minLen >= maxLen * 0.5) {
    let common = 0;
    while (common < minLen && a[common] === b[common]) common++;
    if (common >= 4 && common >= Math.max(4, minLen - 2)) return true;
  }
  return false;
}

function keyMatchesSet(key, set, prefixIndex, locale) {
  if (set.has(key)) return true;
  const pLen = keyPrefixLength(locale);
  if (key.length < pLen) return false;
  const candidates = prefixIndex.get(key.slice(0, pLen));
  if (!candidates) return false;
  for (const termKey of candidates) if (keyRelated(key, termKey, locale)) return true;
  return false;
}

function fastSequenceMatch(keys, seq, locale) {
  if (seq.length === 0 || keys.length < seq.length) return false;
  for (let start = 0; start + seq.length <= keys.length; start++) {
    let ok = true;
    for (let j = 0; j < seq.length; j++) if (!keyRelated(keys[start + j], seq[j], locale)) { ok = false; break; }
    if (ok) return true;
  }
  return false;
}

function fastPatternMatch(keys, fast, locale) {
  if (fast.modifierKeys.length === 0 || fast.headKeys.length === 0) return false;
  const isMod = (k) => keyMatchesSet(k, fast.modifiers, fast.modifierPrefix, locale);
  const isHead = (k) => keyMatchesSet(k, fast.heads, fast.headPrefix, locale);
  const kinds = keys.map((k) => ({ mod: isMod(k), head: isHead(k) }));
  for (let i = 0; i < keys.length; i++) {
    const cur = kinds[i];
    if (cur.mod) {
      for (let d = 1; d <= 5 && i + d < keys.length; d++) if (kinds[i + d].head) return true;
    }
    if (cur.head && !cur.mod) {
      for (let d = 1; d <= 5 && i + d < keys.length; d++) if (kinds[i + d].mod) return true;
    }
  }
  return false;
}

function fastConceptMatch(fast, keys, locale) {
  for (const alias of fast.aliases) if (fastSequenceMatch(keys, alias, locale)) return true;
  return fastPatternMatch(keys, fast, locale);
}

const CONCEPT_MATCHER_CACHE = new Map();
const CONCEPT_MATCHER_CACHE_MAX = 256;

/**
 * Build a text matcher for the families required by a query.
 * scoreText returns per-root family evidence scores (0..1), not names/scores
 * for public API responses.
 */
export function createConceptMatcher(conceptInfo, locale = 'en') {
  const loc = CONCEPT_LOCALES.includes(locale) ? locale : 'en';
  if (!conceptInfo?.hasConcepts) {
    return { families: [], scoreText: () => ({ families: {}, anyHit: false }), isEmpty: true };
  }
  // Cache only the derived canonical concept set (never the raw query text).
  const cacheKey = `${loc}|${conceptInfo.families.join(',')}|${conceptInfo.targetConceptIds
    .map((id) => `${id}:${conceptInfo.conceptWeights.get(id) ?? 0.8}`).join(',')}`;
  const cached = CONCEPT_MATCHER_CACHE.get(cacheKey);
  if (cached) return cached;
  const matcher = buildConceptMatcher(conceptInfo, loc);
  if (CONCEPT_MATCHER_CACHE.size >= CONCEPT_MATCHER_CACHE_MAX) {
    CONCEPT_MATCHER_CACHE.delete(CONCEPT_MATCHER_CACHE.keys().next().value);
  }
  CONCEPT_MATCHER_CACHE.set(cacheKey, matcher);
  return matcher;
}

function buildConceptMatcher(conceptInfo, loc) {
  const prepared = preparedLocale(loc);
  const targets = conceptInfo.targetConceptIds
    .map((id) => ({ id, root: prepared[id]?.root || conceptRoot(id), weight: conceptInfo.conceptWeights.get(id) ?? 0.8, prep: prepared[id] }))
    .filter((t) => t.prep);
  // Merge family concepts by specificity tier so document scoring checks at
  // most three combined matchers per family instead of every child concept.
  const tierRoots = [];
  const tiersByRoot = new Map();
  if (loc !== 'zh') {
    for (const target of targets) {
      let weightMap = tiersByRoot.get(target.root);
      if (!weightMap) { weightMap = new Map(); tiersByRoot.set(target.root, weightMap); tierRoots.push(target.root); }
      const list = weightMap.get(target.weight) || [];
      list.push(target.prep);
      weightMap.set(target.weight, list);
    }
  }
  const familyTiers = tierRoots.map((root) => ({
    root,
    tiers: [...tiersByRoot.get(root).entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([weight, preps]) => ({ weight, fast: mergeFast(preps, loc) })),
  }));
  const canonicalPrepByRoot = new Map();
  const zhCanonicalByRoot = new Map();
  const canonicalRawByRoot = new Map();
  for (const root of conceptInfo.families) {
    const positivePreps = targets.filter((t) => t.root === root && t.weight === 1).map((t) => t.prep);
    const preps = [...new Map([prepared[root], ...positivePreps].filter(Boolean).map((p) => [p.id, p])).values()];
    canonicalRawByRoot.set(root, [...new Set(preps.flatMap((p) => p.canonical || []))]);
    if (loc === 'zh') {
      zhCanonicalByRoot.set(root, [...new Set(preps.flatMap((p) => p.fast?.canonicalAliases || []))]);
    } else {
      canonicalPrepByRoot.set(root, mergeCanonicalFast(preps, loc));
    }
  }
  const stopForStandalone = stopwordsForLocale(loc);
  const canonicalStandaloneFor = (root, text) => {
    const folded = foldText(String(text ?? ''));
    for (const term of canonicalRawByRoot.get(root) || []) {
      const needle = foldText(term);
      if (!needle) continue;
      let idx = folded.indexOf(needle);
      while (idx >= 0) {
        const before = idx > 0 ? folded[idx - 1] : '';
        const after = folded[idx + needle.length] ?? '';
        if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) {
          let nextIdx = idx + needle.length;
          while (nextIdx < folded.length && /\s/.test(folded[nextIdx])) nextIdx++;
          const next = folded.slice(nextIdx);
          const ch = next[0] || '';
          const nextWord = next.match(/^[\p{L}\p{N}]+/u)?.[0] || '';
          if (!ch || /[\p{P}\p{S}]/u.test(ch) || !nextWord || stopForStandalone.has(nextWord)) return true;
        }
        idx = folded.indexOf(needle, idx + 1);
      }
    }
    return false;
  };
  return {
    families: conceptInfo.families,
    isEmpty: false,
    scoreText(text, { title = false } = {}) {
      if (loc === 'zh') {
        const segments = segmentText(text, loc);
        if (segments.length === 0) return { families: {}, anyHit: false };
        const hits = {};
        for (const target of targets) {
          let matched = false;
          for (const segment of segments) {
            if (conceptMatchesPrepared(target.prep, segment, loc, { fuzzy: false })) { matched = true; break; }
          }
          if (!matched) continue;
          const canon = (zhCanonicalByRoot.get(target.root) || []).some((a) => segments.some((seg) => seg.includes(a)));
          if (!hits[target.root]) hits[target.root] = { score: 0, concepts: [], canonical: false, canonicalStandalone: false };
          if (target.weight > hits[target.root].score) hits[target.root].score = target.weight;
          if (canon) {
            hits[target.root].canonical = true;
            hits[target.root].canonicalStandalone = true;
          }
          hits[target.root].concepts.push(target.id);
        }
        return { families: hits, anyHit: Object.keys(hits).length > 0 };
      }
      const raw = fastTextKeys(text, loc);
      if (raw.length === 0) return { families: {}, anyHit: false };
      const keys = raw;
      const hits = {};
      for (const { root, tiers } of familyTiers) {
        for (const tier of tiers) {
          if (fastConceptMatch(tier.fast, keys, loc)) {
            const canonicalFast = canonicalPrepByRoot.get(root);
            const canonical = canonicalFast ? fastConceptMatch(canonicalFast, keys, loc) : false;
            hits[root] = {
              score: tier.weight,
              concepts: [],
              canonical,
              canonicalStandalone: title && canonical ? canonicalStandaloneFor(root, text) : false,
            };
            break;
          }
        }
      }
      return { families: hits, anyHit: Object.keys(hits).length > 0 };
    },
  };
}

export function combineFamilyEvidence(titleEv, descEv, chunkEv, root, { singleFamily = false } = {}) {
  const t = titleEv?.families?.[root];
  const d = descEv?.families?.[root];
  const c = chunkEv?.families?.[root];
  if (!t && !d && !c) return { hit: false, score: 0, titleHit: false, descHit: false, chunkHit: false, canonicalTitleHit: false, canonicalTitleStandalone: false, canonicalHit: false, concepts: [] };
  const tScore = t?.score || 0;
  const dScore = d?.score || 0;
  const cScore = c?.score || 0;
  const concepts = [...new Set([...(t?.concepts || []), ...(d?.concepts || []), ...(c?.concepts || [])])];
  const canonicalTitleHit = Boolean(t?.canonical);
  // For a single-concept query, body-text evidence is enough to pass
  // conceptMinEvidence (e.g. "difficulty walking" in DMD signs pages). For
  // multi-concept queries, body-only mentions of a secondary concept are too
  // noisy; require title/description evidence for each requested family.
  const score = singleFamily
    ? 0.50 * tScore + 0.15 * dScore + 0.35 * cScore
    : 0.55 * tScore + 0.20 * dScore + 0.25 * cScore;
  return {
    hit: true,
    score: Math.min(1, score),
    titleHit: tScore > 0,
    descHit: dScore > 0,
    chunkHit: cScore > 0,
    canonicalTitleHit,
    canonicalTitleStandalone: Boolean(t?.canonicalStandalone),
    canonicalHit: canonicalTitleHit || Boolean(d?.canonical) || Boolean(c?.canonical),
    concepts,
  };
}
