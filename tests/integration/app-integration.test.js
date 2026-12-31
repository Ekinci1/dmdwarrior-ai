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

const URLS = {
  dict: 'https://dmdwarrior.com/duchenne-dictionary/exon-skipping',
  article: 'https://dmdwarrior.com/exon-skipping-explained',
  tool: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/exon-44-deletion',
  trial: 'https://dmdwarrior.com/clinical-trials/wve-n531-forward-53-phase-1b-2',
  rel1: 'https://dmdwarrior.com/what-is-exon-deletion-in-duchenne-muscular-dystrophy-dmd',
  rel2: 'https://dmdwarrior.com/what-is-exon-skipping-and-how-does-it-work',
  rel3: 'https://dmdwarrior.com/mutations-amenable-to-exon-45-skipping',
  rel4: 'https://dmdwarrior.com/exon-44-deletion-guide',
};

const DOCUMENTS = [
  doc({
    document_id: 'dictionary:en:exon-skipping', source_type: 'dictionary', source_id: 'exon-skipping', locale: 'en',
    url: URLS.dict, title: 'What does Exon Skipping mean?', description: 'Exon skipping restores the reading frame.',
    term: { name: 'Exon Skipping', definition: 'Exon skipping restores the reading frame.' },
  }),
  doc({
    document_id: 'article:en:exon-skipping-explained', source_type: 'article', source_id: 'exon-skipping-explained', locale: 'en',
    url: URLS.article, title: 'Exon skipping explained', description: 'An article about exon skipping.',
  }),
  doc({
    document_id: 'tool:en:exon-44-deletion', source_type: 'tool', source_id: 'exon-44-deletion', locale: 'en',
    url: URLS.tool, title: 'Exon 44 Deletion Tool', description: 'Check exon 44 deletion.',
    exon_numbers: [44],
    tool: {
      name: 'Duchenne Exon Deletion Tool',
      description: 'Check a deletion against the reading-frame rule.',
      applicationCategory: 'HealthApplication',
      relatedLinks: [URLS.rel1, URLS.rel2, URLS.rel3, URLS.rel4, 'https://evil.example/not-dmdwarrior'],
    },
  }),
  doc({
    document_id: 'article:en:exon-44-deletion-guide', source_type: 'article', source_id: 'exon-44-deletion-guide', locale: 'en',
    url: URLS.rel4, title: 'Exon 44 deletion guide', description: 'Guide to exon 44 deletion.', exon_numbers: [44],
  }),
  doc({
    document_id: 'clinical_trial:en:wve-n531', source_type: 'clinical_trial', source_id: 'wve-n531', locale: 'en',
    url: URLS.trial, title: 'WVE-N531 FORWARD-53 Trial', description: 'WVE-N531 trial.',
    nct_ids: ['NCT04906460'], exon_numbers: [53], alias_groups: ['wve-n531'],
    modified_at: '2026-12-17T00:00:00.000Z', published_at: '2026-07-03T00:00:00.000Z',
    trial: {
      studyTitle: 'An Open-label Phase 1b/2 Study of WVE-N531',
      sponsor: 'Wave Life Sciences',
      status: 'ActiveNotRecruiting',
      statusUrl: 'https://schema.org/ActiveNotRecruiting',
      nctIds: ['NCT04906460'],
    },
    app_contract: { adapter: 'clinical_trial', ok: true, issues: [] },
  }),
  doc({
    document_id: 'article:en:what-is-exon-deletion-in-duchenne-muscular-dystrophy-dmd', source_type: 'article', locale: 'en',
    source_id: 'what-is-exon-deletion-in-duchenne-muscular-dystrophy-dmd', url: URLS.rel1,
    title: 'What is exon deletion in DMD?', description: 'Exon deletion overview.',
  }),
  doc({
    document_id: 'article:en:what-is-exon-skipping-and-how-does-it-work', source_type: 'article', locale: 'en',
    source_id: 'what-is-exon-skipping-and-how-does-it-work', url: URLS.rel2,
    title: 'What is exon skipping and how does it work?', description: 'Exon skipping overview.',
  }),
  doc({
    document_id: 'article:en:mutations-amenable-to-exon-45-skipping', source_type: 'article', locale: 'en',
    source_id: 'mutations-amenable-to-exon-45-skipping', url: URLS.rel3,
    title: 'Mutations amenable to exon 45 skipping', description: 'Exon 45 overview.',
  }),
];

// Hybrid relevance for general queries: dictionary (.995) just below article (.999)
// so the definition boost has to decide the order.
const VECTORS_BY_DOC = {
  'dictionary:en:exon-skipping': [0.995, 0.0999, 0, 0],
  'article:en:exon-skipping-explained': [0.999, 0.0447, 0, 0],
  'tool:en:exon-44-deletion': [0.995, 0.0999, 0, 0],
  'article:en:exon-44-deletion-guide': [0.999, 0.0447, 0, 0],
  'clinical_trial:en:wve-n531': [0.9, 0.4359, 0, 0],
  'article:en:what-is-exon-deletion-in-duchenne-muscular-dystrophy-dmd': [0.4, 0.9165, 0, 0],
  'article:en:what-is-exon-skipping-and-how-does-it-work': [0.4, 0.9165, 0, 0],
  'article:en:mutations-amenable-to-exon-45-skipping': [0.4, 0.9165, 0, 0],
};

// One chunk per document, in document order.
const CHUNKS = DOCUMENTS.map((d, i) => ({
  chunk_id: `c${i}`,
  document_id: d.document_id,
  position: 0,
  text: `${d.title} ${d.description}`.toLowerCase(),
  text_hash: `h${i}`,
  vector_offset: i * DIM,
  embedding_model: 'test@test',
}));

