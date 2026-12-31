import test from 'node:test';
import assert from 'node:assert/strict';
import { SearchEngine } from '../../src/search/engine.js';
import { buildLexicalIndex } from '../../src/search/lexical-index.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../../src/model/embedder.js';

const DIM = E5_DIMENSIONS;

function makeDoc(overrides) {
  return {
    document_id: 'article:tr:demo', source_type: 'article', source_id: 'demo', locale: 'tr',
    translation_group_id: 'article:demo', url: 'https://dmdwarrior.com/tr/demo/', title: 'Demo', description: 'Demo description.',
    published_at: null, modified_at: null, nct_ids: [], tags: [], content_hash: 'h', status: 'published',
    index_version: 'v1', exon_numbers: [], alias_groups: [], chunk_start: 0, chunk_count: 1,
    last_verified_at: '2026-12-30T00:00:00.000Z', ...overrides,
  };
}

function constantVector() {
  const v = new Float32Array(DIM);
  v[0] = 1;
  return v;
}

function buildEngine(docs, { embedder = { async embedQueries(texts) { return texts.map(constantVector); } }, options = {}, excerptsFor = null } = {}) {
  const normalizedDocs = docs.map((d, i) => ({ ...d, chunk_start: i, chunk_count: 1 }));
  const chunkTexts = normalizedDocs.map((d) => d.chunk_text ?? `${d.title} ${d.description}`);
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
      const buf = Buffer.from(excerptsFor(d) ?? '', 'utf8');
      offsets.push([cursor, buf.length]);
      buffers.push(buf);
      cursor += buf.length;
    }
    excerpts = { offsets, buffer: Buffer.concat(buffers) };
  }
  return new SearchEngine({ manifest, documents: normalizedDocs, chunks, vectors, lexical, excerpts }, {
    embedder,
    options: {
      semanticMin: 0.5, semanticMinByLocale: {}, relativeGap: 0.5,
      lexicalMin: 1, lexicalMinTerms: 1, focusRelativeFloor: 0.9,
      ...options,
    },
  });
}

const trDocs = [
  makeDoc({
    document_id: 'article:tr:learning', source_id: 'learning-disabilities-in-duchenne-muscular-dystrophy',
    translation_group_id: 'article:learning', url: 'https://dmdwarrior.com/tr/learning-disabilities-in-duchenne-muscular-dystrophy/',
    title: 'Duchenne Kas Distrofisinde Öğrenme Güçlükleri: Okuma ve Yazma',
    description: 'Öğrenme güçlüğü, disleksi ve disgrafi hakkında kapsamlı rehber.',
  }),
  makeDoc({
    document_id: 'article:tr:swallowing', source_id: 'swallowing-difficulty-dysphagia-in-duchenne-muscular-dystrophy',
    translation_group_id: 'article:swallowing', url: 'https://dmdwarrior.com/tr/swallowing-difficulty-dysphagia-in-duchenne-muscular-dystrophy/',
    title: 'Duchenne Musküler Distrofisinde Yutma ve Solunum Sorunları',
    description: 'Yutma güçlüğü (disfaji) ve solunum sorunları hakkında bilgi.',
  }),
  makeDoc({
    document_id: 'article:tr:speech', source_id: 'speech-difficulty-in-duchenne-muscular-dystrophy',
    translation_group_id: 'article:speech', url: 'https://dmdwarrior.com/tr/speech-difficulty-in-duchenne-muscular-dystrophy/',
    title: 'Duchenne’da Konuşma Güçlükleri ve Dil Gelişimi',
    description: 'Konuşma güçlüğü ve dil gelişimi hakkında bilgi.',
  }),
  makeDoc({
    document_id: 'article:tr:nutrition', source_id: 'nutrition-in-duchenne',
    translation_group_id: 'article:nutrition', url: 'https://dmdwarrior.com/tr/nutrition-in-duchenne/',
    title: 'Duchenne Kas Distrofisinde Beslenme: En İyi Besinler',
    description: 'Beslenme rehberi ve yemek önerileri.',
  }),
  makeDoc({
    document_id: 'article:tr:constipation', source_id: 'constipation-in-duchenne-muscular-dystrophy',
    translation_group_id: 'article:constipation', url: 'https://dmdwarrior.com/tr/constipation-in-duchenne-muscular-dystrophy/',
    title: 'Duchenne Kas Distrofisinde Kabızlık: 5 Çözüm',
    description: 'Kabızlık gelişimi, belirtileri ve çözümleri.',
  }),
  makeDoc({
    document_id: 'article:tr:anesthesia', source_id: 'dmd-surgery-anesthesia',
    translation_group_id: 'article:anesthesia', url: 'https://dmdwarrior.com/tr/dmd-surgery-anesthesia/',
    title: 'DMD Hastalarında Ameliyat ve Anestezi Hakkında Bilmeniz Gerekenler',
    description: 'Duchenne hastalarında ameliyat ve anestezi riskleri hakkında bilgi.',
  }),
];

test('concept mode ranks the matching Turkish topic first without letting a shared head dominate', async () => {
  const engine = buildEngine(trDocs);
  const learning = await engine.search('öğrenme güçlüğü', { locale: 'tr', limit: 5 });
  assert.equal(learning.status, 'ok');
  assert.equal(learning.results[0].id, 'article:tr:learning');
  assert.equal(learning.results.some((r) => r.id === 'article:tr:swallowing'), false);

  const swallowing = await engine.search('yutma güçlüğü', { locale: 'tr', limit: 5 });
  assert.equal(swallowing.status, 'ok');
  assert.equal(swallowing.results[0].id, 'article:tr:swallowing');
});

