import test from 'node:test';
import assert from 'node:assert/strict';
import { SearchEngine, verifiedDocDateMs } from '../../src/search/engine.js';
import { buildLexicalIndex } from '../../src/search/lexical-index.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../../src/model/embedder.js';

const DIM = E5_DIMENSIONS;

function doc(overrides) {
  return {
    document_id: 'article:en:demo', source_type: 'article', source_id: 'demo', locale: 'en',
    translation_group_id: 'article:demo', url: 'https://dmdwarrior.com/demo/', title: 'Demo', description: 'Demo description.',
    published_at: null, modified_at: null, nct_ids: [], tags: [], content_hash: 'h', status: 'published',
    index_version: 'v1', exon_numbers: [], alias_groups: [], chunk_start: 0, chunk_count: 1,
    last_verified_at: '2026-12-30T00:00:00.000Z',
    ...overrides,
  };
}

function buildEngine(documents, options = {}) {
  const docs = documents.map((d, i) => ({ ...d, chunk_start: i, chunk_count: 1 }));
  const chunks = docs.map((d, i) => ({
    chunk_id: `${d.document_id}#1`, document_id: d.document_id, position: 0,
    text: `${d.title} ${d.description}`, text_hash: `h${i}`, vector_offset: i * DIM, embedding_model: 'test',
  }));
  const lexical = buildLexicalIndex({ documents: docs, chunks });
  const manifest = { snapshot_schema: 1, index_version: 'v1', embedding_model: E5_MODEL_ID, embedding_dtype: 'q8', embedding_dim: DIM, doc_count: docs.length, chunk_count: chunks.length };
  const vectors = new Float32Array(docs.length * DIM);
  for (let i = 0; i < docs.length; i++) vectors[i * DIM] = 1;
  const embedder = { async embedQueries(texts) { return texts.map(() => { const v = new Float32Array(DIM); v[0] = 1; return v; }); } };
  return new SearchEngine({ manifest, documents: docs, chunks, vectors, lexical }, {
    embedder,
    options: { semanticMin: 0.5, semanticMinByLocale: {}, relativeGap: 0, lexicalMin: 1, lexicalMinTerms: 1, ...options },
  });
}

function trialDoc(id, country, status, date, title) {
  return doc({
    document_id: `clinical_trial:en:${id}`, source_type: 'clinical_trial', source_id: id,
    translation_group_id: `clinical_trial:${id}`, url: `https://dmdwarrior.com/clinical-trials/${id}/`,
    title, description: `Clinical trial in ${country} for Duchenne muscular dystrophy.`,
    modified_at: date, published_at: '2026-01-01T00:00:00.000Z',
    trial: { studyTitle: title, sponsor: 'Demo Sponsor', status, statusUrl: `https://schema.org/${status}`, nctIds: [], countries: [country] },
  });
}

test('country clinical-trial queries hard-filter verified trial locations and sort newest first', async () => {
  const docs = [
    trialDoc('tr-new', 'TR', 'Recruiting', '2026-12-17', 'Turkey Duchenne Trial New'),
    trialDoc('tr-old', 'TR', 'ActiveNotRecruiting', '2026-12-10', 'Turkey Duchenne Trial Old'),
    trialDoc('us-newer', 'US', 'Recruiting', '2026-12-23', 'United States Duchenne Trial'),
    trialDoc('tr-legacy', 'TR', 'Recruiting', '2026-12-20', 'Turkey Legacy Trial No Locations'),
    doc({ document_id: 'article:en:turkey-news', source_id: 'turkey-news', title: 'Turkey Duchenne news', description: 'Duchenne clinical trials in Turkey news.', modified_at: '2026-12-24T00:00:00.000Z' }),
  ];
  delete docs[3].trial.countries;
  const engine = buildEngine(docs);

  const tr = await engine.search('Duchenne clinical trials in Turkey', { locale: 'en' });
  assert.equal(tr.status, 'ok');
  assert.deepEqual(tr.results.map((r) => r.id), ['clinical_trial:en:tr-new', 'clinical_trial:en:tr-old']);
  assert.equal(tr.results[0].updatedAt, '2026-12-17');
  assert.ok(tr.results.every((r) => r.type === 'clinical_trial'));

  const recruiting = await engine.search('recruiting Duchenne clinical trials in Turkey', { locale: 'en' });
  assert.equal(recruiting.status, 'ok');
  assert.deepEqual(recruiting.results.map((r) => r.id), ['clinical_trial:en:tr-new']);

  const absent = await engine.search('Duchenne clinical trials in Brazil', { locale: 'en' });
  assert.equal(absent.status, 'no_results');
  assert.deepEqual(absent.results, []);
});

