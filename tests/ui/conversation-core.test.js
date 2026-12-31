import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_LOCALES } from '../../web/ui/ui-core.js';
import {
  SNIPPET_MAX_CODE_POINTS,
  buildAssistantReply,
  buildLastTopic,
  extractTopicTerms,
  hasAllowedSourceTypes,
  isPersonalHealthQuery,
  parseFollowUpQuery,
  resolveFollowUp,
  truncateSourceSnippet,
} from '../../web/ui/conversation-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const messagesByLocale = {};
for (const locale of SUPPORTED_LOCALES) {
  messagesByLocale[locale] = JSON.parse(await readFile(path.join(ROOT, 'web', 'ui', 'locales', `${locale}.json`), 'utf8'));
}
const en = messagesByLocale.en;

const SAFE_URL = 'https://dmdwarrior.com/duchenne-dictionary/exon-skipping';
function sampleResult(overrides = {}) {
  return {
    id: 'dictionary:en:exon-skipping',
    type: 'dictionary',
    locale: 'en',
    title: 'What does Exon Skipping mean?',
    description: 'Exon skipping is a treatment approach studied in Duchenne muscular dystrophy.',
    url: SAFE_URL,
    isLanguageFallback: false,
    termName: 'Exon Skipping',
    ...overrides,
  };
}

test('truncateSourceSnippet keeps exact source wording and truncates at safe boundaries', () => {
  const short = 'Short published description.';
  assert.equal(truncateSourceSnippet(short, 80), short);
  assert.equal(truncateSourceSnippet('  spaced   text  '), 'spaced text');
  assert.equal(truncateSourceSnippet(''), '');
  assert.equal(truncateSourceSnippet(null), '');

  const long = 'Exon 44 deletion changes the reading frame. ' + 'The published page explains exon 44 and exon 45 in detail. '.repeat(8);
  const cut = truncateSourceSnippet(long, 120);
  assert.ok(Array.from(cut).length <= 120);
  assert.ok(cut.endsWith('…'));
  const prefix = cut.slice(0, -1);
  assert.ok(long.startsWith(prefix), 'snippet is a verbatim prefix of the source description');

  const emojiText = '🧬'.repeat(30);
  const emojiCut = truncateSourceSnippet(emojiText, 12);
  assert.ok(Array.from(emojiCut).length <= 12, 'code points, not UTF-16 units');
  assert.ok(emojiCut.endsWith('…'));
});

test('buildAssistantReply quotes only the top safe excerpt, labels the best source and keeps at most 5 cards', () => {
  const publishedExcerpt = 'Exon skipping is a published approach. It is described in Duchenne research. ' + 'Additional context. '.repeat(30);
  const results = [
    sampleResult({
      excerpt: publishedExcerpt,
      description: 'A generic description that must not become the answer.',
      nctIds: ['NCT04906460'],
      updatedAt: '2026-12-17',
    }),
    sampleResult({ id: 'article:en:second', type: 'article', title: 'Second article', description: 'Second description only.', excerpt: 'Second excerpt must not be merged.', url: 'https://dmdwarrior.com/second' }),
    sampleResult({ id: 'article:en:third', type: 'article', title: 'Third', url: 'https://dmdwarrior.com/third' }),
    sampleResult({ id: 'tool:en:fourth', type: 'tool', title: 'Fourth', url: 'https://dmdwarrior.com/fourth' }),
    sampleResult({ id: 'clinical_trial:en:fifth', type: 'clinical_trial', title: 'Fifth', url: 'https://dmdwarrior.com/fifth' }),
    sampleResult({ id: 'article:en:sixth', type: 'article', title: 'Sixth', url: 'https://dmdwarrior.com/sixth' }),
    sampleResult({ id: 'article:evil', type: 'article', title: 'Evil', url: 'https://evil.example/x' }),
  ];
  const reply = buildAssistantReply({ status: 'ok', locale: 'en', mode: 'hybrid', results }, 'en', en);
  assert.equal(reply.kind, 'ok');
  assert.equal(reply.intro, en.answerLead);
  assert.equal(reply.bestSourceLabel, en.bestMatchingSource);
  assert.equal(reply.models.length, 5, 'maximum 5 source cards');
  assert.equal(reply.snippetSourceId, 'dictionary:en:exon-skipping');
  assert.ok(Array.from(reply.snippet).length <= SNIPPET_MAX_CODE_POINTS);
  assert.ok(publishedExcerpt.startsWith(reply.snippet.replace(/…$/u, '')), 'snippet is verbatim from the primary excerpt');
  assert.equal(reply.snippet.includes('Second excerpt'), false, 'does not merge unrelated source passages');
  assert.equal(reply.models[0].typeLabel, 'Duchenne Dictionary');
  assert.deepEqual(reply.models[0].nctIds, ['NCT04906460']);
  assert.equal(reply.models.some((m) => m.url.includes('evil.example')), false);
  assert.equal(hasAllowedSourceTypes(reply.models), true);
});

