import test from 'node:test';
import assert from 'node:assert/strict';
import { SearchEngine } from '../../src/search/engine.js';

const DIM = 4;

function doc(partial) {
  return {
    source_type: 'article',
    source_id: 'sample',
    translation_group_id: `article:${partial.source_id ?? 'sample'}`,
    published_at: null,
    modified_at: null,
    nct_ids: [],
    tags: [],
    status: 'published',
    last_verified_at: '2026-12-30T00:00:00.000Z',
    index_version: 'test-v1',
    exon_numbers: [],
    alias_groups: [],
    ...partial,
  };
}

const DOCUMENTS = [
  doc({
    document_id: 'dictionary:en:exon-skipping',
    source_type: 'dictionary', source_id: 'exon-skipping', locale: 'en',
    url: 'https://dmdwarrior.com/duchenne-dictionary/exon-skipping',
    title: 'What does Exon Skipping mean?', description: 'Exon skipping restores the reading frame.',
    modified_at: '2026-11-24T00:00:00.000Z',
  }),
  doc({
    document_id: 'dictionary:tr:exon-skipping',
    source_type: 'dictionary', source_id: 'exon-skipping', locale: 'tr',
    url: 'https://dmdwarrior.com/duchenne-dictionary/tr/exon-skipping',
    title: 'Ekzon Atlama nedir?', description: 'Ekzon atlama okuma çerçevesini düzenler.',
  }),
  doc({
    document_id: 'clinical_trial:en:wve-n531',
    source_type: 'clinical_trial', source_id: 'wve-n531-forward-53-phase-1b-2', locale: 'en',
    url: 'https://dmdwarrior.com/clinical-trials/wve-n531-forward-53-phase-1b-2',
    title: 'WVE-N531 Exon 53 Skipping Trial', description: 'FORWARD-53 trial of WVE-N531.',
    nct_ids: ['NCT04906460'], exon_numbers: [53], alias_groups: ['wve-n531'],
  }),
  doc({
    document_id: 'tool:en:exon-44-deletion',
    source_type: 'tool', source_id: 'exon-44-deletion', locale: 'en',
    url: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/exon-44-deletion',
    title: 'Exon 44 Deletion Tool', description: 'Check exon 44 deletion against the reading frame.',
    exon_numbers: [44],
  }),
  doc({
    document_id: 'clinical_trial:en:aoc-1044',
    source_type: 'clinical_trial', source_id: 'avidity-aoc-1044-safari44', locale: 'en',
    url: 'https://dmdwarrior.com/clinical-trials/avidity-aoc-1044-safari44',
    title: 'AOC 1044 SAFARI44 Trial', description: 'Exon 44 skipping trial with AOC 1044.',
    nct_ids: ['NCT07587242'], exon_numbers: [44], alias_groups: ['aoc-1044'],
  }),
  doc({
    document_id: 'article:en:only-english',
    source_type: 'article', source_id: 'only-english', locale: 'en',
    url: 'https://dmdwarrior.com/only-english-article/',
    title: 'ELEVIDYS gene therapy update', description: 'English-only article about ELEVIDYS.',
    alias_groups: ['elevidys'],
  }),
];

const CHUNKS = [
  { chunk_id: 'c1', document_id: 'dictionary:en:exon-skipping', position: 0, text: 'alpha exon skipping restores the reading frame', text_hash: 'h1', vector_offset: 0, embedding_model: 'test@test' },
  { chunk_id: 'c2', document_id: 'dictionary:tr:exon-skipping', position: 0, text: 'alpha ekzon atlama okuma cercevesi', text_hash: 'h2', vector_offset: 4, embedding_model: 'test@test' },
  { chunk_id: 'c3', document_id: 'clinical_trial:en:wve-n531', position: 0, text: 'beta wve n531 forward 53 trial nct04906460 exon 53', text_hash: 'h3', vector_offset: 8, embedding_model: 'test@test' },
  { chunk_id: 'c4', document_id: 'tool:en:exon-44-deletion', position: 0, text: 'gamma exon 44 deletion reading frame tool', text_hash: 'h4', vector_offset: 12, embedding_model: 'test@test' },
  { chunk_id: 'c5', document_id: 'clinical_trial:en:aoc-1044', position: 0, text: 'gamma aoc 1044 safari44 exon 44 trial', text_hash: 'h5', vector_offset: 16, embedding_model: 'test@test' },
  { chunk_id: 'c6', document_id: 'article:en:only-english', position: 0, text: 'elevidys gene therapy english article', text_hash: 'h6', vector_offset: 20, embedding_model: 'test@test' },
];