test('verified chronology uses source dates only; undated results follow dated results; ties keep relevance order', async () => {
  const docs = [
    doc({ document_id: 'article:en:newer', source_id: 'newer', title: 'Duchenne DMD new', description: 'Duchenne DMD update.', modified_at: '2026-12-20T00:00:00.000Z' }),
    doc({ document_id: 'article:en:older', source_id: 'older', title: 'Duchenne DMD old', description: 'Duchenne DMD update.', modified_at: '2026-12-10T00:00:00.000Z' }),
    doc({ document_id: 'article:en:undated', source_id: 'undated', title: 'Duchenne DMD undated', description: 'Duchenne DMD update.', last_verified_at: '2026-12-30T00:00:00.000Z' }),
    doc({ document_id: 'article:en:same-date-a', source_id: 'same-date-a', title: 'Duchenne DMD same A', description: 'Duchenne DMD update.', modified_at: '2026-12-20T00:00:00.000Z' }),
  ];
  const engine = buildEngine(docs, { chronologyRelevanceMargin: 1 });
  const r = await engine.search('Duchenne DMD', { locale: 'en' });
  assert.equal(r.status, 'ok');
  const ids = r.results.map((x) => x.id);
  assert.equal(ids[ids.length - 1], 'article:en:undated');
  assert.equal(r.results.at(-1).updatedAt, undefined, 'last_verified_at is never exposed as a publication date');
  const dated = r.results.filter((x) => x.updatedAt);
  for (let i = 1; i < dated.length; i++) assert.ok(Date.parse(dated[i - 1].updatedAt) >= Date.parse(dated[i].updatedAt));
  assert.equal(verifiedDocDateMs({ modified_at: '2026-12-17', published_at: '2026-01-01T00:00:00.000Z' }), Date.parse('2026-12-17'));
  assert.equal(verifiedDocDateMs({ last_verified_at: '2026-12-30T00:00:00.000Z' }), null);
  assert.equal(verifiedDocDateMs({ published_at: 'not-a-date' }), null);
});

test('exact NCT and drug matches stay isolated and are not buried by newer unrelated results', async () => {
  const docs = [
    doc({ document_id: 'clinical_trial:en:wve', source_type: 'clinical_trial', source_id: 'wve', title: 'WVE-N531 FORWARD-53 trial', description: 'WVE-N531 exon 53 trial.', nct_ids: ['NCT04906460'], alias_groups: ['wve-n531'], modified_at: '2024-01-01', trial: { studyTitle: 'WVE', sponsor: 'Wave', status: 'ActiveNotRecruiting', statusUrl: 'https://schema.org/ActiveNotRecruiting', nctIds: ['NCT04906460'], countries: ['US'] } }),
    trialDoc('newer-trial', 'US', 'Recruiting', '2026-12-23', 'Newer Duchenne Trial'),
    doc({ document_id: 'article:en:newer-news', source_id: 'newer-news', title: 'Newer Duchenne news', description: 'WVE-N531 discussion? no', modified_at: '2026-12-24T00:00:00.000Z' }),
  ];
  const engine = buildEngine(docs);
  const nct = await engine.search('NCT04906460', { locale: 'en' });
  assert.equal(nct.status, 'ok');
  assert.deepEqual(nct.results.map((r) => r.id), ['clinical_trial:en:wve']);
  const drug = await engine.search('WVE-N531 gene therapy', { locale: 'en' });
  assert.equal(drug.status, 'ok');
  assert.ok(drug.results.every((r) => r.id === 'clinical_trial:en:wve'));
  assert.equal(drug.results.some((r) => r.id.includes('newer')), false);
});

test('patient story intent keeps only the named person story; generic story queries keep all stories, without metadata leaks', async () => {
  const docs = [
    doc({ document_id: 'article:en:the-story-of-aziz-dmd-warrior-from-turkey', source_id: 'the-story-of-aziz-dmd-warrior-from-turkey', title: 'The Story of Aziz, DMD Warrior from Turkey', description: 'My son Aziz was born in January 2024.', modified_at: '2025-11-03T17:28:18.000Z' }),
    doc({ document_id: 'article:en:the-story-of-mark-penzes-dmd-warrior-from-hungary', source_id: 'the-story-of-mark-penzes-dmd-warrior-from-hungary', title: 'The Story of Mark Penzes, DMD Warrior from Hungary', description: 'A DMD warrior family story.', modified_at: '2025-02-01T08:38:26.000Z' }),
    doc({ document_id: 'article:en:newer-treatment-news', source_id: 'newer-treatment-news', title: 'Newer DMD treatment news', description: 'DMD patient stories in the news.', modified_at: '2026-12-24T00:00:00.000Z' }),
    trialDoc('tr-trial', 'TR', 'Recruiting', '2026-12-23', 'Turkey Duchenne Trial'),
  ];
  const engine = buildEngine(docs);
  const story = await engine.search("Aziz's story", { locale: 'en' });
  assert.equal(story.status, 'ok');
  assert.deepEqual(story.results.map((r) => r.id), ['article:en:the-story-of-aziz-dmd-warrior-from-turkey']);
  assert.ok(story.results.every((r) => r.type === 'article'));
  const mark = await engine.search('Mark Penzes story', { locale: 'en' });
  assert.equal(mark.status, 'ok');
  assert.deepEqual(mark.results.map((r) => r.id), ['article:en:the-story-of-mark-penzes-dmd-warrior-from-hungary']);
  const generic = await engine.search('DMD patient stories', { locale: 'en' });
  assert.equal(generic.status, 'ok');
  assert.deepEqual(generic.results.map((r) => r.id).sort(), [
    'article:en:the-story-of-aziz-dmd-warrior-from-turkey',
    'article:en:the-story-of-mark-penzes-dmd-warrior-from-hungary',
  ]);
  assert.ok(generic.results.every((r) => r.type === 'article'));
  for (const r of generic.results) {
    assert.equal(r.trial, undefined);
    assert.equal(r.score, undefined);
    assert.equal(r.definition, undefined);
  }
});

