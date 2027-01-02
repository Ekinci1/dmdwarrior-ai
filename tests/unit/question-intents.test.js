import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyQuestionPattern,
  isDefinitionQuery,
  QUESTION_INTENTS,
} from '../../src/search/intents.js';

const PATTERNS = {
  en: ['What is {x}?', 'What does {x} do?', 'What is {x} used for?', 'What is the purpose of {x}?', 'What does {x} mean?', 'How does {x} work?', 'What is the active ingredient of {x}?', 'Can you tell me about {x}?'],
  tr: ['{x} nedir?', '{x} ne işe yarar?', '{x} ne için kullanılır?', '{x} kullanım amacı nedir?', '{x} ne anlama gelir?', '{x} nasıl çalışır?', '{x} etkin maddesi nedir?', '{x} hakkında bilgi verir misin?'],
  zh: ['{x}是什么？', '{x}有什么作用？', '{x}用于什么？', '{x}的用途是什么？', '{x}是什么意思？', '{x}如何发挥作用？', '{x}的有效成分是什么？', '请介绍一下{x}。'],
  hi: ['{x} क्या है?', '{x} क्या करता है?', '{x} किस लिए उपयोग किया जाता है?', '{x} का उपयोग का उद्देश्य क्या है?', '{x} का क्या अर्थ है?', '{x} कैसे काम करता है?', '{x} का सक्रिय घटक क्या है?', 'क्या आप {x} के बारे में जानकारी दे सकते हैं?'],
  es: ['¿Qué es {x}?', '¿Qué hace {x}?', '¿Para qué se usa {x}?', '¿Cuál es el propósito de {x}?', '¿Qué significa {x}?', '¿Cómo funciona {x}?', '¿Cuál es el principio activo de {x}?', '¿Puedes darme información sobre {x}?'],
  fr: ["Qu'est-ce que {x} ?", 'Que fait {x} ?', 'À quoi sert {x} ?', "Quel est l'objectif d'utilisation de {x} ?", 'Que signifie {x} ?', 'Comment fonctionne {x} ?', 'Quel est le principe actif de {x} ?', 'Pouvez-vous me donner des informations sur {x} ?'],
  de: ['Was ist {x}?', 'Was bewirkt {x}?', 'Wofür wird {x} verwendet?', 'Was ist der Verwendungszweck von {x}?', 'Was bedeutet {x}?', 'Wie funktioniert {x}?', 'Was ist der Wirkstoff von {x}?', 'Können Sie mir Informationen über {x} geben?'],
  pt: ['O que é {x}?', 'O que {x} faz?', 'Para que é usado {x}?', 'Qual é a finalidade de {x}?', 'O que significa {x}?', 'Como funciona {x}?', 'Qual é o princípio ativo de {x}?', 'Pode dar-me informações sobre {x}?'],
  ru: ['Что такое {x}?', 'Что делает {x}?', 'Для чего используется {x}?', 'Какова цель применения {x}?', 'Что означает {x}?', 'Как работает {x}?', 'Какое действующее вещество у {x}?', 'Можете рассказать о {x}?'],
  ar: ['ما هو {x}؟', 'ماذا يفعل {x}؟', 'ما استخدامات {x}؟', 'ما الغرض من استخدام {x}؟', 'ماذا يعني {x}؟', 'كيف يعمل {x}؟', 'ما المادة الفعالة في {x}؟', 'هل يمكنك إخباري عن {x}؟'],
};
const EXPECTED = ['definition', 'function', 'usage', 'purpose', 'meaning', 'mechanism', 'active_ingredient', 'overview'];

test('baseline question-pattern classifier recognizes all 8 common intents in all 10 locales', () => {
  assert.ok(QUESTION_INTENTS.includes('active_ingredient'));
  for (const [locale, list] of Object.entries(PATTERNS)) {
    for (let i = 0; i < list.length; i++) {
      const query = list[i].replaceAll('{x}', 'AGAMREE');
      assert.equal(classifyQuestionPattern(query, locale).id, EXPECTED[i], `${locale}: ${query}`);
      const shouldBeDefinition = EXPECTED[i] === 'definition' || EXPECTED[i] === 'meaning';
      assert.equal(isDefinitionQuery(query, locale), shouldBeDefinition, `${locale}: ${query}`);
    }
  }
});

test('definition baseline no longer swallows active-ingredient, usage, purpose, function or mechanism questions', () => {
  for (const query of [
    'What is the active ingredient of AGAMREE?',
    'What is AGAMREE used for?',
    'What is the purpose of AGAMREE?',
    'What does AGAMREE do?',
    'How does AGAMREE work?',
    'Can you tell me about AGAMREE?',
    'AGAMREE ne işe yarar?',
    'AGAMREE etkin maddesi nedir?',
    'DUVYZAT的有效成分是什么？',
  ]) {
    assert.equal(isDefinitionQuery(query), false, query);
  }
  assert.equal(isDefinitionQuery('What is AGAMREE?'), true);
  assert.equal(isDefinitionQuery('What does DUVYZAT mean?'), true);
  assert.equal(isDefinitionQuery('AGAMREE nedir?'), true);
});
