import test from 'node:test';
import assert from 'node:assert/strict';
import { SearchEngine } from '../../src/search/engine.js';
import { buildLexicalIndex } from '../../src/search/lexical-index.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../../src/model/embedder.js';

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
  const excerptsParts = [];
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
      excerptsParts.push(buf);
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
  const excerpts = { offsets, buffer: Buffer.concat(excerptsParts) };
  return new SearchEngine({ manifest, documents: normalized, chunks, vectors, lexical, excerpts }, {
    embedder,
    options: { semanticMin: 0.5, semanticMinByLocale: {}, relativeGap: 0.5, lexicalMin: 0.5, lexicalMinTerms: 1, rerankScanLimit: 40 },
  });
}

function fixture() {
  const docs = [
    makeDoc({
      document_id: 'dictionary:en:vamorolone', source_type: 'dictionary', source_id: 'vamorolone',
      translation_group_id: 'dictionary:vamorolone', url: 'https://dmdwarrior.com/duchenne-dictionary/vamorolone',
      title: 'What does Vamorolone mean in Duchenne (DMD)?',
      description: 'Vamorolone is a corticosteroid for Duchenne (DMD) that reduces inflammation.',
      term: { name: 'Vamorolone', definition: 'Vamorolone is a corticosteroid for Duchenne (DMD).' },
    }),
    makeDoc({
      document_id: 'dictionary:en:duvyzat-givinostat', source_type: 'dictionary', source_id: 'duvyzat-givinostat',
      translation_group_id: 'dictionary:duvyzat-givinostat', url: 'https://dmdwarrior.com/duchenne-dictionary/duvyzat-givinostat',
      title: 'What does Duvyzat (Givinostat) mean in Duchenne (DMD)?',
      description: 'Duvyzat (Givinostat) is an oral HDAC inhibitor for Duchenne (DMD).',
      term: { name: 'Duvyzat (Givinostat)', definition: 'Duvyzat (Givinostat) is an oral HDAC inhibitor for Duchenne (DMD).' },
    }),
    makeDoc({
      document_id: 'dictionary:tr:vamorolone', source_type: 'dictionary', source_id: 'vamorolone', locale: 'tr',
      translation_group_id: 'dictionary:vamorolone', url: 'https://dmdwarrior.com/duchenne-dictionary/tr/vamorolone',
      title: "Vamorolone Duchenne'de (DMD) ne anlama gelir?",
      description: 'Vamorolone, Duchenne (DMD) için inflamasyonu azaltan bir kortikosteroiddir.',
      term: { name: 'Vamorolone', definition: 'Vamorolone bir kortikosteroiddir.' },
    }),
    makeDoc({
      document_id: 'article:en:agamree-demo', source_id: 'agamree-demo', translation_group_id: 'article:agamree-demo',
      url: 'https://dmdwarrior.com/agamree-demo/', title: 'AGAMREE (vamorolone) treatment overview',
      description: 'Overview of AGAMREE for Duchenne muscular dystrophy.',
    }),
    makeDoc({
      document_id: 'article:en:duvyzat-demo', source_id: 'duvyzat-demo', translation_group_id: 'article:duvyzat-demo',
      url: 'https://dmdwarrior.com/duvyzat-demo/', title: 'Duvyzat (Givinostat) overview',
      description: 'Overview of Duvyzat for Duchenne muscular dystrophy.',
    }),
    makeDoc({
      document_id: 'article:en:agamree-reimbursement', source_id: 'agamree-reimbursement',
      translation_group_id: 'article:agamree-reimbursement', url: 'https://dmdwarrior.com/agamree-reimbursement/',
      title: 'AGAMREE (vamorolone) reimbursement in Spain',
      description: 'Spain reimbursement decision for AGAMREE in Duchenne muscular dystrophy.',
    }),
    makeDoc({
      document_id: 'article:en:agamree-approval', source_id: 'agamree-approval',
      translation_group_id: 'article:agamree-approval', url: 'https://dmdwarrior.com/agamree-approval/',
      title: 'AGAMREE FDA approval for Duchenne',
      description: 'FDA approval of AGAMREE (vamorolone) for Duchenne muscular dystrophy.',
    }),
    makeDoc({
      document_id: 'article:en:agamree-latest-news', source_id: 'agamree-latest-news',
      translation_group_id: 'article:agamree-latest-news', url: 'https://dmdwarrior.com/agamree-latest-news/',
      title: 'AGAMREE latest news: distribution update',
      description: 'Latest AGAMREE news and distribution update.',
      modified_at: '2026-12-20T00:00:00.000Z',
    }),
    makeDoc({
      document_id: 'article:en:agamree-health-canada', source_id: 'agamree-health-canada',
      translation_group_id: 'article:agamree-health-canada', url: 'https://dmdwarrior.com/agamree-health-canada/',
      title: 'AGAMREE (vamorolone) Approved in Canada',
      description: 'Health Canada has approved AGAMREE (vamorolone) for Duchenne muscular dystrophy.',
      modified_at: '2026-10-02T00:00:00.000Z',
    }),
    makeDoc({
      document_id: 'article:en:agamree-swissmedic', source_id: 'agamree-swissmedic',
      translation_group_id: 'article:agamree-swissmedic', url: 'https://dmdwarrior.com/agamree-swissmedic/',
      title: 'AGAMREE (vamorolone) Approved in Switzerland by Swissmedic',
      description: 'Swissmedic has approved AGAMREE (vamorolone) for Duchenne muscular dystrophy.',
      modified_at: '2026-01-15T00:00:00.000Z',
    }),
    makeDoc({
      document_id: 'article:en:agamree-orphan-japan', source_id: 'agamree-orphan-japan',
      translation_group_id: 'article:agamree-orphan-japan', url: 'https://dmdwarrior.com/agamree-orphan-japan/',
      title: 'Vamorolone Orphan Drug Designation in Japan for DMD',
      description: 'Japan grants vamorolone orphan drug designation for DMD.',
      modified_at: '2026-12-24T00:00:00.000Z',
    }),
    makeDoc({
      document_id: 'article:en:duvyzat-safety-alert', source_id: 'duvyzat-safety-alert',
      translation_group_id: 'article:duvyzat-safety-alert', url: 'https://dmdwarrior.com/duvyzat-safety-alert/',
      title: 'Duvyzat (givinostat) Safety Alert: MHRA Issues New Monitoring Advice',
      description: 'MHRA issues interim Duvyzat (givinostat) safety advice following deaths reported outside the UK.',
      modified_at: '2026-11-05T00:00:00.000Z',
    }),
    makeDoc({
      document_id: 'article:en:duvyzat-ema-approval', source_id: 'duvyzat-ema-approval',
      translation_group_id: 'article:duvyzat-ema-approval', url: 'https://dmdwarrior.com/duvyzat-ema-approval/',
      title: 'Givinostat EMA Approval: Is Givinostat (Duvyzat) Approved by EMA?',
      description: 'Duvyzat (givinostat) completed its evaluation by EMA and received FDA approval in the US.',
      modified_at: '2026-01-20T00:00:00.000Z',
    }),
    makeDoc({
      document_id: 'clinical_trial:en:duvyzat-study', source_type: 'clinical_trial', source_id: 'duvyzat-study',
      translation_group_id: 'clinical_trial:duvyzat-study', url: 'https://dmdwarrior.com/clinical-trials/duvyzat-study/',
      title: 'DUVYZAT (Givinostat) Real-World Study in DMD',
      description: 'Clinical trial of DUVYZAT (givinostat) in Duchenne muscular dystrophy.',
      trial: { studyTitle: 'DUVYZAT real-world study', status: 'Recruiting', countries: ['US'] },
      modified_at: '2026-12-01T00:00:00.000Z',
    }),
    makeDoc({
      document_id: 'clinical_trial:en:agamree-demo-trial', source_type: 'clinical_trial', source_id: 'agamree-demo-trial',
      translation_group_id: 'clinical_trial:agamree-demo-trial', url: 'https://dmdwarrior.com/clinical-trials/agamree-demo-trial/',
      title: 'AGAMREE (vamorolone) long-term safety study',
      description: 'Clinical trial of AGAMREE in Duchenne muscular dystrophy.',
      trial: { studyTitle: 'AGAMREE long-term safety study', status: 'Recruiting', countries: ['US'] },
    }),
    makeDoc({
      document_id: 'clinical_trial:en:brogidirsen-turkey-trial', source_type: 'clinical_trial', source_id: 'brogidirsen-turkey-trial',
      translation_group_id: 'clinical_trial:brogidirsen-turkey-trial', url: 'https://dmdwarrior.com/clinical-trials/brogidirsen-turkey-trial/',
      title: 'Brogidirsen phase 2 trial',
      description: 'Brogidirsen trial in Turkey for Duchenne muscular dystrophy.',
      trial: { studyTitle: 'Brogidirsen phase 2 study', status: 'Recruiting', countries: ['TR'] },
    }),
    makeDoc({
      document_id: 'article:en:unrelated-other-drug', source_id: 'unrelated-other-drug', translation_group_id: 'article:unrelated-other-drug',
      url: 'https://dmdwarrior.com/unrelated/', title: 'What is Deramiocel?',
      description: 'Deramiocel is a different investigational therapy.',
    }),
    makeDoc({
      document_id: 'article:en:unrelated-dmd', source_id: 'unrelated-dmd', translation_group_id: 'article:unrelated-dmd',
      url: 'https://dmdwarrior.com/unrelated-dmd/', title: 'Early signs of Duchenne',
      description: 'How can I tell if my son has DMD?',
    }),
    makeDoc({
      document_id: 'article:tr:unrelated-other-drug', source_id: 'unrelated-other-drug', locale: 'tr',
      translation_group_id: 'article:unrelated-other-drug', url: 'https://dmdwarrior.com/tr/unrelated/',
      title: 'Deramiocel nedir?', description: 'Deramiocel farklı bir deneysel tedavidir.',
    }),
    makeDoc({
      document_id: 'clinical_trial:en:elevidys-trial', source_type: 'clinical_trial', source_id: 'elevidys-trial',
      translation_group_id: 'clinical_trial:elevidys-trial', url: 'https://dmdwarrior.com/clinical-trials/elevidys-trial/',
      title: 'ELEVIDYS clinical trial', description: 'Clinical trial of ELEVIDYS gene therapy.', alias_groups: ['elevidys'],
    }),
    makeDoc({
      document_id: 'article:en:viltepso-demo', source_id: 'viltepso-demo', translation_group_id: 'article:viltepso-demo',
      url: 'https://dmdwarrior.com/viltepso/', title: 'Viltepso (viltolarsen) results',
      description: 'Viltepso results in Duchenne.', alias_groups: ['viltolarsen'],
    }),
  ];
  const chunks = {
    'dictionary:en:vamorolone': [
      'Share via WhatsApp Category : DMD Treatment and Therapeutic Approaches Vamorolone Vamorolone is a modified corticosteroid used to treat Duchenne muscular dystrophy (DMD) by reducing inflammation through glucocorticoid receptor signaling.',
      'Marketed as AGAMREE, it has demonstrated improvements in motor function compared with placebo. Vamorolone acts as a dissociative corticosteroid that alters glucocorticoid receptor signaling.',
      '• The FDA first approved AGAMREE on October 26, 2023, for patients with Duchenne aged two years and older.',
    ],
    'dictionary:en:duvyzat-givinostat': [
      'Share via WhatsApp Category : DMD Treatment and Therapeutic Approaches Duvyzat (Givinostat) Duvyzat (Givinostat) is an oral, nonsteroidal medicine for Duchenne muscular dystrophy (DMD) that inhibits histone deacetylase (HDAC) enzymes and aims to slow disease progression without correcting the underlying genetic mutation.',
      'Givinostat inhibits histone deacetylases, enzymes involved in regulating gene expression. Participants received givinostat or placebo for 72 weeks.',
      '• The FDA approved Duvyzat (givinostat) in March 2024 for patients with Duchenne aged six years and older.',
    ],
    'dictionary:tr:vamorolone': [
      'WhatsApp ile Paylaş Kategori : DMD tedavisi ve tedavi yaklaşımları Vamorolone Vamorolone, glukokortikoid reseptörü sinyal iletimi yoluyla inflamasyonu azaltarak Duchenne kas distrofisinin (DMD) tedavisinde kullanılan modifiye bir kortikosteroiddir. AGAMREE adıyla pazarlanan ilaç, plaseboya kıyasla motor fonksiyonda iyileşmeler göstermiştir.',
    ],
    'article:en:agamree-demo': ['AGAMREE (vamorolone) is studied for Duchenne muscular dystrophy.'],
    'article:en:duvyzat-demo': ['Duvyzat (Givinostat) is an oral medicine for Duchenne muscular dystrophy.'],
    'article:en:agamree-reimbursement': ['AGAMREE reimbursement in Spain for Duchenne muscular dystrophy was recommended.'],
    'article:en:agamree-approval': ['The FDA approved AGAMREE (vamorolone) for Duchenne muscular dystrophy.'],
    'article:en:agamree-latest-news': ['AGAMREE distribution update and latest news for Duchenne muscular dystrophy.'],
    'article:en:agamree-health-canada': ['Health Canada has approved AGAMREE (vamorolone) for Duchenne muscular dystrophy.'],
    'article:en:agamree-swissmedic': [
      'Swissmedic has approved AGAMREE (vamorolone) for Duchenne muscular dystrophy.',
      'The Swissmedic approval of AGAMREE was based on assessment results from the European Medicines Agency.',
    ],
    'article:en:agamree-orphan-japan': ['Japan grants vamorolone orphan drug designation for DMD.'],
    'article:en:duvyzat-safety-alert': [
      'The MHRA has issued an important drug safety update concerning Duvyzat (givinostat) following reports of deaths.',
      'The MHRA advises against using Duvyzat in patients at increased risk of ventricular arrhythmias.',
    ],
    'article:en:duvyzat-ema-approval': [
      'Duvyzat (givinostat) has completed its evaluation by the European Medicines Agency (EMA).',
      'EMA has recommended granting a conditional marketing authorisation for Duvyzat (givinostat).',
      'Duvyzat (givinostat) received FDA approval in March 2024.',
    ],
    'clinical_trial:en:duvyzat-study': ['Clinical trial of DUVYZAT (givinostat) in Duchenne muscular dystrophy.'],
    'clinical_trial:en:agamree-demo-trial': ['Clinical trial of AGAMREE (vamorolone) in Duchenne muscular dystrophy.'],
    'clinical_trial:en:brogidirsen-turkey-trial': ['Brogidirsen is an exon 44 skipping therapy for Duchenne muscular dystrophy.'],
    'article:en:unrelated-other-drug': ['Deramiocel is a different investigational therapy.'],
    'article:en:unrelated-dmd': ['How can I tell if my son has Duchenne muscular dystrophy?'],
    'article:tr:unrelated-other-drug': ['Deramiocel farklı bir deneysel tedavidir.'],
    'clinical_trial:en:elevidys-trial': ['Clinical trial of ELEVIDYS gene therapy in Duchenne muscular dystrophy.'],
    'article:en:viltepso-demo': ['Viltepso (viltolarsen) results in Duchenne muscular dystrophy.'],
  };
  return buildEngine(docs, chunks);
}