test('country trial listing is deterministic across locales and statuses are separated', async () => {
  const docs = [];
  for (const locale of ['en', 'tr']) {
    docs.push(
      doc({
        document_id: `clinical_trial:${locale}:trial-recruiting`, source_type: 'clinical_trial', source_id: 'trial-recruiting',
        locale, translation_group_id: 'clinical_trial:trial-recruiting', url: 'https://dmdwarrior.com/clinical-trials/trial-recruiting/',
        title: locale === 'tr' ? 'Türkiye Çalışması A' : 'Turkey Trial A', description: 'Turkey Duchenne trial.',
        modified_at: '2026-12-17', published_at: '2026-01-01T00:00:00.000Z', nct_ids: ['NCT00000002'],
        trial: { studyTitle: 'Trial A', sponsor: 'Demo', status: 'Recruiting', statusUrl: 'https://schema.org/Recruiting', nctIds: ['NCT00000002'], countries: ['TR'] },
      }),
      doc({
        document_id: `clinical_trial:${locale}:trial-invitation`, source_type: 'clinical_trial', source_id: 'trial-invitation',
        locale, translation_group_id: 'clinical_trial:trial-invitation', url: 'https://dmdwarrior.com/clinical-trials/trial-invitation/',
        title: locale === 'tr' ? 'Türkiye Çalışması B' : 'Turkey Trial B', description: 'Turkey Duchenne trial.',
        modified_at: '2026-12-17', published_at: '2026-01-01T00:00:00.000Z', nct_ids: ['NCT00000001'],
        trial: { studyTitle: 'Trial B', sponsor: 'Demo', status: 'EnrollingByInvitation', statusUrl: 'https://schema.org/EnrollingByInvitation', nctIds: ['NCT00000001'], countries: ['TR'] },
      }),
    );
  }
  const engine = buildEngine(docs);
  const en = await engine.search('Duchenne clinical trials in Turkey', { locale: 'en' });
  const tr = await engine.search("Türkiye'deki DMD klinik denemeleri", { locale: 'tr' });
  assert.deepEqual(en.results.map((r) => r.nctIds[0]), ['NCT00000001', 'NCT00000002']);
  assert.deepEqual(tr.results.map((r) => r.nctIds[0]), ['NCT00000001', 'NCT00000002']);

  const recruiting = await engine.search('recruiting Duchenne clinical trials in Turkey', { locale: 'en' });
  assert.deepEqual(recruiting.results.map((r) => r.nctIds[0]), ['NCT00000002']);
  assert.equal(recruiting.results[0].trial.status, 'Recruiting');
  const invitation = await engine.search('Duchenne trials enrolling by invitation in Turkey', { locale: 'en' });
  assert.deepEqual(invitation.results.map((r) => r.nctIds[0]), ['NCT00000001']);
  assert.equal(invitation.results[0].trial.status, 'EnrollingByInvitation');
  const accepting = await engine.search('DMD trial centers accepting patients in Turkey', { locale: 'en' });
  assert.deepEqual(accepting.results.map((r) => r.nctIds[0]), ['NCT00000002']);
  assert.ok(accepting.results.every((r) => r.trial.status === 'Recruiting'));
});

test('trial public results never expose internal verified countries metadata', async () => {
  const engine = buildEngine([trialDoc('tr-new', 'TR', 'Recruiting', '2026-12-17', 'Turkey Duchenne Trial')]);
  const r = await engine.search('Duchenne clinical trials in Turkey', { locale: 'en' });
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.results[0].trial, {
    studyTitle: 'Turkey Duchenne Trial', sponsor: 'Demo Sponsor', status: 'Recruiting', statusUrl: 'https://schema.org/Recruiting',
  });
  assert.equal('countries' in r.results[0].trial, false);
});