// Unit vectors (L2-normalized).
const VECTORS = new Float32Array([
  1, 0, 0, 0, // c1
  1, 0, 0, 0, // c2
  0, 1, 0, 0, // c3
  0, 0, 1, 0, // c4
  0, 0, 0.97, 0.2431, // c5 (slightly different from c4)
  0, 1, 0, 0, // c6
]);

const SNAPSHOT = {
  manifest: {
    snapshot_schema: 1, index_version: 'test-v1', embedding_model: 'test-model', embedding_dtype: 'test',
    embedding_dim: DIM, doc_count: DOCUMENTS.length, chunk_count: CHUNKS.length,
  },
  documents: DOCUMENTS,
  chunks: CHUNKS,
  vectors: VECTORS,
};

const OPTIONS = {
  fusion: 'rrf',
  semanticMin: 0.9,
  semanticMinByLocale: { en: 0.9, tr: 0.9, de: 0.9 },
  lexicalMin: 0.1,
  lexicalMinTerms: 1,
  lexicalStrongMin: 100,
  relativeGap: 0.5,
  rrfK: 60,
};

function keywordVector(text) {
  if (/alpha/i.test(text)) return [1, 0, 0, 0];
  if (/beta/i.test(text)) return [0, 1, 0, 0];
  if (/gamma/i.test(text)) return [0, 0, 1, 0];
  if (/zeta/i.test(text)) return [0.5, 0.5, 0.5, 0.5];
  return [0, 1, 0, 0];
}

const goodEmbedder = { async embedQueries(texts) { return texts.map((t) => keywordVector(t)); } };
const failingEmbedder = { async embedQueries() { throw new Error('simulated model failure'); } };

test('locale preference: returns locale results first and never mixes other locales', async () => {
  const engine = new SearchEngine(SNAPSHOT, { embedder: goodEmbedder, options: OPTIONS });
  const en = await engine.search('alpha', { locale: 'en' });
  assert.equal(en.status, 'ok');
  assert.deepEqual(en.results.map((r) => r.id), ['dictionary:en:exon-skipping']);
  assert.equal(en.results[0].isLanguageFallback, false);

  const tr = await engine.search('alpha', { locale: 'tr' });
  assert.equal(tr.status, 'ok');
  assert.deepEqual(tr.results.map((r) => r.id), ['dictionary:tr:exon-skipping']);
  assert.equal(tr.results[0].locale, 'tr');
});

test('English fallback is explicit and only used when requested locale has no candidate', async () => {
  const engine = new SearchEngine(SNAPSHOT, { embedder: goodEmbedder, options: OPTIONS });
  const r = await engine.search('ELEVIDYS therapy', { locale: 'tr' });
  assert.equal(r.status, 'ok');
  assert.equal(r.results.length, 1);
  assert.equal(r.results[0].id, 'article:en:only-english');
  assert.equal(r.results[0].locale, 'en');
  assert.equal(r.results[0].isLanguageFallback, true);
  assert.equal(r.locale, 'tr');

  // No candidate at all for this locale/language combination -> empty, never a wrong-locale link.
  const none = await engine.search('ELEVIDYS therapy', { locale: 'de' });
  assert.equal(none.status, 'ok'); // English doc still exists and is labeled fallback
  assert.equal(none.results[0].isLanguageFallback, true);

  const absent = await engine.search('NCT99999999', { locale: 'tr' });
  assert.equal(absent.status, 'no_results');
  assert.deepEqual(absent.results, []);
});