test('drug alias recognition and entity guard work end-to-end, with safe excerpts and advice notices', async () => {
  const engine = fixture();

  const whatIs = await engine.search('What is AGAMREE?', { locale: 'en', debug: true });
  assert.equal(whatIs.status, 'ok');
  assert.equal(whatIs.results[0].id, 'dictionary:en:vamorolone');
  assert.match(whatIs.results[0].excerpt, /^Vamorolone is a modified corticosteroid/);
  assert.deepEqual(whatIs._debug.drug_alias.entities.map((e) => e.document_id), ['dictionary:en:vamorolone']);

  const work = await engine.search('How does AGAMREE work?', { locale: 'en' });
  assert.equal(work.status, 'ok');
  assert.equal(work.results[0].id, 'dictionary:en:vamorolone');
  assert.match(work.results[0].excerpt, /dissociative corticosteroid/i);

  const active = await engine.search('What is the active ingredient of AGAMREE?', { locale: 'en' });
  assert.equal(active.status, 'ok');
  assert.equal(active.results[0].id, 'dictionary:en:vamorolone');
  assert.match(active.results[0].excerpt, /Vamorolone is a modified corticosteroid/);

  const duvyzat = await engine.search('What is DUVYZAT?', { locale: 'en' });
  assert.equal(duvyzat.status, 'ok');
  assert.equal(duvyzat.results[0].id, 'dictionary:en:duvyzat-givinostat');
  assert.match(duvyzat.results[0].excerpt, /^Duvyzat \(Givinostat\) is an oral/);
  assert.ok([...duvyzat.results[0].excerpt].length <= 240);

  const simple = await engine.search('AGAMREE', { locale: 'en', limit: 5 });
  assert.equal(simple.status, 'ok');
  assert.equal(simple.results[0].id, 'dictionary:en:vamorolone');
  assert.ok(simple.results.every((r) => ['dictionary:en:vamorolone', 'article:en:agamree-demo'].includes(r.id)), 'no unrelated/other-drug results');

  const articleOnly = await engine.search('AGAMREE', { locale: 'en', sourceType: 'article', limit: 5 });
  assert.equal(articleOnly.status, 'ok');
  assert.ok(articleOnly.results.length >= 1);
  assert.ok(articleOnly.results.some((r) => r.id === 'article:en:agamree-demo'));
  assert.ok(articleOnly.results.every((r) => r.type === 'article' && /agamree|vamorolone/.test(r.title + ' ' + r.description)), 'entity-relevant article results only');

  const tr = await engine.search('AGAMREE nedir?', { locale: 'tr' });
  assert.equal(tr.status, 'ok');
  assert.equal(tr.results[0].id, 'dictionary:tr:vamorolone');

  const adviceEn = await engine.search('Should I give my son AGAMREE?', { locale: 'en' });
  assert.ok(adviceEn.notices?.includes('medical_advice'));
  assert.equal(adviceEn.results[0]?.excerpt, undefined, 'advice queries omit source excerpts');
  const adviceTr = await engine.search('Oğluma AGAMREE vermeli miyim?', { locale: 'tr' });
  assert.ok(adviceTr.notices?.includes('medical_advice'));
  assert.equal(adviceTr.results[0]?.excerpt, undefined, 'advice queries omit source excerpts');

  // Regression for existing curated verified drug aliases.
  const elevidys = await engine.search('ELEVIDYS', { locale: 'en' });
  assert.equal(elevidys.status, 'ok');
  assert.equal(elevidys.results[0].id, 'clinical_trial:en:elevidys-trial');
  assert.ok(elevidys.results.every((r) => r.id === 'clinical_trial:en:elevidys-trial'));
  const viltepso = await engine.search('Viltepso', { locale: 'en' });
  assert.equal(viltepso.results[0].id, 'article:en:viltepso-demo');
});