test('buildAssistantReply handles no results, medical advice, model fallback and all 10 locales', () => {
  for (const locale of SUPPORTED_LOCALES) {
    const messages = messagesByLocale[locale];
    const empty = buildAssistantReply({ status: 'no_results', results: [] }, locale, messages);
    assert.equal(empty.kind, 'no_results', locale);
    assert.equal(empty.intro, messages.assistantNoResults, locale);
    assert.equal(empty.models.length, 0, locale);

    const one = buildAssistantReply({ status: 'ok', results: [sampleResult()] }, locale, messages);
    assert.equal(one.kind, 'ok', locale);
    assert.equal(one.intro, messages.answerNoPassage, locale);
    assert.equal(one.bestSourceLabel, messages.bestMatchingSource, locale);
    assert.equal(one.snippet, '', locale);
    assert.equal(one.models[0].typeLabel, messages.typeLabels.dictionary, locale);

    const withPassage = buildAssistantReply({
      status: 'ok',
      results: [sampleResult({ excerpt: 'Exon skipping is a verified published passage in DMD.' })],
    }, locale, messages);
    assert.equal(withPassage.intro, messages.answerLead, locale);
    assert.equal(withPassage.bestSourceLabel, messages.bestMatchingSource, locale);
    assert.equal(withPassage.snippet, 'Exon skipping is a verified published passage in DMD.', locale);
    assert.equal(withPassage.snippetFromExcerpt, true, locale);
  }
  const advice = buildAssistantReply({
    status: 'ok',
    notices: ['medical_advice'],
    modelFallback: true,
    results: [sampleResult()],
  }, 'en', en);
  assert.equal(advice.medicalAdvice, true);
  assert.equal(advice.modelFallback, true);
  assert.deepEqual(advice.notices, ['medical_advice']);
  const unsafeOnly = buildAssistantReply({
    status: 'ok',
    results: [sampleResult({ url: 'https://evil.example/x' })],
  }, 'en', en);
  assert.equal(unsafeOnly.kind, 'no_results');
});

test('parseFollowUpQuery recognizes localized follow-ups across all 10 languages', () => {
  const cases = [
    ['en', 'What about exon 44?', 'exon 44'],
    ['tr', 'Peki ya ekzon 44?', 'ekzon 44'],
    ['zh', '那外显子44呢？', '外显子44'],
    ['hi', 'और एक्सॉन 44?', 'एक्सॉन 44'],
    ['es', '¿Y qué pasa con el exón 44?', 'el exón 44'],
    ['fr', "Et qu'en est-il de l'exon 44 ?", "l'exon 44"],
    ['de', 'Und was ist mit Exon 44?', 'Exon 44'],
    ['pt', 'E quanto ao éxon 44?', 'éxon 44'],
    ['ru', 'А что насчёт экзона 44?', 'экзона 44'],
    ['ar', 'وماذا عن إكسون 44؟', 'إكسون 44'],
  ];
  for (const [locale, query, expected] of cases) {
    const parsed = parseFollowUpQuery(query, locale);
    assert.equal(parsed.isFollowUp, true, `${locale} detected`);
    assert.equal(parsed.content, expected, `${locale} content`);
  }
  assert.equal(parseFollowUpQuery('What is exon skipping?', 'en').isFollowUp, false, 'new topic is not a follow-up');
  assert.equal(parseFollowUpQuery('外显子跳跃是什么？', 'zh').isFollowUp, false, 'Chinese new topic is not a follow-up');
  assert.equal(parseFollowUpQuery('什么是外显子44呢？', 'zh').isFollowUp, false, 'question word blocks suffix 呢 heuristic');
});

