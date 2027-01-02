import test from 'node:test';
import assert from 'node:assert/strict';
import { SearchEngine } from '../../src/search/engine.js';
import { buildLexicalIndex } from '../../src/search/lexical-index.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../../src/model/embedder.js';
import { analyzeQueryContext, evaluateDocumentContext } from '../../src/search/context-match.js';

const DIM = E5_DIMENSIONS;

function makeDoc(overrides) {
  return {
    document_id: 'article:en:demo', source_type: 'article', source_id: 'demo', locale: 'en',
    translation_group_id: 'article:demo', url: 'https://dmdwarrior.com/demo/', title: 'Demo',
    description: 'Demo description.', published_at: null, modified_at: null, nct_ids: [], tags: [],
    content_hash: 'hash', status: 'published', index_version: 'v1', exon_numbers: [], alias_groups: [],
    ...overrides,
  };
}

function buildEngine(docs, chunksByDoc) {
  let cursor = 0;
  const normalized = docs.map((d) => {
    const texts = chunksByDoc[d.document_id] || [d.description || d.title];
    const doc = { ...d, chunk_start: cursor, chunk_count: texts.length };
    cursor += texts.length;
    return doc;
  });
  const chunks = [];
  const parts = [];
  const offsets = [];
  let byteCursor = 0;
  for (const doc of normalized) {
    const texts = chunksByDoc[doc.document_id] || [doc.description || doc.title];
    for (let i = 0; i < texts.length; i++) {
      chunks.push({
        chunk_id: `${doc.document_id}#${i + 1}`, document_id: doc.document_id, position: i,
        text: texts[i], text_hash: `h-${doc.document_id}-${i}`, embedding_model: `${E5_MODEL_ID}@q8`,
      });
      const buf = Buffer.from(texts[i], 'utf8');
      offsets.push([byteCursor, buf.length]);
      parts.push(buf);
      byteCursor += buf.length;
    }
  }
  const lexical = buildLexicalIndex({ documents: normalized, chunks });
  const vectors = new Float32Array(chunks.length * DIM);
  for (let i = 0; i < chunks.length; i++) vectors[i * DIM] = 1;
  const manifest = {
    snapshot_schema: 1, index_version: 'v1', embedding_model: E5_MODEL_ID, embedding_dtype: 'q8',
    embedding_dim: DIM, doc_count: normalized.length, chunk_count: chunks.length,
  };
  const embedder = { async embedQueries(texts) { return texts.map(() => { const v = new Float32Array(DIM); v[0] = 1; return v; }); } };
  const excerpts = { offsets, buffer: Buffer.concat(parts) };
  return new SearchEngine({ manifest, documents: normalized, chunks, vectors, lexical, excerpts }, {
    embedder,
    options: { semanticMin: 0.5, semanticMinByLocale: {}, relativeGap: 0.5, lexicalMin: 0.1, lexicalMinTerms: 1, rerankScanLimit: 60 },
  });
}

test('long multi-chunk articles do not win by chunk count and tail content is retrievable', async () => {
  const longId = 'article:en:long-tail-article';
  const shortId = 'article:en:short-direct-ema';
  const docs = [
    makeDoc({
      document_id: 'dictionary:en:vamorolone', source_type: 'dictionary', source_id: 'vamorolone',
      translation_group_id: 'dictionary:vamorolone', url: 'https://dmdwarrior.com/duchenne-dictionary/vamorolone',
      title: 'What does Vamorolone mean in Duchenne (DMD)?',
      description: 'Vamorolone is a corticosteroid used to treat Duchenne muscular dystrophy; marketed as AGAMREE.',
      term: { name: 'Vamorolone', definition: 'Vamorolone is a corticosteroid used to treat Duchenne muscular dystrophy.' },
    }),
    makeDoc({
      document_id: longId, source_id: 'long-tail-article', translation_group_id: 'article:long-tail-article',
      url: 'https://dmdwarrior.com/long-tail-article/',
      title: 'What is Agamree (vamorolone)? What is Agamree Used For?',
      description: 'What is Agamree, one of the treatment options for Duchenne Muscular Dystrophy?',
    }),
    makeDoc({
      document_id: shortId, source_id: 'short-direct-ema', translation_group_id: 'article:short-direct-ema',
      url: 'https://dmdwarrior.com/short-direct-ema/',
      title: 'AGAMREE EMA approval in Duchenne muscular dystrophy',
      description: 'The European Medicines Agency (EMA) has authorized AGAMREE (vamorolone) for Duchenne muscular dystrophy.',
    }),
  ];
  const filler = Array.from({ length: 24 }, (_, i) => `Early section paragraph ${i + 1} about general Duchenne care and daily management.`);
  const tailChunk = [
    'The Food and Drug Administration (FDA) in the United States, the European Medicines Agency (EMA) in the European Union, the Medicines and Healthcare Products Regulatory Agency (MHRA) in the United Kingdom, Scotland and China’s NMPA have all authorized AGAMREE for the treatment of DMD.',
    'The final section contains the unique tailonlybiomarker sentence for AGAMREE.',
  ].join(' ');
  const chunks = {
    'dictionary:en:vamorolone': [
      'Vamorolone (marketed as AGAMREE) is a modified corticosteroid used to treat Duchenne muscular dystrophy.',
    ],
    [longId]: [...filler, tailChunk],
    [shortId]: ['The European Medicines Agency (EMA) has authorized AGAMREE (vamorolone) for Duchenne muscular dystrophy.'],
  };
  const engine = buildEngine(docs, chunks);

  const tailQuery = await engine.search('tailonlybiomarker', { locale: 'en', limit: 5 });
  assert.equal(tailQuery.status, 'ok');
  assert.equal(tailQuery.results[0]?.id, longId, 'content only present in the last 1/26th chunks is indexed and retrievable');

  const contextQuery = await engine.search('AGAMREE EMA approval', { locale: 'en', limit: 5 });
  assert.equal(contextQuery.status, 'ok');
  assert.equal(contextQuery.results[0]?.id, shortId, 'direct short primary source outranks long article chunk count');
  assert.equal(new Set(contextQuery.results.map((r) => r.id)).size, contextQuery.results.length, 'document-level deduplication');
  assert.ok(contextQuery.results.length <= 5);
  // The tail context sentence in the long article is independently recognized
  // (last chunk, >240 code points) without inflating its result-card count.
  const longContext = evaluateDocumentContext({
    doc: docs.find((d) => d.document_id === longId),
    chunkTexts: chunks[longId],
    queryContext: analyzeQueryContext('AGAMREE EMA approval', 'en'),
    aliases: ['AGAMREE', 'Vamorolone'],
    locale: 'en',
  });
  assert.equal(longContext.ok, true, 'coordinated EMA authorization sentence in the final chunk is matched');
});