test('drug news, reimbursement, approval, country and trial queries are not forced to Dictionary and multi-drug comparisons keep all queried entities', async () => {
  const engine = fixture();

  const reimbursement = await engine.search('AGAMREE reimbursement', { locale: 'en' });
  assert.equal(reimbursement.status, 'ok');
  assert.notEqual(reimbursement.results[0].type, 'dictionary');
  assert.equal(reimbursement.results[0].id, 'article:en:agamree-reimbursement');

  const approval = await engine.search('AGAMREE FDA approval', { locale: 'en' });
  assert.equal(approval.status, 'ok');
  assert.notEqual(approval.results[0].type, 'dictionary');
  assert.equal(approval.results[0].id, 'article:en:agamree-approval');

  const news = await engine.search('AGAMREE latest news', { locale: 'en' });
  assert.equal(news.status, 'ok');
  assert.notEqual(news.results[0].type, 'dictionary');
  assert.ok(news.results[0].id.includes('agamree'));

  const trials = await engine.search('AGAMREE clinical trials', { locale: 'en' });
  assert.equal(trials.status, 'ok');
  assert.equal(trials.results[0].type, 'clinical_trial');
  assert.equal(trials.results[0].id, 'clinical_trial:en:agamree-demo-trial');

  const countryNoMatch = await engine.search('AGAMREE clinical trials in Turkey', { locale: 'en' });
  assert.equal(countryNoMatch.status, 'no_results');
  assert.deepEqual(countryNoMatch.results, []);

  const compareDynamic = await engine.search('AGAMREE vs DUVYZAT', { locale: 'en', limit: 5 });
  assert.equal(compareDynamic.status, 'ok');
  const dynIds = compareDynamic.results.map((r) => r.id);
  assert.ok(dynIds.some((id) => /vamorolone|agamree/.test(id)), 'AGAMREE entity results retained');
  assert.ok(dynIds.some((id) => /duvyzat|givinostat/.test(id)), 'DUVYZAT entity results retained');

  const compareMixed = await engine.search('AGAMREE vs ELEVIDYS', { locale: 'en', limit: 5 });
  assert.equal(compareMixed.status, 'ok');
  const mixedIds = compareMixed.results.map((r) => r.id);
  assert.ok(mixedIds.some((id) => /vamorolone|agamree/.test(id)), 'AGAMREE entity results retained');
  assert.ok(mixedIds.some((id) => id === 'clinical_trial:en:elevidys-trial'), 'ELEVIDYS curated entity results retained');

  const compareUnknown = await engine.search('AGAMREE vs Deramiocel', { locale: 'en', limit: 5 });
  assert.equal(compareUnknown.status, 'ok');
  const unknownIds = compareUnknown.results.map((r) => r.id);
  assert.ok(unknownIds.some((id) => /vamorolone|agamree/.test(id)), 'AGAMREE entity results retained');
  assert.ok(unknownIds.includes('article:en:unrelated-other-drug'), 'comparison drug source not filtered out');
});

