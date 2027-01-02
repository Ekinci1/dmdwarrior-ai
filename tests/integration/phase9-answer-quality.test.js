import test from 'node:test';
import assert from 'node:assert/strict';
import { SearchEngine } from '../../src/search/engine.js';
import { buildLexicalIndex } from '../../src/search/lexical-index.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../../src/model/embedder.js';
import {
  selectAnswerPassage,
  detectMedicalContextQuery,
  detectNonDosingMedicalContextQuery,
  splitCompleteSentences,
} from '../../src/search/excerpts.js';
import { analyzeQueryFocus } from '../../src/search/query-focus.js';

const DIM = E5_DIMENSIONS;

function makeDoc(overrides) {
  return {
    document_id: 'article:en:demo', source_type: 'article', source_id: 'demo', locale: 'en',
    translation_group_id: 'article:demo', url: 'https://dmdwarrior.com/demo/', title: 'Demo', description: 'Demo description.',
    published_at: null, modified_at: null, nct_ids: [], tags: [], content_hash: 'h', status: 'published',
    index_version: 'v1', exon_numbers: [], alias_groups: [], chunk_start: 0, chunk_count: 1,
    last_verified_at: '2026-12-30T00:00:00.000Z', ...overrides,
  };
}

function buildEngine(docs, { chunksByDoc = {}, excerptsFor } = {}) {
  const normalizedDocs = docs.map((d, i) => ({
    ...d,
    chunk_start: i,
    chunk_count: 1,
    ...(excerptsFor?.(d) ? { chunk_count: 1 } : {}),
  }));
  const chunkTexts = normalizedDocs.map((d) => chunksByDoc[d.document_id] ?? d.chunk_text ?? `${d.title} ${d.description}`);
  const chunks = normalizedDocs.map((d, i) => ({
    chunk_id: `${d.document_id}#1`, document_id: d.document_id, position: 0,
    text: chunkTexts[i], text_hash: `h${i}`, embedding_model: 'test',
  }));
  const lexical = buildLexicalIndex({ documents: normalizedDocs, chunks });
  const manifest = {
    snapshot_schema: 1, index_version: 'v1', embedding_model: E5_MODEL_ID, embedding_dtype: 'q8',
    embedding_dim: DIM, doc_count: normalizedDocs.length, chunk_count: chunks.length,
  };
  const vectors = new Float32Array(normalizedDocs.length * DIM);
  for (let i = 0; i < normalizedDocs.length; i++) vectors[i * DIM] = 1;
  let excerpts = null;
  if (excerptsFor) {
    const buffers = [];
    const offsets = [];
    let cursor = 0;
    for (const d of normalizedDocs) {
      const text = excerptsFor(d) ?? '';
      const buf = Buffer.from(text, 'utf8');
      offsets.push([cursor, buf.length]);
      buffers.push(buf);
      cursor += buf.length;
    }
    excerpts = { offsets, buffer: Buffer.concat(buffers) };
  }
  const embedder = { async embedQueries(texts) { return texts.map(() => { const v = new Float32Array(DIM); v[0] = 1; return v; }); } };
  return new SearchEngine({ manifest, documents: normalizedDocs, chunks, vectors, lexical, excerpts }, {
    embedder,
    options: {
      semanticMin: 0.5, semanticMinByLocale: {}, relativeGap: 0.5,
      lexicalMin: 1, lexicalMinTerms: 1, focusRelativeFloor: 0.9,
    },
  });
}

test('relevance-first ranking puts the older direct answer above a newer lower-relevance page and avoids padding', async () => {
  const direct = makeDoc({
    document_id: 'article:en:circumcision', source_id: 'circumcision-in-duchenne-muscular-dystrophy',
    translation_group_id: 'article:circumcision', url: 'https://dmdwarrior.com/circumcision/',
    title: 'Circumcision in Duchenne Muscular Dystrophy', description: 'Circumcision and anesthesia precautions.',
    modified_at: '2025-01-01T00:00:00.000Z',
  });
  const newer = makeDoc({
    document_id: 'article:en:newer-news', source_id: 'newer-news', translation_group_id: 'article:newer-news',
    url: 'https://dmdwarrior.com/newer-news/', title: 'Newer Duchenne treatment news', description: 'DMD research and care update.',
    modified_at: '2026-12-20T00:00:00.000Z',
  });
  const engine = buildEngine([direct, newer], {
    excerptsFor: (d) => d.document_id === 'article:en:circumcision'
      ? 'Can boys with DMD be circumcised? The short answer is yes, circumcision is generally possible and can be performed safely when appropriate medical precautions are taken.'
      : 'This newer news item does not discuss circumcision.',
  });
  const res = await engine.search('Can DMD patients be circumcised?', { locale: 'en' });
  assert.equal(res.status, 'ok');
  assert.deepEqual(res.results.map((r) => r.id), ['article:en:circumcision']);
  assert.match(res.results[0].excerpt, /generally possible and can be performed safely when appropriate medical precautions/i);
  assert.doesNotMatch(res.results[0].excerpt, /circumcised\?$/);
});

