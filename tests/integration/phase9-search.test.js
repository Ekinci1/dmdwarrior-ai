import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SearchEngine } from '../../src/search/engine.js';
import { writeSnapshot } from '../../src/indexer/snapshot-writer.js';
import { loadSnapshot } from '../../src/indexer/snapshot.js';
import { buildLexicalIndex } from '../../src/search/lexical-index.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../../src/model/embedder.js';
import { buildFollowUpSuggestions, buildAssistantReply } from '../../web/ui/conversation-core.js';
import { readFile } from 'node:fs/promises';
import { SUPPORTED_LOCALES } from '../../web/ui/ui-core.js';
import { selectSafeExcerpt } from '../../src/search/excerpts.js';

const embedder = { async embedQueries(texts) { return texts.map(() => { const v = new Float32Array(E5_DIMENSIONS); v[0] = 1; return v; }); } };

function doc(overrides) {
  return {
    document_id: 'article:en:demo', source_type: 'article', source_id: 'demo', locale: 'en',
    translation_group_id: `article:demo`, url: 'https://dmdwarrior.com/demo/', title: 'Demo', description: 'Demo description.',
    published_at: null, modified_at: null, nct_ids: [], tags: [], content_hash: 'h', status: 'published',
    index_version: 'v1', exon_numbers: [], alias_groups: [], chunk_start: 0, chunk_count: 1,
    ...overrides,
  };
}