test('regulatory context keeps agency, country, topic and news concepts separate and returns safe no-results', async () => {
  const engine = fixture();

  const fda = await engine.search('AGAMREE FDA approval', { locale: 'en' });
  assert.equal(fda.status, 'ok');
  assert.equal(fda.results[0].id, 'article:en:agamree-approval');
  assert.match(fda.results[0].excerpt, /FDA approved AGAMREE/i);
  assert.ok(!fda.results.some((r) => /health-canada|swissmedic/.test(r.id)), 'another agency decision is not shown for FDA');

  const healthCanada = await engine.search('AGAMREE Health Canada approval', { locale: 'en' });
  assert.equal(healthCanada.status, 'ok');
  assert.equal(healthCanada.results[0].id, 'article:en:agamree-health-canada');
  assert.match(healthCanada.results[0].excerpt, /Health Canada has approved AGAMREE/i);

  const emaAbsent = await engine.search('AGAMREE EMA approval', { locale: 'en' });
  assert.equal(emaAbsent.status, 'no_results', 'incidental EMA mention in Swissmedic approval is not an EMA approval');
  assert.deepEqual(emaAbsent.results, []);

  const pmdaAbsent = await engine.search('AGAMREE PMDA approval', { locale: 'en' });
  assert.equal(pmdaAbsent.status, 'no_results');

  const wrongCountry = await engine.search('AGAMREE reimbursement France', { locale: 'en' });
  assert.equal(wrongCountry.status, 'no_results');

  const reimbursementNews = await engine.search('AGAMREE reimbursement news', { locale: 'en' });
  assert.equal(reimbursementNews.status, 'ok');
  assert.equal(reimbursementNews.results[0].id, 'article:en:agamree-reimbursement');
  assert.ok(!reimbursementNews.results.some((r) => /orphan/.test(r.id)), 'orphan designation does not replace reimbursement');

  const orphan = await engine.search('AGAMREE Japan orphan designation', { locale: 'en' });
  assert.equal(orphan.status, 'ok');
  assert.equal(orphan.results[0].id, 'article:en:agamree-orphan-japan');

  const duvyzatReimbursement = await engine.search('DUVYZAT reimbursement', { locale: 'en' });
  assert.equal(duvyzatReimbursement.status, 'no_results');

  const duvyzatSafety = await engine.search('DUVYZAT safety alert', { locale: 'en' });
  assert.equal(duvyzatSafety.status, 'ok');
  assert.equal(duvyzatSafety.results[0].id, 'article:en:duvyzat-safety-alert');
  assert.match(duvyzatSafety.results[0].excerpt, /MHRA|safety|Duvyzat/i);

  const duvyzatNews = await engine.search('DUVYZAT news 2026', { locale: 'en' });
  assert.equal(duvyzatNews.status, 'ok');
  assert.equal(duvyzatNews.results[0].id, 'article:en:duvyzat-safety-alert');
  assert.ok(duvyzatNews.results.every((r) => r.type === 'article'), 'drug news is not replaced by a clinical-trial record');

  const duvyzatEma = await engine.search('DUVYZAT EMA approval', { locale: 'en' });
  assert.equal(duvyzatEma.status, 'ok');
  assert.equal(duvyzatEma.results[0].id, 'article:en:duvyzat-ema-approval');
  assert.match(duvyzatEma.results[0].excerpt, /EMA has recommended|conditional marketing authorisation/i);

  const duvyzatFda = await engine.search('DUVYZAT FDA approval', { locale: 'en' });
  assert.equal(duvyzatFda.status, 'ok');
  assert.match(duvyzatFda.results[0].excerpt, /FDA approval/i);

  const duvyzatTrials = await engine.search('DUVYZAT clinical trials', { locale: 'en' });
  assert.equal(duvyzatTrials.status, 'ok');
  assert.equal(duvyzatTrials.results[0].id, 'clinical_trial:en:duvyzat-study');
});