test('explicit news queries keep verified chronological ordering', async () => {
  const oldNews = makeDoc({
    document_id: 'article:en:old-news', source_id: 'old-news', translation_group_id: 'article:old-news',
    url: 'https://dmdwarrior.com/old-news/', title: 'Duchenne news old', description: 'Duchenne news update.',
    modified_at: '2025-01-01T00:00:00.000Z',
  });
  const newNews = makeDoc({
    document_id: 'article:en:new-news', source_id: 'new-news', translation_group_id: 'article:new-news',
    url: 'https://dmdwarrior.com/new-news/', title: 'Duchenne news new', description: 'Duchenne news update.',
    modified_at: '2026-12-20T00:00:00.000Z',
  });
  const engine = buildEngine([oldNews, newNews]);
  const res = await engine.search('latest Duchenne news and updates', { locale: 'en' });
  assert.equal(res.status, 'ok');
  assert.deepEqual(res.results.map((r) => r.id), ['article:en:new-news', 'article:en:old-news']);
});

test('question restatement and CTA/footer sentences are never selected as answer passages', () => {
  const text = [
    'Can children with DMD be circumcised?',
    'Support DMDWarrior by donating today.',
    'Circumcision is generally possible when appropriate medical precautions are taken.',
  ].join(' ');
  const focus = analyzeQueryFocus('Can DMD patients be circumcised?', 'en', ['circumcised']);
  const passage = selectAnswerPassage([text], focus, { locale: 'en', fallbackTokens: ['circumcised'] });
  assert.equal(passage, 'Circumcision is generally possible when appropriate medical precautions are taken.');
  assert.ok(text.includes(passage));
});

test('medical-context excerpts require qualifier/context cues and direct to source otherwise', () => {
  assert.equal(detectMedicalContextQuery('Can DMD patients be circumcised?'), true);
  assert.equal(detectMedicalContextQuery('What are corticosteroids in DMD?'), true);
  const focus = analyzeQueryFocus('Can DMD patients be circumcised?', 'en', ['circumcised']);
  const unsafeOnly = 'Yes, circumcision is safe.';
  assert.equal(selectAnswerPassage([unsafeOnly], focus, { locale: 'en', medicalContext: true, fallbackTokens: ['circumcised'] }), null);
  const qualified = 'Circumcision is generally possible and can be performed safely when appropriate medical precautions are taken.';
  assert.equal(selectAnswerPassage([qualified], focus, { locale: 'en', medicalContext: true, fallbackTokens: ['circumcised'] }), qualified);
});

test('each engine instance reads only its own snapshot excerpts (hot-reload isolation)', async () => {
  const doc = makeDoc({
    document_id: 'article:en:circumcision', source_id: 'circumcision', translation_group_id: 'article:circumcision',
    url: 'https://dmdwarrior.com/circumcision/', title: 'Circumcision in Duchenne', description: 'Circumcision precautions.',
  });
  const oldEngine = buildEngine([doc], {
    excerptsFor: () => 'Old snapshot passage: circumcision requires medical precautions.',
  });
  const newEngine = buildEngine([doc], {
    excerptsFor: () => 'New snapshot passage: circumcision requires specialist precautions.',
  });
  const [oldRes, newRes] = await Promise.all([
    oldEngine.search('DMD circumcision precautions', { locale: 'en' }),
    newEngine.search('DMD circumcision precautions', { locale: 'en' }),
  ]);
  assert.match(oldRes.results[0].excerpt, /^Old snapshot passage:/);
  assert.match(newRes.results[0].excerpt, /^New snapshot passage:/);
});