function makeEngine() {
  const docs = [
    doc({ document_id: 'article:en:news', source_type: 'article', source_id: 'news', translation_group_id: 'article:news', url: 'https://dmdwarrior.com/news/', title: 'Satellos latest news', description: 'Latest Satellos research news.', chunk_start: 0 }),
    doc({ document_id: 'clinical_trial:en:demo-trial', source_type: 'clinical_trial', source_id: 'demo-trial', translation_group_id: 'clinical_trial:demo-trial', url: 'https://dmdwarrior.com/clinical-trials/demo-trial/', title: 'Demo Trial', description: 'Clinical trial in Turkey.', nct_ids: ['NCT06138639'], trial: { studyTitle: 'Demo Trial', sponsor: 'Demo', status: 'Recruiting', statusUrl: 'https://schema.org/Recruiting', nctIds: ['NCT06138639'], countries: ['TR'] }, chunk_start: 1 }),
    doc({ document_id: 'dictionary:en:ck', source_type: 'dictionary', source_id: 'ck', translation_group_id: 'dictionary:ck', url: 'https://dmdwarrior.com/duchenne-dictionary/ck/', title: 'CK', description: 'Creatine kinase definition.', term: { name: 'CK', definition: 'Creatine kinase' }, chunk_start: 2 }),
    doc({ document_id: 'tool:en:exon-44', source_type: 'tool', source_id: 'exon-44', translation_group_id: 'tool:exon-44', url: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/exon-44/', title: 'Exon 44 deletion tool', description: 'Tool for exon 44 deletion.', exon_numbers: [44], chunk_start: 3 }),
  ];
  const chunks = [
    { chunk_id: 'article:en:news#1', document_id: 'article:en:news', position: 0, text: 'Satellos latest news about Duchenne research.', text_hash: 'a', vector_offset: 0, embedding_model: 'test' },
    { chunk_id: 'clinical_trial:en:demo-trial#1', document_id: 'clinical_trial:en:demo-trial', position: 0, text: 'Clinical trial in Turkey for Duchenne.', text_hash: 'b', vector_offset: E5_DIMENSIONS, embedding_model: 'test' },
    { chunk_id: 'dictionary:en:ck#1', document_id: 'dictionary:en:ck', position: 0, text: 'CK is creatine kinase, a muscle enzyme.', text_hash: 'c', vector_offset: E5_DIMENSIONS * 2, embedding_model: 'test' },
    { chunk_id: 'tool:en:exon-44#1', document_id: 'tool:en:exon-44', position: 0, text: 'Exon 44 deletion changes the reading frame.', text_hash: 'd', vector_offset: E5_DIMENSIONS * 3, embedding_model: 'test' },
  ];
  const vectors = new Float32Array(docs.length * E5_DIMENSIONS);
  for (let i = 0; i < docs.length; i++) vectors[i * E5_DIMENSIONS] = 1;
  const lexical = buildLexicalIndex({ documents: docs, chunks });
  const manifest = { snapshot_schema: 1, index_version: 'v1', embedding_model: E5_MODEL_ID, embedding_dtype: 'q8', embedding_dim: E5_DIMENSIONS, doc_count: docs.length, chunk_count: chunks.length };
  return new SearchEngine({ manifest, documents: docs, chunks, vectors, lexical, excerpts: { offsets: chunks.map((c, i) => [i * 100, c.text.length]), texts: chunks.map((c) => c.text) } }, {
    embedder,
    options: { semanticMin: 0.5, semanticMinByLocale: {}, relativeGap: 0, lexicalMin: 0.1, lexicalMinTerms: 1 },
  });
}

test('intent-aware source selection applies hard source filters and verified country filters', async () => {
  const engine = makeEngine();
  const trial = await engine.search("Türkiye'deki klinik araştırmalar", { locale: 'en' });
  assert.equal(trial.status, 'ok');
  assert.equal(trial.results[0].type, 'clinical_trial');
  assert.ok(trial.results.every((r) => r.type === 'clinical_trial'), 'country clinical research is hard-filtered to clinical trials');

  const missingCountry = await engine.search('Duchenne clinical trials in Brazil', { locale: 'en' });
  assert.equal(missingCountry.status, 'no_results');
  assert.deepEqual(missingCountry.results, [], 'no unrelated sources fill a verified-country gap');

  const news = await engine.search('Satellos hakkında son gelişmeler', { locale: 'en' });
  assert.equal(news.status, 'ok');
  assert.equal(news.results[0].type, 'article');

  const care = await engine.search('How can Duchenne families manage daily care?', { locale: 'en' });
  assert.equal(care.status, 'ok');
  assert.equal(care.results[0].type, 'article');
});

test('sourceType filter restricts results, preserves exact guardrails, rejects invalid values', async () => {
  const engine = makeEngine();
  const dict = await engine.search('CK nedir?', { locale: 'en', sourceType: 'dictionary' });
  assert.equal(dict.status, 'ok');
  assert.ok(dict.results.length > 0 && dict.results.every((r) => r.type === 'dictionary'));

  const nctInTrials = await engine.search('NCT06138639', { locale: 'en', sourceType: 'clinical_trial' });
  assert.equal(nctInTrials.status, 'ok');
  assert.equal(nctInTrials.results[0].id, 'clinical_trial:en:demo-trial');

  const nctWrongFilter = await engine.search('NCT06138639', { locale: 'en', sourceType: 'dictionary' });
  assert.equal(nctWrongFilter.status, 'no_results');
  assert.deepEqual(nctWrongFilter.results, []);

  const invalid = await engine.search('exon', { locale: 'en', sourceType: 'news' });
  assert.equal(invalid.status, 'invalid_request');
  assert.equal(invalid.error, 'invalid_source_type');
});

test('engine returns safe verbatim excerpt from the best matching chunk when sidecar exists', async () => {
  const engine = makeEngine();
  const res = await engine.search('exon 44 deletion', { locale: 'en' });
  assert.equal(res.status, 'ok');
  assert.equal(res.results[0].id, 'tool:en:exon-44');
  assert.equal(res.results[0].excerpt, 'Exon 44 deletion changes the reading frame.');
  assert.ok(selectSafeExcerpt('Exon 44 deletion changes the reading frame.', ['exon', '44']).includes('Exon 44 deletion'));
  // Lexical-only fallback has no excerpt field (UI falls back to description).
  const lexical = await engine.search('exon 44 deletion', { locale: 'en', mode: 'lexical' });
  assert.equal(lexical.status, 'ok');
  assert.equal('excerpt' in lexical.results[0], false);
});

test('snapshot excerpts sidecar is verified and readable through loadSnapshot', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-ex-'));
  try {
    const docs = [doc({ chunk_start: 0 })];
    const chunks = [{ chunk_id: 'article:en:demo#1', document_id: 'article:en:demo', position: 0, text: 'Exon skipping restores the reading frame.', text_hash: 'h', vector_offset: 0, embedding_model: `${E5_MODEL_ID}@q8` }];
    const vectors = new Float32Array(E5_DIMENSIONS); vectors[0] = 1;
    const lexical = buildLexicalIndex({ documents: docs, chunks });
    await writeSnapshot({ indexRoot: tmp, version: 'v1', documents: docs, chunks, vectors, lexical, manifestBase: { embedding_model: E5_MODEL_ID, embedding_dtype: 'q8', embedding_dim: E5_DIMENSIONS, embedding_max_tokens: 512 } });
    const snap = await loadSnapshot(path.join(tmp, 'snapshots', 'v1'));
    const [offset, length] = snap.excerpts.offsets[0];
    assert.equal(snap.excerpts.buffer.subarray(offset, offset + length).toString('utf8'), 'Exon skipping restores the reading frame.');
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('follow-up suggestions: max 3, localized across 10 locales, derived from verified results, personal queries excluded', async () => {
  const messagesByLocale = {};
  for (const locale of SUPPORTED_LOCALES) {
    messagesByLocale[locale] = JSON.parse(await readFile(path.join('web', 'ui', 'locales', `${locale}.json`), 'utf8'));
  }
  const results = [{
    id: 'dictionary:en:exon-skipping', type: 'dictionary', locale: 'en', title: 'Exon skipping',
    description: 'Exon skipping is a strategy.', url: 'https://dmdwarrior.com/duchenne-dictionary/exon-skipping',
    termName: 'Exon Skipping',
  }];
  for (const locale of SUPPORTED_LOCALES) {
    const suggestions = buildFollowUpSuggestions({ results, locale, messages: messagesByLocale[locale], query: 'What is exon skipping?' });
    assert.ok(suggestions.length >= 1 && suggestions.length <= 3, `${locale} count`);
    assert.ok(suggestions.every((s) => typeof s === 'string' && s.trim().length > 0), `${locale} strings`);
    assert.equal(new Set(suggestions).size, suggestions.length, `${locale} unique`);
    if (locale !== 'en') assert.notDeepEqual(suggestions, buildFollowUpSuggestions({ results, locale: 'en', messages: messagesByLocale.en, query: 'What is exon skipping?' }), `${locale} localized`);
  }
  const en = buildFollowUpSuggestions({ results, locale: 'en', messages: messagesByLocale.en, query: 'What is exon skipping?' });
  assert.ok(en.includes('What is exon 44 skipping?'));
  assert.ok(en.includes('Which exon skipping therapies are approved?'));
  assert.ok(en.includes('Are there ongoing exon skipping clinical trials?'));
  assert.deepEqual(buildFollowUpSuggestions({ results, locale: 'en', messages: messagesByLocale.en, query: 'my son has exon 44 deletion' }), []);
  assert.deepEqual(buildFollowUpSuggestions({ results: [], locale: 'en', messages: messagesByLocale.en, query: 'exon skipping' }), []);
  for (const locale of SUPPORTED_LOCALES) {
    const templates = messagesByLocale[locale].followUpTemplates;
    assert.deepEqual(Object.keys(templates).sort(), ['dailyCare', 'exonTherapies', 'exonTrials', 'exonVariant', 'trialRecruiting']);
  }
});

test('assistant reply quotes a safe excerpt and directs to the source when no passage exists', async () => {
  const en = JSON.parse(await readFile(path.join('web', 'ui', 'locales', 'en.json'), 'utf8'));
  const base = {
    id: 'dictionary:en:exon-skipping', type: 'dictionary', locale: 'en', title: 'Exon skipping',
    description: 'Short published description.', url: 'https://dmdwarrior.com/duchenne-dictionary/exon-skipping',
    termName: 'Exon Skipping',
  };
  const withExcerpt = buildAssistantReply({ status: 'ok', results: [{ ...base, excerpt: 'Exon skipping restores the reading frame.' }] }, 'en', en, { query: 'What is exon skipping?' });
  assert.equal(withExcerpt.intro, en.answerLead);
  assert.equal(withExcerpt.bestSourceLabel, en.bestMatchingSource);
  assert.equal(withExcerpt.snippet, 'Exon skipping restores the reading frame.');
  assert.equal(withExcerpt.snippetFromExcerpt, true);
  assert.ok(withExcerpt.followUps.length <= 3);
  const withoutExcerpt = buildAssistantReply({ status: 'ok', results: [base] }, 'en', en);
  assert.equal(withoutExcerpt.intro, en.answerNoPassage);
  assert.equal(withoutExcerpt.snippet, '');
  assert.equal(withoutExcerpt.snippetSourceId, null);
  assert.equal(withoutExcerpt.snippetFromExcerpt, false);
  assert.equal(withoutExcerpt.models.length, 1);
});
