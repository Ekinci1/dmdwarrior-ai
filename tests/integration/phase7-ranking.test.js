import test from 'node:test';
import assert from 'node:assert/strict';
import { SearchEngine } from '../../src/search/engine.js';

const DIM = 4;
// Put each topic on its own axis; residual goes to axis 3 so unrelated queries
// (axis 3) stay well below every semantic threshold.
const axisVector = (axis, c) => {
  const v = [0, 0, 0, 0];
  v[axis] = c;
  v[3] = Math.sqrt(1 - c * c);
  return v;
};

function doc(partial, vector) {
  return {
    doc: {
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
    },
    vector,
  };
}

const items = [
  doc({
    document_id: 'article:en:ali-taghizadeh', source_type: 'article', source_id: 'ali-taghizadeh', locale: 'en',
    url: 'https://dmdwarrior.com/ali-taghizadeh-announces-dmd-anka-mrna-therapy-currently-in-clinical-trial-in-turkiye/',
    title: 'Ali Taghizadeh Announces DMD ANKA mRNA Therapy',
    description: 'Ali Taghizadeh announces an mRNA therapy.',
  }, axisVector(0, 0.83)),
  doc({
    document_id: 'article:en:endeavor-cohort-8', source_type: 'article', source_id: 'endeavor-cohort-8', locale: 'en',
    url: 'https://dmdwarrior.com/elevidys-endeavor-cohort-8/',
    title: 'ELEVIDYS Gene Therapy ENDEAVOR Cohort 8',
    description: 'ENDEAVOR cohort 8 update.',
  }, axisVector(1, 0.846)),
  doc({
    document_id: 'clinical_trial:en:elevidys-endeavor', source_type: 'clinical_trial', source_id: 'elevidys-endeavor', locale: 'en',
    url: 'https://dmdwarrior.com/clinical-trials/elevidys-endeavor-phase-1-clinical-trial',
    title: 'ELEVIDYS Non-Ambulatory Trial (ENDEAVOR)',
    description: 'Non-ambulatory ELEVIDYS trial ENDEAVOR.',
    trial: { studyTitle: 'ENDEAVOR', sponsor: 'Sarepta', status: 'ActiveNotRecruiting' },
  }, axisVector(1, 0.835)),
  doc({
    document_id: 'article:tr:constipation', source_type: 'article', source_id: 'constipation', locale: 'tr',
    url: 'https://dmdwarrior.com/tr/constipation-in-duchenne-muscular-dystrophy/',
    title: 'Duchenne Kas Distrofisinde Kabızlık: 5 Kanıtlanmış Çözüm',
    description: 'Duchenne kas distrofisinde kabızlığın nasıl geliştiğini öğrenin.',
  }, axisVector(2, 0.86)),
];

const docs = items.map((i) => i.doc);
const chunks = items.map((i, idx) => ({
  chunk_id: `c${idx}`,
  document_id: i.doc.document_id,
  position: 0,
  text: `${i.doc.title} ${i.doc.description}`.toLowerCase(),
  text_hash: `h${idx}`,
  vector_offset: idx * DIM,
  embedding_model: 'test@test',
}));
const vectors = new Float32Array(items.flatMap((i) => i.vector));
const SNAPSHOT = {
  manifest: {
    snapshot_schema: 1, index_version: 'test-v1', embedding_model: 'test-model', embedding_dtype: 'test',
    embedding_dim: DIM, doc_count: docs.length, chunk_count: chunks.length,
  },
  documents: docs,
  chunks,
  vectors,
};
const OPTIONS = {
  fusion: 'weighted',
  lexicalBoostAlpha: 0.003,
  semanticMin: 0.84,
  semanticMinByLocale: { en: 0.84, tr: 0.85 },
  lexicalMin: 2,
  lexicalMinTerms: 2,
  lexicalMinCoverage: 0.8,
  lexicalMinTermsLarge: 3,
  lexicalMinCoverageLarge: 0.6,
  relativeGap: 0.55,
};
const embedCalls = [];
function queryVector(text) {
  const t = String(text).toLowerCase();
  if (t.includes('ali taghizadeh')) return [1, 0, 0, 0];
  if (t.includes('endeavor')) return [0, 1, 0, 0];
  if (t.includes('kabız') || t.includes('kabiz') || t.includes('kabızlık') || t.includes('kabizlik')) return [0, 0, 1, 0];
  return [0, 0, 0, 1];
}
const embedder = {
  async embedQueries(texts) {
    embedCalls.push(...texts);
    return texts.map((t) => queryVector(t));
  },
};
const engine = new SearchEngine(SNAPSHOT, { embedder, options: OPTIONS });

test('lexical grace: a person name slightly below semantic floor still finds the WordPress post', async () => {
  const r = await engine.search('ali taghizadeh', { locale: 'en' });
  assert.equal(r.status, 'ok');
  assert.equal(r.results[0].id, 'article:en:ali-taghizadeh');
  assert.ok(r.results.length <= 5);
});

test('title rescue: ENDEAVOR returns a verified article or trial match without unrelated padding', async () => {
  const r = await engine.search('ENDEAVOR', { locale: 'en' });
  assert.equal(r.status, 'ok');
  const ids = r.results.map((x) => x.id);
  const allowed = new Set(['clinical_trial:en:elevidys-endeavor', 'article:en:endeavor-cohort-8']);
  assert.ok(ids.length >= 1 && ids.length <= 2, `unexpected result count ${JSON.stringify(ids)}`);
  assert.ok(ids.every((id) => allowed.has(id)), `unrelated result in ${JSON.stringify(ids)}`);
});

test('lay phrase expansion: Turkish "oğlum kabız oldu" expands before retrieval and returns the tr constipation page', async () => {
  embedCalls.length = 0;
  const r = await engine.search('oğlum kabız oldu', { locale: 'tr' });
  assert.equal(r.status, 'ok');
  assert.equal(r.results[0].id, 'article:tr:constipation');
  assert.ok(embedCalls.some((t) => t.includes('kabızlık')), 'expanded semantic query includes canonical term');
});

test('irrelevant queries without lexical/title evidence remain empty even with grace windows', async () => {
  for (const query of ['weather tomorrow', 'chocolate cake recipe']) {
    const r = await engine.search(query, { locale: 'en' });
    assert.equal(r.status, 'no_results', query);
    assert.deepEqual(r.results, []);
  }
});
