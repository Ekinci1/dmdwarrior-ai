import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeQueryFocus,
  createFocusMatcher,
  titleSpecificityPenalty,
  tokensRelated,
} from '../../src/search/query-focus.js';
import { tokenize } from '../../src/search/text.js';

function focusFor(query, locale) {
  const tokens = tokenize(query, locale);
  return { tokens, focus: analyzeQueryFocus(query, locale, tokens) };
}

test('focus extraction removes background DMD/question words and keeps topical Turkish terms', () => {
  const { focus } = focusFor('DMD hastaları sünnet olabilir mi?', 'tr');
  assert.deepEqual(focus.focusTokens, ['sunnet']);
  const anemia = focusFor('Duchenne hastalarında anestezi alırken nelere dikkat edilmeli?', 'tr').focus;
  assert.deepEqual(anemia.focusTokens, ['anestezi']);
  const nutrition = focusFor('Duchenne hastalarında beslenme nasıl olmalı?', 'tr').focus;
  assert.deepEqual(nutrition.focusTokens, ['beslenme']);
});

test('Turkish evidence matching handles verb inflection without percent/other homograph false positives', () => {
  assert.equal(tokensRelated('yuzme', 'yuzebilir', 'tr'), true);
  assert.equal(tokensRelated('yuzmek', 'yuzebilir', 'tr'), true);
  assert.equal(tokensRelated('yuzer', 'yuzebilir', 'tr'), true);
  assert.equal(tokensRelated('yuzde', 'yuzebilir', 'tr'), false);
  assert.equal(tokensRelated('yuzlerce', 'yuzebilir', 'tr'), false);
  assert.equal(tokensRelated('sundu', 'sunnet', 'tr'), false);
  assert.equal(tokensRelated('kabizlik', 'kabiz', 'tr'), true);
});

test('domain phrase stripping fixes Chinese nutrition focus and keeps the topic term', () => {
  const { focus } = focusFor('杜氏肌营养不良症患者的营养建议是什么？', 'zh');
  assert.deepEqual(focus.focusTokens, ['营养']);
  assert.equal(focus.focusTokens.includes('建议'), false);
  const news = focusFor('杜氏肌营养不良症的最新新闻和进展是什么？', 'zh').focus;
  assert.equal(Array.isArray(news.focusTokens), true);
  assert.equal(news.focusTokens.some((t) => t === '营养'), false);
});

test('Arabic short words do not prefix-match unrelated longer stems', () => {
  assert.equal(tokensRelated('أمس', 'الإمساك', 'ar'), false);
  assert.equal(tokensRelated('أمس', 'إمساك', 'ar'), false);
  assert.equal(tokensRelated('الإمساك', 'إمساك', 'ar'), true);
});

test('Arabic clitics/hamza and Russian inflection match evidence without exact surface equality', () => {
  const ar = focusFor('كيف يمكن التعامل مع الإمساك في ضمور دوشين العضلي؟', 'ar').focus;
  assert.deepEqual(ar.focusTokens, ['الإمساك']);
  const matcher = createFocusMatcher(ar, null, 'ar');
  const ev = matcher.scoreText('الإمساك في ضمور دوشين العضلي شائع.');
  assert.equal(ev.matchedTokens > 0, true);

  const ru = focusFor('Что такое дистрофин?', 'ru').focus;
  assert.deepEqual(ru.focusTokens, ['дистрофин']);
  const ruMatcher = createFocusMatcher(ru, null, 'ru');
  assert.equal(ruMatcher.scoreText('Дистрофин связан с мышечной дистрофией.').matchedTokens, 1);
});

test('phrase evidence distinguishes exact exon skipping from exon-number-specific entries', () => {
  const { focus } = focusFor('What is exon skipping?', 'en');
  const matcher = createFocusMatcher(focus, null, 'en');
  assert.equal(matcher.scoreText('What does Exon Skipping mean in Duchenne?', { includePhrases: true }).phraseHit, true);
  assert.equal(matcher.scoreText('What does Exon 45-55 Skipping mean?', { includePhrases: true }).phraseHit, false);
});

test('title specificity penalizes extra compound terms for dictionary definitions', () => {
  const { focus } = focusFor('Что такое дистрофин?', 'ru');
  const exact = titleSpecificityPenalty('Что означает Дистрофин при болезни Дюшенна (DMD)?', focus, 'ru');
  const compound = titleSpecificityPenalty('Что означает Дистрофин-ассоциированный белковый комплекс при болезни Дюшенна (DMD)?', focus, 'ru');
  assert.equal(exact, 0);
  assert.ok(compound > exact);
});

test('Chinese focus evidence does not match nutrition inside the muscular-dystrophy domain phrase', () => {
  const query = '杜氏肌营养不良症患者的营养建议是什么？';
  const focus = analyzeQueryFocus(query, 'zh', tokenize(query, 'zh'));
  const matcher = createFocusMatcher(focus, null, 'zh');
  assert.equal(matcher.scoreText('杜氏肌营养不良症（DMD）是一种进行性遗传性神经肌肉疾病。').matchedTokens, 0);
  assert.ok(matcher.scoreText('因此，均衡营养和体重管理是核心组成部分。').matchedTokens > 0);
});
