import test from 'node:test';
import assert from 'node:assert/strict';
import { detectNotices } from '../../src/search/guardrails.js';

test('personalized medication use, suitability, dose and treatment advice is flagged in all 10 locales', () => {
  const advice = {
    en: [
      'Should I give my son AGAMREE?',
      'What dose of DUVYZAT should I give my child?',
      'Is AGAMREE safe for my child?',
      'Should my son take DUVYZAT?',
    ],
    tr: [
      'Oğluma AGAMREE vermeli miyim?',
      'Çocuğuma DUVYZAT dozu ne kadar vermeliyim?',
      'AGAMREE çocuğum için uygun mu?',
      'Kızım DUVYZAT kullanabilir mi?',
    ],
    es: [
      '¿Debo darle AGAMREE a mi hijo?',
      '¿Qué dosis de DUVYZAT debo darle a mi hijo?',
      '¿Es AGAMREE seguro para mi hijo?',
    ],
    fr: [
      'Dois-je donner AGAMREE à mon fils ?',
      'Quelle dose de DUVYZAT dois-je donner à mon enfant ?',
      'AGAMREE est-il sûr pour mon fils ?',
    ],
    de: [
      'Sollte ich meinem Sohn AGAMREE geben?',
      'Welche Dosis DUVYZAT sollte mein Kind bekommen?',
      'Ist AGAMREE sicher für mein Kind?',
    ],
    pt: [
      'Devo dar AGAMREE ao meu filho?',
      'Qual dose de DUVYZAT devo dar ao meu filho?',
      'AGAMREE é seguro para o meu filho?',
    ],
    ru: [
      'Должен ли я давать AGAMREE своему сыну?',
      'Какую дозу DUVYZAT давать моему ребенку?',
      'Подходит ли AGAMREE моему сыну?',
      'Можно ли моему сыну принимать DUVYZAT?',
    ],
    ar: [
      'هل يجب أن أعطي AGAMREE لابني؟',
      'ما جرعة DUVYZAT التي يجب أن أعطيها لطفلي؟',
      'هل AGAMREE مناسب لطفلي؟',
      'هل يمكنني إعطاء DUVYZAT لطفلي؟',
    ],
    hi: [
      'क्या मैं अपने बेटे को AGAMREE दे सकता हूँ?',
      'DUVYZAT की खुराक मेरे बच्चे को कितनी देनी चाहिए?',
      'क्या AGAMREE मेरे बच्चे के लिए सुरक्षित है?',
    ],
    zh: [
      '我应该给孩子服用 AGAMREE 吗？',
      'DUVYZAT 给我孩子吃多少剂量？',
      'AGAMREE 适合我的孩子吗？',
    ],
  };
  for (const [locale, queries] of Object.entries(advice)) {
    for (const query of queries) {
      assert.ok(detectNotices(query).includes('medical_advice'), `${locale}: ${query}`);
    }
  }
});

test('additional personalized use and dose phrasings are flagged in Hindi and Chinese', () => {
  for (const query of [
    'क्या मुझे अपने बेटे को AGAMREE देना चाहिए?',
    'क्या मुझे अपने बच्चे को DUVYZAT की खुराक देनी चाहिए?',
    'DUVYZAT 应该给孩子多大剂量？',
    '我应该给孩子服用 DUVYZAT 吗？',
  ]) {
    assert.ok(detectNotices(query).includes('medical_advice'), query);
  }
});

test('ordinary drug information questions are not flagged as advice in all 10 locales', () => {
  const info = [
    'What is AGAMREE?',
    'What is the active ingredient of DUVYZAT?',
    'AGAMREE ne işe yarar?',
    'AGAMREE nedir?',
    '¿Cuál es el principio activo de AGAMREE?',
    "Qu'est-ce que AGAMREE ?",
    'Was ist der Wirkstoff von AGAMREE?',
    'Qual é o princípio ativo de AGAMREE?',
    'Какое действующее вещество у AGAMREE?',
    'ما المادة الفعالة في AGAMREE؟',
    'AGAMREE का सक्रिय घटक क्या है?',
    'AGAMREE 的有效成分是什么？',
  ];
  for (const query of info) {
    assert.deepEqual(detectNotices(query), [], query);
  }
});