test('medical-context excerpts reject weak conditionals, bullets, meta pages and definition-only passages', () => {
  const focus = analyzeQueryFocus('Can DMD patients be circumcised?', 'en', ['circumcised']);
  const weak = 'If needed, circumcision can be done safely.';
  assert.equal(selectAnswerPassage([weak], focus, { locale: 'en', medicalContext: true, fallbackTokens: ['circumcised'] }), null);
  const bullet = '• Families can discuss circumcision with a specialist.';
  assert.equal(selectAnswerPassage([bullet], focus, { locale: 'en', medicalContext: true, fallbackTokens: ['circumcised'] }), null);
  const meta = 'This article provides a guide about circumcision and specialist care.';
  assert.equal(selectAnswerPassage([meta], focus, { locale: 'en', medicalContext: true, fallbackTokens: ['circumcised'] }), null);
  const defFocus = analyzeQueryFocus('What are corticosteroids in DMD?', 'en', ['corticosteroids']);
  const bareDef = 'Corticosteroids are medicines that reduce inflammation.';
  assert.equal(selectAnswerPassage([bareDef], defFocus, {
    locale: 'en', medicalContext: true, definitionQuery: true, fallbackTokens: ['corticosteroids'],
  }), null);
});

test('multilingual sentence boundaries and dictionary dose-term definitions produce safe excerpts', () => {
  assert.deepEqual(
    splitCompleteSentences('पहला वाक्य। दूसरा वाक्य? तीसरा वाक्य॥'),
    ['पहला वाक्य।', 'दूसरा वाक्य?', 'तीसरा वाक्य॥'],
  );
  assert.equal(detectMedicalContextQuery('What is Multiple Ascending Dose?'), true);
  assert.equal(detectNonDosingMedicalContextQuery('What is Multiple Ascending Dose?'), false);
  assert.equal(detectNonDosingMedicalContextQuery('What are corticosteroids in DMD?'), true);

  const focus = analyzeQueryFocus('What is Multiple Ascending Dose?', 'en', []);
  const passage = selectAnswerPassage([
    `${'Multiple Ascending Dose (MAD) definition '.repeat(8)}is a complete but overlong sentence.`,
    'Some MAD protocols also allow dose increases within individual participants.',
  ], focus, {
    locale: 'en',
    medicalContext: detectNonDosingMedicalContextQuery('What is Multiple Ascending Dose?'),
    definitionQuery: true,
    fallbackTokens: focus.focusTokens,
  });
  assert.equal(passage, 'Some MAD protocols also allow dose increases within individual participants.');
});

test('generic patient-story listings keep every story and keyword listings may keep tied direct sources', async () => {
  const storyA = makeDoc({
    document_id: 'article:en:patient-stories-aziz', source_id: 'patient-stories-aziz',
    translation_group_id: 'article:patient-stories-aziz', url: 'https://dmdwarrior.com/story-aziz/',
    title: 'Patient stories: Aziz DMD', description: 'A DMD family story.',
  });
  const storyB = makeDoc({
    document_id: 'article:en:patient-stories-mark', source_id: 'patient-stories-mark',
    translation_group_id: 'article:patient-stories-mark', url: 'https://dmdwarrior.com/story-mark/',
    title: 'Patient stories: Mark DMD', description: 'A DMD family story.',
  });
  const ex1 = makeDoc({
    document_id: 'article:en:exon-skipping-guide', source_id: 'exon-skipping-guide',
    translation_group_id: 'article:exon-skipping-guide', url: 'https://dmdwarrior.com/exon-skipping-guide/',
    title: 'Exon skipping guide', description: 'Exon skipping overview.',
  });
  const ex2 = makeDoc({
    document_id: 'article:en:exon-skipping-therapies', source_id: 'exon-skipping-therapies',
    translation_group_id: 'article:exon-skipping-therapies', url: 'https://dmdwarrior.com/exon-skipping-therapies/',
    title: 'Exon skipping therapies', description: 'Exon skipping therapies overview.',
  });
  const dict = makeDoc({
    document_id: 'dictionary:en:exon-skipping', source_type: 'dictionary', source_id: 'exon-skipping',
    translation_group_id: 'dictionary:exon-skipping', url: 'https://dmdwarrior.com/dictionary/exon-skipping/',
    title: 'What does Exon Skipping mean in Duchenne (DMD)?', description: 'Exon skipping definition.',
  });
  const engine = buildEngine([storyA, storyB, ex1, ex2, dict]);
  const stories = await engine.search('DMD patient stories', { locale: 'en', limit: 5 });
  assert.deepEqual(
    stories.results.map((r) => r.id).sort(),
    ['article:en:patient-stories-aziz', 'article:en:patient-stories-mark'],
  );
  const keyword = await engine.search('exon skipping', { locale: 'en', limit: 5 });
  assert.ok(keyword.results.length >= 2);
  const question = await engine.search('What is exon skipping?', { locale: 'en', limit: 5 });
  assert.equal(question.results.length, 1);
});