const VECTORS = new Float32Array(DOCUMENTS.flatMap((d) => VECTORS_BY_DOC[d.document_id]));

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
  fusion: 'weighted',
  lexicalBoostAlpha: 0,
  semanticMin: 0.9,
  semanticMinByLocale: { en: 0.9 },
  relativeGap: 0.55,
  maxRelatedLinks: 3,
};

const embedder = { async embedQueries(texts) { return texts.map(() => [1, 0, 0, 0]); } };
const engine = new SearchEngine(SNAPSHOT, { embedder, options: OPTIONS });

test('NCT query returns the matching trial with published structured metadata only', async () => {
  const r = await engine.search('NCT04906460', { locale: 'en' });
  assert.equal(r.status, 'ok');
  assert.equal(r.results[0].type, 'clinical_trial');
  assert.equal(r.results[0].url, URLS.trial);
  assert.deepEqual(r.results[0].nctIds, ['NCT04906460']);
  assert.equal(r.results[0].updatedAt, '2026-12-17T00:00:00.000Z');
  assert.deepEqual(r.results[0].trial, {
    studyTitle: 'An Open-label Phase 1b/2 Study of WVE-N531',
    sponsor: 'Wave Life Sciences',
    status: 'ActiveNotRecruiting',
    statusUrl: 'https://schema.org/ActiveNotRecruiting',
  });
  // No internal scoring fields leak into public results.
  assert.equal(r.results[0].score, undefined);
  assert.equal(r.results[0].app_contract, undefined);
});

test('definition queries prefer the dictionary term; other app metadata stays absent', async () => {
  const r = await engine.search('what is exon skipping', { locale: 'en' });
  assert.equal(r.status, 'ok');
  assert.equal(r.results[0].id, 'dictionary:en:exon-skipping');
  assert.equal(r.results[0].termName, 'Exon Skipping');
  assert.equal(r.results[0].trial, undefined);
  assert.equal(r.results[0].relatedLinks, undefined);
  // Phase 9 relevance: definition intent hard-filters to the Duchenne Dictionary.
  assert.ok(r.results.every((x) => x.type === 'dictionary' && x.id !== 'article:en:exon-skipping-explained'));
});

test('exon deletion queries prefer the exon tool and attach verified related links', async () => {
  const r = await engine.search('exon 44 deletion', { locale: 'en' });
  assert.equal(r.status, 'ok');
  assert.equal(r.results[0].type, 'tool');
  assert.equal(r.results[0].id, 'tool:en:exon-44-deletion');
  assert.equal(r.results[0].termName, undefined);
  assert.equal(r.results[0].relatedLinks.length, 3, 'related links are capped at maxRelatedLinks');
  for (const link of r.results[0].relatedLinks) {
    assert.ok(Object.values(URLS).includes(link.url), `only verified in-snapshot links: ${link.url}`);
    assert.ok(link.title && link.type);
    assert.equal(link.url.startsWith('https://dmdwarrior.com/'), true);
  }
  assert.deepEqual(r.results[0].relatedLinks.map((l) => l.url), [URLS.rel1, URLS.rel2, URLS.rel3]);
});

test('app metadata from other source types never leaks into unrelated results', async () => {
  // Exon deletion intent is hard-filtered to the Exon Deletion Tool.
  const toolOnly = await engine.search('exon 44 deletion', { locale: 'en' });
  assert.equal(toolOnly.status, 'ok');
  assert.ok(toolOnly.results.every((x) => x.type === 'tool'));
  // A general (non-filtered) query still returns mixed sources without leaking metadata.
  const r = await engine.search('exon skipping', { locale: 'en' });
  const article = r.results.find((x) => x.id === 'article:en:exon-skipping-explained');
  assert.ok(article);
  assert.equal(article.relatedLinks, undefined);
  assert.equal(article.trial, undefined);
  assert.equal(article.termName, undefined);
});

test('app results lacking the requested locale use explicit labeled English fallback', async () => {
  const e = new SearchEngine(SNAPSHOT, { embedder, options: OPTIONS });
  const r = await e.search('exon 44 deletion', { locale: 'tr' });
  assert.equal(r.status, 'ok');
  assert.equal(r.results[0].locale, 'en');
  assert.equal(r.results[0].isLanguageFallback, true);
  assert.equal(r.results[0].id, 'tool:en:exon-44-deletion');
  assert.equal(r.results[0].relatedLinks.length, 3);
  // The same English tool stays non-fallback for English requests.
  const en = await e.search('exon 44 deletion', { locale: 'en' });
  assert.equal(en.results[0].isLanguageFallback, false);
});

test('records with missing or failed app contracts remain searchable', async () => {
  const minimal = {
    ...SNAPSHOT,
    documents: DOCUMENTS.map((d) => {
      if (d.document_id !== 'clinical_trial:en:wve-n531') return d;
      const { trial, app_contract, ...rest } = d;
      void trial; void app_contract;
      return { ...rest, app_contract: { adapter: 'clinical_trial', ok: false, issues: ['missing_medical_study_jsonld'] } };
    }),
  };
  const e = new SearchEngine(minimal, { embedder, options: OPTIONS });
  const r = await e.search('NCT04906460', { locale: 'en' });
  assert.equal(r.status, 'ok');
  assert.equal(r.results[0].id, 'clinical_trial:en:wve-n531');
  assert.equal(r.results[0].trial, undefined);
});
