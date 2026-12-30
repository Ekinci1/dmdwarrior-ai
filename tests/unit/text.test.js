import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_QUERY_CODE_POINTS,
  foldToken,
  normalizeQueryInput,
  tokenize,
  tokenizeQuery,
} from '../../src/search/text.js';
import { stopwordsForLocale } from '../../src/search/stopwords.js';

test('normalizeQueryInput accepts and cleans normal queries', () => {
  const r = normalizeQueryInput('  Ekzon   44   klinik araştırmaları \n');
  assert.equal(r.ok, true);
  assert.equal(r.query, 'Ekzon 44 klinik araştırmaları');
});

test('normalizeQueryInput rejects empty, non-string and over-long queries', () => {
  assert.deepEqual(normalizeQueryInput('   '), { ok: false, error: 'empty_query' });
  assert.deepEqual(normalizeQueryInput(null), { ok: false, error: 'invalid_type' });
  assert.deepEqual(normalizeQueryInput(42), { ok: false, error: 'invalid_type' });
  const exact = 'a'.repeat(MAX_QUERY_CODE_POINTS);
  assert.equal(normalizeQueryInput(exact).ok, true);
  const tooLong = 'a'.repeat(MAX_QUERY_CODE_POINTS + 1);
  assert.deepEqual(normalizeQueryInput(tooLong), { ok: false, error: 'query_too_long' });
});

test('query length limit counts Unicode code points, not UTF-16 units', () => {
  // 250 astral-plane emoji = 500 UTF-16 code units but 250 code points.
  const emoji = '😀'.repeat(MAX_QUERY_CODE_POINTS);
  assert.equal(emoji.length, 500);
  assert.equal(normalizeQueryInput(emoji).ok, true);
  assert.equal(normalizeQueryInput(emoji + '😀').ok, false);
});

test('normalizeQueryInput strips control characters', () => {
  const r = normalizeQueryInput('exon\u000044\u0007 test');
  assert.equal(r.ok, true);
  assert.equal(r.query, 'exon44 test');
});

test('tokenize extracts compact identifier forms and NCT numbers', () => {
  const wve = tokenize('WVE-N531 FORWARD-53 trial', 'en');
  assert.ok(wve.includes('wve'));
  assert.ok(wve.includes('n531'));
  assert.ok(wve.includes('wven531'));
  const nct = tokenize('NCT 04906460 results', 'en');
  assert.ok(nct.includes('nct04906460'));
});

test('tokenize handles hyphenated drug code with digits', () => {
  const t = tokenize('ENTR-601-44 and AOC 1044', 'en');
  assert.ok(t.includes('entr60144'));
  assert.ok(t.includes('aoc'));
  assert.ok(t.includes('1044'));
});

test('foldToken folds Latin diacritics but keeps non-Latin scripts intact', () => {
  assert.equal(foldToken('Araştırma'), 'arastirma');
  assert.equal(foldToken('İlaç'), 'ilac');
  assert.equal(foldToken('éxon'), 'exon');
  assert.equal(foldToken('एक्सॉन'), 'एक्सॉन');
  assert.equal(foldToken('экзон'), 'экзон');
});

test('Chinese tokenization adds Han bigrams within words but not across word boundaries', () => {
  const t = tokenize('巧克力蛋糕', 'zh');
  assert.ok(t.includes('巧克'));
  assert.ok(t.includes('克力'));
  assert.ok(t.includes('蛋糕'));
  assert.ok(!t.includes('力蛋'));
  const q = tokenize('什么是外显子跳跃', 'zh');
  assert.ok(!q.includes('是什'), 'must not create cross-word bigram from 是+什么');
  assert.ok(!q.includes('么外'));
  assert.ok(q.includes('跳跃'));
});

test('tokenizeQuery removes stopwords for the locale', () => {
  const { tokens } = tokenizeQuery('What is the weather in Istanbul today?', 'en', stopwordsForLocale('en'));
  assert.deepEqual(tokens, ['weather', 'istanbul', 'today']);
  const tr = tokenizeQuery('Bugün İstanbul hava durumu nasıl?', 'tr', stopwordsForLocale('tr'));
  assert.ok(!tr.tokens.includes('nasil'));
  assert.ok(tr.tokens.includes('istanbul'));
});

test('tokenizeQuery falls back to all tokens when everything is a stopword', () => {
  const { tokens, all } = tokenizeQuery('what is the', 'en', stopwordsForLocale('en'));
  assert.deepEqual(tokens, all);
  assert.ok(tokens.length > 0);
});