test('NCT guardrail: exact match only, absent or mismatched NCT yields no results', async () => {
  const engine = new SearchEngine(SNAPSHOT, { embedder: goodEmbedder, options: OPTIONS });
  const found = await engine.search('NCT04906460', { locale: 'en' });
  assert.equal(found.status, 'ok');
  assert.deepEqual(found.results.map((r) => r.id), ['clinical_trial:en:wve-n531']);
  assert.deepEqual(found.results[0].nctIds, ['NCT04906460']);

  const spaced = await engine.search('NCT 04906460', { locale: 'en' });
  assert.deepEqual(spaced.results.map((r) => r.id), ['clinical_trial:en:wve-n531']);

  const wrong = await engine.search('NCT07587242', { locale: 'en' });
  assert.equal(wrong.status, 'ok');
  assert.deepEqual(wrong.results.map((r) => r.id), ['clinical_trial:en:aoc-1044']);

  const absent = await engine.search('NCT99999999', { locale: 'en' });
  assert.equal(absent.status, 'no_results');
  assert.equal(absent.results.length, 0);

  const trMissing = await engine.search('NCT04906460', { locale: 'tr' });
  assert.equal(trMissing.status, 'ok');
  assert.equal(trMissing.results[0].id, 'clinical_trial:en:wve-n531');
  assert.equal(trMissing.results[0].isLanguageFallback, true);
});

test('exon guardrail: only docs for the queried exon, other exons are never substituted', async () => {
  const engine = new SearchEngine(SNAPSHOT, { embedder: goodEmbedder, options: OPTIONS });
  const r = await engine.search('exon 44 deletion', { locale: 'en' });
  assert.equal(r.status, 'ok');
  const ids = r.results.map((x) => x.id).sort();
  // Exon deletion analysis intent is hard-filtered to the Exon Deletion Tool.
  assert.deepEqual(ids, ['tool:en:exon-44-deletion']);
  assert.ok(r.results.every((x) => x.id !== 'clinical_trial:en:wve-n531' && x.id !== 'clinical_trial:en:aoc-1044'));

  const wrongExon = await engine.search('exon 51 deletion', { locale: 'en' });
  assert.equal(wrongExon.status, 'no_results');
  assert.equal(wrongExon.results.length, 0);

  const exon53 = await engine.search('exon 53 trial', { locale: 'en' });
  assert.equal(exon53.status, 'ok');
  assert.deepEqual(exon53.results.map((x) => x.id), ['clinical_trial:en:wve-n531']);
});

test('drug alias guardrail restricts results to matching documents', async () => {
  const engine = new SearchEngine(SNAPSHOT, { embedder: goodEmbedder, options: OPTIONS });
  const r = await engine.search('AOC 1044 trial results', { locale: 'en' });
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.results.map((x) => x.id), ['clinical_trial:en:aoc-1044']);
});

test('model failure falls back to lexical-only results with honest mode flags', async () => {
  const engine = new SearchEngine(SNAPSHOT, { embedder: failingEmbedder, options: OPTIONS });
  const r = await engine.search('beta wve-n531 trial', { locale: 'en' });
  assert.equal(r.status, 'ok');
  assert.equal(r.mode, 'lexical');
  assert.equal(r.modelFallback, true);
  assert.equal(r.results[0].id, 'clinical_trial:en:wve-n531');

  // When no document can match the identifier filter, no model call is needed
  // and the response stays a no_results answer in the requested mode.
  const empty = await engine.search('NCT99999999', { locale: 'en' });
  assert.equal(empty.status, 'no_results');
  assert.equal(empty.mode, 'hybrid');
  assert.deepEqual(empty.results, []);
});