test('resolveFollowUp combines prior topic with exact exon/drug text and keeps new topics clean', () => {
  const topic = { query: 'What is exon skipping?', topicTerms: 'Exon Skipping', locale: 'en', resultIds: [], type: 'dictionary' };
  const exon = resolveFollowUp(topic, 'What about exon 44?', 'en');
  assert.equal(exon.action, 'search');
  assert.equal(exon.usedContext, true);
  assert.ok(exon.query.includes('Exon Skipping'));
  assert.ok(exon.query.includes('exon 44'), 'exact exon token preserved');

  const drug = resolveFollowUp(topic, 'and ELEVIDYS?', 'en');
  assert.equal(drug.action, 'search');
  assert.equal(drug.usedContext, true);
  assert.ok(drug.query.includes('ELEVIDYS'), 'exact drug token preserved');

  const newTopic = resolveFollowUp(topic, 'What is Duchenne muscular dystrophy?', 'en');
  assert.deepEqual(newTopic, {
    action: 'search',
    query: 'What is Duchenne muscular dystrophy?',
    usedContext: false,
    contentType: 'direct',
  });

  const nct = resolveFollowUp(topic, 'What about NCT04906460?', 'en');
  assert.equal(nct.action, 'search');
  assert.equal(nct.query, 'NCT04906460', 'exact NCT is sent unchanged and without topic noise');
  assert.equal(nct.usedContext, false);

  const history = [{ query: 'old' }, { lastTopic: topic }];
  assert.equal(resolveFollowUp(history, 'What about exon 45?', 'en').usedContext, true);
});

test('resolveFollowUp does not carry personal or health information into next queries', () => {
  assert.equal(isPersonalHealthQuery('my son is constipated'), true);
  assert.equal(isPersonalHealthQuery('oğlum kabız oldu'), true);
  assert.equal(isPersonalHealthQuery('ابني يعاني من الإمساك'), true);
  assert.equal(isPersonalHealthQuery('What is exon skipping?'), false);

  const enTopic = buildLastTopic({
    originalQuery: 'my son is constipated',
    effectiveQuery: 'my son is constipated',
    response: { results: [] },
    locale: 'en',
    messages: en,
  });
  assert.equal(enTopic.personal, true);
  assert.equal(enTopic.topicTerms, null);
  const follow = resolveFollowUp(enTopic, 'What about treatment options?', 'en');
  assert.equal(follow.action, 'search');
  assert.equal(follow.usedContext, false);
  assert.doesNotMatch(follow.query, /\b(my|son|constipated)\b/i);

  const trTopic = buildLastTopic({
    originalQuery: 'oğlum kabız oldu',
    effectiveQuery: 'oğlum kabız oldu',
    response: { results: [] },
    locale: 'tr',
    messages: messagesByLocale.tr,
  });
  assert.equal(trTopic.topicTerms, null);
  const trFollow = resolveFollowUp(trTopic, 'Peki ya tedavi?', 'tr');
  assert.equal(trFollow.action, 'search');
  assert.doesNotMatch(trFollow.query, /oğlum|kabız/iu);
  assert.equal(trFollow.query, 'tedavi');
});

test('personal health/genetic details from the previous turn are never carried into follow-ups in all 10 languages', () => {
  const cases = [
    ['en', 'my son has exon 44 deletion', 'What about exon 45?', 'exon 45'],
    ['tr', 'oğlumda ekzon 44 delesyonu var', 'Peki ya ekzon 45?', 'ekzon 45'],
    ['zh', '我的儿子有外显子44缺失', '那外显子45呢？', '外显子45'],
    ['hi', 'मेरे बेटे में एक्सॉन 44 डिलीशन है', 'और एक्सॉन 45?', 'एक्सॉन 45'],
    ['es', 'tengo una deleción del exón 44', '¿Y qué pasa con el exón 45?', 'el exón 45'],
    ['fr', "j'ai une délétion de l'exon 44", "Et qu'en est-il de l'exon 45 ?", "l'exon 45"],
    ['de', 'ich habe eine Exon-44-Deletion', 'Und was ist mit Exon 45?', 'Exon 45'],
    ['pt', 'tenho uma deleção do éxon 44', 'E quanto ao éxon 45?', 'éxon 45'],
    ['ru', 'у меня делеция экзона 44', 'А что насчёт экзона 45?', 'экзона 45'],
    ['ar', 'لدي حذف في الإكسون 44', 'وماذا عن إكسون 45؟', 'إكسون 45'],
  ];
  for (const [locale, personalQuery, followUp, expectedContent] of cases) {
    assert.equal(isPersonalHealthQuery(personalQuery), true, `${locale} personal query detected: ${personalQuery}`);
    const topic = buildLastTopic({
      originalQuery: personalQuery,
      effectiveQuery: personalQuery,
      response: { results: [] },
      locale,
      messages: messagesByLocale[locale],
    });
    assert.equal(topic.personal, true, `${locale} topic marked personal`);
    assert.equal(topic.topicTerms, null, `${locale} topic terms must not be retained`);
    const resolved = resolveFollowUp(topic, followUp, locale);
    assert.equal(resolved.action, 'search', `${locale} follow-up search`);
    assert.equal(resolved.usedContext, false, `${locale} must not use previous context`);
    assert.equal(resolved.query, expectedContent, `${locale} query is the current follow-up only`);
    assert.equal(resolved.query.includes('44'), false, `${locale} previous genetic detail not carried`);
    assert.notEqual(resolved.query.toLowerCase(), personalQuery.toLowerCase(), `${locale} previous personal query not carried`);
  }
});