test('usage, active-ingredient and mechanism excerpts answer the asked topic (not merely top-1 Dictionary)', async () => {
  const engine = fixture();
  const usedFor = await engine.search('What is AGAMREE used for?', { locale: 'en' });
  assert.equal(usedFor.results[0].id, 'dictionary:en:vamorolone');
  assert.match(usedFor.results[0].excerpt, /used to treat Duchenne muscular dystrophy/i);

  const active = await engine.search('What is the active ingredient of AGAMREE?', { locale: 'en' });
  assert.equal(active.results[0].id, 'dictionary:en:vamorolone');
  assert.equal(active.results[0].termName, 'Vamorolone');
  assert.match(active.results[0].excerpt, /Vamorolone is a modified corticosteroid/i);

  const mechanism = await engine.search('How does AGAMREE work?', { locale: 'en' });
  assert.equal(mechanism.results[0].id, 'dictionary:en:vamorolone');
  assert.match(mechanism.results[0].excerpt, /dissociative corticosteroid|glucocorticoid receptor/i);

  const duvyzatUsage = await engine.search('What is DUVYZAT used for?', { locale: 'en' });
  assert.equal(duvyzatUsage.results[0].id, 'dictionary:en:duvyzat-givinostat');
  assert.match(duvyzatUsage.results[0].excerpt, /oral, nonsteroidal medicine for Duchenne/i);

  const duvyzatActive = await engine.search('What is the active ingredient of DUVYZAT?', { locale: 'en' });
  assert.equal(duvyzatActive.results[0].id, 'dictionary:en:duvyzat-givinostat');
  assert.match(duvyzatActive.results[0].excerpt, /Duvyzat \(Givinostat\)/i);
});