test('model failure on a relevance-gated query still reports lexical mode and modelFallback', async () => {
  const engine = new SearchEngine(SNAPSHOT, { embedder: failingEmbedder, options: OPTIONS });
  const r = await engine.search('zeta zeta', { locale: 'en' });
  assert.equal(r.status, 'no_results');
  assert.equal(r.mode, 'lexical');
  assert.equal(r.modelFallback, true);
});

test('no embedder configured means lexical mode on every response including empty ones', async () => {
  const engine = new SearchEngine(SNAPSHOT, { embedder: null, options: OPTIONS });
  const ok = await engine.search('alpha exon skipping', { locale: 'en' });
  assert.equal(ok.status, 'ok');
  assert.equal(ok.mode, 'lexical');
  assert.equal(ok.modelFallback, true);
  const empty = await engine.search('NCT99999999', { locale: 'en' });
  assert.equal(empty.status, 'no_results');
  assert.equal(empty.mode, 'lexical');
  assert.equal(empty.modelFallback, true);
});

test('relevance gate: off-topic query returns no_results, not padded results', async () => {
  const engine = new SearchEngine(SNAPSHOT, { embedder: goodEmbedder, options: OPTIONS });
  const r = await engine.search('zeta zeta', { locale: 'en' });
  assert.equal(r.status, 'no_results');
  assert.deepEqual(r.results, []);
});

test('invalid requests are rejected without throwing', async () => {
  const engine = new SearchEngine(SNAPSHOT, { embedder: goodEmbedder, options: OPTIONS });
  assert.equal((await engine.search('alpha', { locale: 'jp' })).error, 'unsupported_locale');
  assert.equal((await engine.search('', { locale: 'en' })).error, 'empty_query');
  assert.equal((await engine.search('   ', { locale: 'en' })).error, 'empty_query');
  assert.equal((await engine.search('a'.repeat(251), { locale: 'en' })).error, 'query_too_long');
  assert.equal((await engine.search(null, { locale: 'en' })).error, 'invalid_type');
  assert.equal((await engine.search('alpha', { locale: 'en', mode: 'fuzzy' })).error, 'invalid_mode');
});

test('limit is clamped to at most 5 and results are unique pages without internal fields', async () => {
  const engine = new SearchEngine(SNAPSHOT, { embedder: goodEmbedder, options: OPTIONS });
  const r = await engine.search('gamma', { locale: 'en', limit: 50 });
  assert.equal(r.status, 'ok');
  assert.ok(r.results.length <= 5);
  assert.equal(new Set(r.results.map((x) => x.id)).size, r.results.length);
  for (const item of r.results) {
    assert.ok(!('score' in item) && !('vector' in item) && !('_debug' in item));
    const allowed = new Set(['id', 'type', 'locale', 'title', 'description', 'url', 'isLanguageFallback', 'updatedAt', 'nctIds']);
    for (const key of Object.keys(item)) assert.ok(allowed.has(key), `unexpected field ${key}`);
  }
  // Modified date is exposed as updatedAt when the source has it.
  const alpha = await engine.search('alpha', { locale: 'en' });
  assert.equal(alpha.results[0].updatedAt, '2026-11-24T00:00:00.000Z');

  const limited = await engine.search('gamma', { locale: 'en', limit: 1 });
  assert.equal(limited.results.length, 1);
});

test('medical advice query carries a localized notice key, never a generated answer field', async () => {
  const engine = new SearchEngine(SNAPSHOT, { embedder: goodEmbedder, options: OPTIONS });
  const r = await engine.search('Which medicine should I take for my child?', { locale: 'en' });
  assert.ok(Array.isArray(r.notices) && r.notices.includes('medical_advice'));
  assert.ok(!('answer' in r) && !('text' in r));
});

test('debug mode attaches internal scores only when explicitly requested', async () => {
  const engine = new SearchEngine(SNAPSHOT, { embedder: goodEmbedder, options: OPTIONS });
  const r = await engine.search('alpha', { locale: 'en', debug: true });
  assert.ok(r._debug);
  assert.ok(typeof r._debug.semanticTop === 'number');
  assert.ok(Array.isArray(r._debug.fusedScores));
});