test('multi-concept queries keep the best source for every requested family', async () => {
  const engine = buildEngine(trDocs);
  const res = await engine.search('DMD hastalarında öğrenme ve konuşma güçlükleri', { locale: 'tr', limit: 5 });
  assert.equal(res.status, 'ok');
  const ids = res.results.map((r) => r.id);
  assert.ok(ids.includes('article:tr:learning'));
  assert.ok(ids.includes('article:tr:speech'));
  assert.equal(ids.includes('article:tr:swallowing'), false);
});

test('negated concepts do not surface while the positive contrast concept does', async () => {
  const engine = buildEngine(trDocs);
  const res = await engine.search('öğrenme güçlüğü değil yutma güçlüğü', { locale: 'tr', limit: 5 });
  assert.equal(res.status, 'ok');
  assert.deepEqual(res.results.map((r) => r.id), ['article:tr:swallowing']);
});

test('undefined topics stay on the normal hybrid path and still return their matching source', async () => {
  const engine = buildEngine(trDocs);
  const res = await engine.search("DMD'de anestezi riski", { locale: 'tr', limit: 5, debug: true });
  assert.equal(res.status, 'ok');
  assert.equal(res.results[0].id, 'article:tr:anesthesia');
  assert.equal(res._debug.conceptMode, false);
});

test('concept lexical fallback works safely without an embedder', async () => {
  const engine = buildEngine(trDocs, { embedder: null });
  const res = await engine.search('öğrenme güçlüğü', { locale: 'tr', limit: 5 });
  assert.equal(res.status, 'ok');
  assert.equal(res.mode, 'lexical');
  assert.equal(res.results[0].id, 'article:tr:learning');
});

test('canonical concept vector cache is bounded, model-keyed and never stores raw queries', async () => {
  const calls = [];
  const vector = () => {
    const v = new Float32Array(DIM);
    v[1] = 1;
    return v;
  };
  const embedder = {
    modelId: 'test-model',
    async embedQueries(texts) { calls.push(...texts); return texts.map(vector); },
  };
  const docs = [makeDoc({
    document_id: 'article:en:learning', source_id: 'learning-disabilities-in-duchenne-muscular-dystrophy',
    locale: 'en', translation_group_id: 'article:learning', url: 'https://dmdwarrior.com/learning-disabilities/',
    title: 'Learning Disabilities in Duchenne Muscular Dystrophy',
    description: 'Learning difficulties, dyslexia and dysgraphia in Duchenne.',
  })];
  const engine = buildEngine(docs, { embedder, options: { conceptVectorCacheMax: 2 } });
  const query = 'my child struggles with learning';

  const first = await engine.search(query, { locale: 'en', limit: 5 });
  assert.equal(first.status, 'ok');
  assert.equal(first.results[0].id, 'article:en:learning');
  const firstKeys = [...engine._conceptVectorCache.keys()];
  assert.ok(firstKeys.length >= 1);
  assert.ok(firstKeys.some((k) => k.includes('learning disabilities')));
  assert.ok(firstKeys.every((k) => !k.includes(query)));

  const beforeSecond = calls.length;
  await engine.search(query, { locale: 'en', limit: 5 });
  assert.equal(calls.length - beforeSecond, 1, 'canonical concept vector is served from cache');

  embedder.modelId = 'other-model';
  await engine._conceptVectorsFor(['learning disabilities'], 'en');
  assert.equal(engine.conceptCacheStats().modelKey, 'other-model:384');
  assert.equal(engine.conceptCacheStats().size, 1);

  await engine._conceptVectorsFor(['learning disabilities', 'learning difficulties', 'dyslexia'], 'en');
  assert.ok(engine.conceptCacheStats().size <= 2);
  assert.equal(engine.conceptCacheStats().max, 2);
});

test('single-concept queries accept body-text evidence while multi-concept queries require title/description evidence per family', async () => {
  const learning = makeDoc({
    document_id: 'article:en:learning', source_id: 'learning-disabilities-in-duchenne-muscular-dystrophy',
    locale: 'en', translation_group_id: 'article:en:learning', url: 'https://dmdwarrior.com/learning-disabilities/',
    title: 'Learning Disabilities in Duchenne Muscular Dystrophy',
    description: 'Learning difficulties, dyslexia and dysgraphia in Duchenne.',
  });
  const walkingChunkOnly = makeDoc({
    document_id: 'article:en:signs', source_id: 'signs-of-duchenne-muscular-dystrophy',
    locale: 'en', translation_group_id: 'article:en:signs', url: 'https://dmdwarrior.com/signs-of-dmd/',
    title: 'Signs of Duchenne Muscular Dystrophy', description: 'Early signs to watch for.',
    chunk_text: 'Early signs include difficulty walking, running, or climbing stairs.',
  });
  const engine = buildEngine([learning, walkingChunkOnly], {
    options: { semanticMin: 0 },
    excerptsFor: (d) => d.chunk_text ?? `${d.title} ${d.description}`,
  });
  const walking = await engine.search('walking difficulty', { locale: 'en', limit: 5 });
  assert.equal(walking.status, 'ok');
  assert.ok(walking.results.some((r) => r.id === 'article:en:signs'));
  const multi = await engine.search('learning difficulties and walking difficulty', { locale: 'en', limit: 5 });
  assert.ok(multi.results.some((r) => r.id === 'article:en:learning'));
  assert.equal(multi.results.some((r) => r.id === 'article:en:signs'), false);
});
