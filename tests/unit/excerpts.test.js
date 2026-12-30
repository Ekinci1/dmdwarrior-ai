import test from 'node:test';
import assert from 'node:assert/strict';
import { selectSafeExcerpt, splitCompleteSentences, EXCERPT_MAX_CODE_POINTS } from '../../src/search/excerpts.js';

test('selectSafeExcerpt returns a complete verbatim sentence and preserves negation/qualifiers', () => {
  const text = 'Exon skipping is studied in Duchenne muscular dystrophy. Exon 44 deletion is not a treatment recommendation for everyone. It affects the reading frame.';
  const excerpt = selectSafeExcerpt(text, ['exon', '44', 'deletion']);
  assert.equal(excerpt, 'Exon 44 deletion is not a treatment recommendation for everyone.');
  assert.ok(text.includes(excerpt), 'excerpt must be a verbatim substring of the published chunk');
});

test('selectSafeExcerpt rejects incomplete fragments, overlong sentences and no-overlap text', () => {
  assert.equal(selectSafeExcerpt('This fragment has no sentence ending', ['fragment']), null);
  const longSentence = `${'Exon skipping '.repeat(40)}is studied.`;
  assert.ok(Array.from(longSentence).length > EXCERPT_MAX_CODE_POINTS);
  assert.equal(selectSafeExcerpt(longSentence, ['exon']), null);
  assert.equal(selectSafeExcerpt('A complete sentence about muscles.', ['exon', '44']), null);
  assert.deepEqual(splitCompleteSentences('First. Second! Third?'), ['First.', 'Second!', 'Third?']);
  assert.equal(selectSafeExcerpt(null, ['x']), null);
});