test('general published-content questions about exons/mutations are not misclassified as personal data', () => {
  const generalQueries = [
    ['en', 'What is exon 44 deletion?'],
    ['tr', 'Ekzon 44 delesyonu nedir?'],
    ['zh', '什么是外显子44缺失？'],
    ['hi', 'एक्सॉन 44 डिलीशन क्या है?'],
    ['es', '¿Qué es una deleción del exón 44?'],
    ['fr', "Qu'est-ce qu'une délétion de l'exon 44 ?"],
    ['de', 'Was ist eine Exon-44-Deletion?'],
    ['pt', 'O que é uma deleção do éxon 44?'],
    ['ru', 'Что такое делеция экзона 44?'],
    ['ar', 'ما هو حذف الإكسون 44؟'],
  ];
  for (const [locale, query] of generalQueries) {
    assert.equal(isPersonalHealthQuery(query), false, `${locale} general query stays usable as topic context: ${query}`);
    const topic = buildLastTopic({
      originalQuery: query,
      effectiveQuery: query,
      response: { results: [] },
      locale,
      messages: messagesByLocale[locale],
    });
    assert.equal(topic.personal, false, `${locale} general topic not personal`);
    assert.ok(topic.topicTerms && topic.topicTerms.length > 0, `${locale} general topic can seed context`);
  }
});

test('resolveFollowUp asks for clarification when context is ambiguous or missing', () => {
  const topic = { query: 'What is exon skipping?', topicTerms: 'Exon Skipping', locale: 'en', resultIds: [], type: 'dictionary' };
  assert.equal(resolveFollowUp(topic, 'What about it?', 'en').action, 'clarify');
  assert.equal(resolveFollowUp(topic, 'What about that one?', 'en').action, 'clarify');
  assert.equal(resolveFollowUp(topic, 'Peki ya?', 'tr').action, 'clarify');
  assert.equal(resolveFollowUp(topic, '那呢？', 'zh').action, 'clarify');
  assert.equal(resolveFollowUp(null, 'What about exon 44?', 'en').action, 'clarify');
  assert.equal(resolveFollowUp(null, 'What about NCT04906460?', 'en').action, 'search');
  assert.equal(resolveFollowUp(null, 'What about NCT04906460?', 'en').query, 'NCT04906460');
});

test('follow-up query context stays within the 250 code point API limit and preserves the content suffix', () => {
  const topic = {
    query: 'long topic',
    topicTerms: 'Duchenne muscular dystrophy exon skipping research overview '.repeat(8).trim(),
    locale: 'en',
    resultIds: [],
    type: 'article',
  };
  const res = resolveFollowUp(topic, 'What about exon 44?', 'en');
  assert.equal(res.action, 'search');
  assert.ok(Array.from(res.query).length <= 250);
  assert.ok(res.query.endsWith('exon 44'), 'exact current content remains at the end');
  assert.ok(res.usedContext);
});

test('buildLastTopic and topic extraction keep general topics separate from personal data', () => {
  const response = { results: [sampleResult()] };
  const topic = buildLastTopic({
    originalQuery: 'What is exon skipping?',
    effectiveQuery: 'What is exon skipping?',
    response,
    locale: 'en',
    messages: en,
  });
  assert.equal(topic.topicTerms, 'Exon Skipping');
  assert.equal(topic.type, 'dictionary');
  assert.deepEqual(topic.resultIds, ['dictionary:en:exon-skipping']);
  assert.equal(topic.personal, false);
  assert.equal(extractTopicTerms('What is exon skipping in Duchenne muscular dystrophy?', 'en'), 'exon skipping in Duchenne muscular dystrophy');
  assert.equal(extractTopicTerms('Duchenne kas distrofisinde ekzon atlama nedir?', 'tr'), 'Duchenne kas distrofisinde ekzon atlama');

  const noResult = buildLastTopic({
    originalQuery: 'What is exon 44 deletion?',
    effectiveQuery: 'What is exon 44 deletion?',
    response: { results: [] },
    locale: 'en',
    messages: en,
  });
  assert.equal(noResult.topicTerms, 'exon 44 deletion');
  assert.equal(noResult.type, null);
  assert.deepEqual(noResult.resultIds, []);
});
