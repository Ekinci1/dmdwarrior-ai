import test from 'node:test';
import assert from 'node:assert/strict';
import { BM25Index } from '../../src/search/bm25.js';

test('BM25 ranks the document with the rarer matching term higher', () => {
  const idx = new BM25Index();
  idx.addDocument('d1', ['exon', 'skipping', 'therapy', 'duchenne']);
  idx.addDocument('d2', ['exon', 'skipping', 'overview']);
  idx.addDocument('d3', ['weather', 'istanbul', 'today']);
  idx.finalize();
  const hits = idx.search(['exon', 'therapy']);
  assert.equal(hits[0].id, 'd1');
  assert.ok(hits.every((h) => h.score > 0));
  const none = idx.search(['football']);
  assert.deepEqual(none, []);
});

test('BM25 empty index and unrestricted search behave safely', () => {
  const idx = new BM25Index();
  idx.finalize();
  assert.deepEqual(idx.search(['exon']), []);
  idx.addDocument('a', ['exon']);
  idx.finalize();
  assert.equal(idx.search([]).length, 0);
  assert.equal(idx.countMatchedTerms(['exon', 'missing']), 1);
  assert.equal(idx.countMatchedTerms(['exon'], new Set(['a'])), 1);
  assert.equal(idx.countMatchedTerms(['exon'], new Set(['other'])), 0);
});
