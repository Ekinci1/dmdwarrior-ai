import test from 'node:test';
import assert from 'node:assert/strict';
import { SearchEngine } from '../../src/search/engine.js';
import { buildLexicalIndex } from '../../src/search/lexical-index.js';
import { E5_DIMENSIONS, E5_MODEL_ID } from '../../src/model/embedder.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';

const DIM = E5_DIMENSIONS;
const MAD_TERMS = {
  en: 'Multiple Ascending Dose',
  tr: 'Çoklu Artan Doz',
  zh: '多次递增剂量',
  hi: 'एकाधिक आरोही खुराक',
  es: 'Dosis múltiples ascendentes',
  fr: 'Doses multiples croissantes',
  de: 'Mehrfachdosierung mit Dosissteigerung',
  pt: 'Doses múltiplas ascendentes',
  ru: 'Многократное введение возрастающих доз',
  ar: 'الجرعات المتعددة التصاعدية',
};
const SAD_TERMS = {
  en: 'Single Ascending Dose',
  tr: 'Tek Artan Doz',
  zh: '单次递增剂量',
  hi: 'एकल आरोही खुराक',
  es: 'Dosis única ascendente',
  fr: 'Dose unique croissante',
  de: 'Ansteigende Einzeldosis',
  pt: 'Dose única ascendente',
  ru: 'Однократная возрастающая доза',
  ar: 'الجرعة المفردة التصاعدية',
};

function doc(overrides) {
  return {
    document_id: 'dictionary:en:demo', source_type: 'dictionary', source_id: 'demo', locale: 'en',
    translation_group_id: 'dictionary:demo', url: 'https://dmdwarrior.com/duchenne-dictionary/demo',
    title: 'What does Demo mean in Duchenne (DMD)?', description: 'Demo description.',
    published_at: null, modified_at: null, nct_ids: [], tags: [], content_hash: 'hash',
    status: 'published', index_version: 'v1', exon_numbers: [], alias_groups: [],
    ...overrides,
  };
}

function buildEngine(docs, chunksByDoc) {
  const normalized = docs.map((d, i) => ({ ...d, chunk_start: i, chunk_count: 1 }));
  const chunks = normalized.map((d, i) => ({
    chunk_id: `${d.document_id}#1`, document_id: d.document_id, position: 0,
    text: chunksByDoc[d.document_id] || d.description || d.title,
    text_hash: `h${i}`, embedding_model: `${E5_MODEL_ID}@q8`,
  }));
  const lexical = buildLexicalIndex({ documents: normalized, chunks });
  const vectors = new Float32Array(normalized.length * DIM);
  for (let i = 0; i < normalized.length; i++) vectors[i * DIM] = 1;
  const excerpts = { offsets: [], buffer: Buffer.concat(chunks.map((c) => Buffer.from(c.text, 'utf8'))) };
  let offset = 0;
  for (const c of chunks) {
    const len = Buffer.byteLength(c.text, 'utf8');
    excerpts.offsets.push([offset, len]);
    offset += len;
  }
  const manifest = {
    snapshot_schema: 1, index_version: 'v1', embedding_model: E5_MODEL_ID, embedding_dtype: 'q8',
    embedding_dim: DIM, doc_count: normalized.length, chunk_count: chunks.length,
  };
  const embedder = { async embedQueries(texts) { return texts.map(() => { const v = new Float32Array(DIM); v[0] = 1; return v; }); } };
  return new SearchEngine({ manifest, documents: normalized, chunks, vectors, lexical, excerpts }, {
    embedder,
    options: { semanticMin: 0.5, semanticMinByLocale: {}, relativeGap: 0.5, lexicalMin: 0.5, lexicalMinTerms: 1 },
  });
}

function multilingualDocs() {
  const docs = [];
  const chunks = {};
  for (const locale of SUPPORTED_LOCALES) {
    const madId = `dictionary:${locale}:multiple-ascending-dose`;
    const sadId = `dictionary:${locale}:single-ascending-dose`;
    const madTerm = MAD_TERMS[locale];
    const sadTerm = SAD_TERMS[locale];
    docs.push(doc({
      document_id: madId, source_id: 'multiple-ascending-dose', locale, translation_group_id: 'dictionary:multiple-ascending-dose',
      url: `https://dmdwarrior.com/duchenne-dictionary/${locale === 'en' ? '' : `${locale}/`}multiple-ascending-dose`,
      title: `What does ${madTerm} mean in Duchenne (DMD)?`,
      description: `${madTerm} describes repeated dosing at rising dose levels in Duchenne trials.`,
      term: { name: madTerm, definition: `${madTerm} definition.` },
    }));
    docs.push(doc({
      document_id: sadId, source_id: 'single-ascending-dose', locale, translation_group_id: 'dictionary:single-ascending-dose',
      url: `https://dmdwarrior.com/duchenne-dictionary/${locale === 'en' ? '' : `${locale}/`}single-ascending-dose`,
      title: `What does ${sadTerm} mean in Duchenne (DMD)?`,
      description: `${sadTerm} describes single administrations at rising dose levels in Duchenne trials.`,
      term: { name: sadTerm, definition: `${sadTerm} definition.` },
    }));
    chunks[madId] = `${madTerm} (MAD) is an early clinical trial design. Some MAD protocols allow dose increases within individual participants.`;
    chunks[sadId] = `${sadTerm} (SAD) is an early clinical trial design. Some SAD trials use single administration per participant.`;
  }
  return { docs, chunks };
}

test('abbreviation intelligence works in all 10 locales, case-insensitively, bidirectionally, with SAD/MAD isolation', async () => {
  const { docs, chunks } = multilingualDocs();
  // Hindi locale also has an unrelated SMAD7 article that must never match MAD.
  const smadId = 'article:hi:smad7-gene-therapy';
  docs.push(doc({
    document_id: smadId, source_type: 'article', source_id: 'smad7-gene-therapy', locale: 'hi',
    translation_group_id: 'article:smad7-gene-therapy', url: 'https://dmdwarrior.com/hi/smad7-gene-therapy/',
    title: 'SMAD7 जीन थेरेपी अध्ययन', description: 'SMAD7 gene therapy research in Duchenne.',
  }));
  chunks[smadId] = 'Researchers develop optimized SMAD7 gene therapy to target Duchenne muscular dystrophy.';
  const engine = buildEngine(docs, chunks);

  for (const locale of SUPPORTED_LOCALES) {
    const madId = `dictionary:${locale}:multiple-ascending-dose`;
    const sadId = `dictionary:${locale}:single-ascending-dose`;

    for (const query of ['MAD', 'mad']) {
      const res = await engine.search(query, { locale, limit: 5 });
      assert.equal(res.status, 'ok', `${locale} ${query}`);
      assert.equal(res.results[0]?.id, madId, `${locale} ${query} top MAD`);
      assert.equal(res.results.some((r) => r.id === sadId || /smad7/.test(r.id)), false, `${locale} ${query} isolation`);
    }

    const expansion = await engine.search(MAD_TERMS[locale], { locale, limit: 5, debug: true });
    assert.equal(expansion.status, 'ok', `${locale} expansion`);
    assert.equal(expansion.results[0]?.id, madId, `${locale} full term bidirectional`);
    assert.ok(expansion.results[0]?.excerpt, `${locale} safe excerpt`);
    assert.ok([...expansion.results[0].excerpt].length <= 240);

    const sad = await engine.search('SAD', { locale, limit: 5 });
    assert.equal(sad.status, 'ok', `${locale} SAD`);
    assert.equal(sad.results[0]?.id, sadId, `${locale} SAD top`);
    assert.equal(sad.results.some((r) => r.id === madId), false, `${locale} SAD/MAD isolation`);
  }
});

test('multi-sense abbreviations ask for clarification, context disambiguates, and new Dictionary terms work automatically', async () => {
  const docs = [
    doc({
      document_id: 'dictionary:en:multiple-ascending-dose', source_id: 'multiple-ascending-dose',
      translation_group_id: 'dictionary:multiple-ascending-dose', url: 'https://dmdwarrior.com/duchenne-dictionary/multiple-ascending-dose',
      title: 'What does Multiple Ascending Dose mean in Duchenne (DMD)?', description: 'Repeated dosing at rising dose levels.',
      term: { name: 'Multiple Ascending Dose' },
    }),
    doc({
      document_id: 'dictionary:en:becker-muscular-dystrophy', source_id: 'becker-muscular-dystrophy',
      translation_group_id: 'dictionary:becker-muscular-dystrophy', url: 'https://dmdwarrior.com/duchenne-dictionary/becker-muscular-dystrophy',
      title: 'What does Becker Muscular Dystrophy mean?', description: 'Becker Muscular Dystrophy affects muscle strength and heart health.',
      term: { name: 'Becker Muscular Dystrophy' },
    }),
    doc({
      document_id: 'dictionary:en:bone-mineral-density', source_id: 'bone-mineral-density',
      translation_group_id: 'dictionary:bone-mineral-density', url: 'https://dmdwarrior.com/duchenne-dictionary/bone-mineral-density',
      title: 'What does Bone Mineral Density mean?', description: 'Bone Mineral Density measures bone strength and fracture risk.',
      term: { name: 'Bone Mineral Density' },
    }),
    doc({
      document_id: 'dictionary:en:good-clinical-practice', source_id: 'good-clinical-practice',
      translation_group_id: 'dictionary:good-clinical-practice', url: 'https://dmdwarrior.com/duchenne-dictionary/good-clinical-practice',
      title: 'What does Good Clinical Practice mean?', description: 'Good Clinical Practice protects trial participants.',
      term: { name: 'Good Clinical Practice' },
    }),
    doc({
      document_id: 'dictionary:en:pharmacokinetics', source_id: 'pharmacokinetics',
      translation_group_id: 'dictionary:pharmacokinetics', url: 'https://dmdwarrior.com/duchenne-dictionary/pharmacokinetics',
      title: 'What does Pharmacokinetics mean?', description: 'Pharmacokinetics measures drug exposure over time.',
      term: { name: 'Pharmacokinetics' },
    }),
    doc({
      document_id: 'article:en:smad7-gene-therapy', source_type: 'article', source_id: 'smad7-gene-therapy',
      translation_group_id: 'article:smad7-gene-therapy', url: 'https://dmdwarrior.com/smad7-gene-therapy/',
      title: 'SMAD7 gene therapy study', description: 'SMAD7 research in Duchenne.',
    }),
  ];
  const chunks = {
    'dictionary:en:multiple-ascending-dose': 'Multiple Ascending Dose (MAD) is an early clinical trial design. Some MAD protocols allow dose increases within individual participants.',
    'dictionary:en:becker-muscular-dystrophy': 'Becker Muscular Dystrophy (BMD) causes slower muscle deterioration and heart risks.',
    'dictionary:en:bone-mineral-density': 'Bone Mineral Density (BMD) is measured by DXA to assess bone strength.',
    'dictionary:en:good-clinical-practice': 'Good Clinical Practice (GCP) is an ethical and scientific quality standard for trials.',
    'dictionary:en:pharmacokinetics': 'Pharmacokinetics is the study of how the body handles a drug over time.',
    'article:en:smad7-gene-therapy': 'Researchers develop optimized SMAD7 gene therapy to target Duchenne muscular dystrophy.',
  };
  const engine = buildEngine(docs, chunks);

  const mad = await engine.search('What does MAD mean in clinical trials?', { locale: 'en', limit: 5 });
  assert.equal(mad.status, 'ok');
  assert.deepEqual(mad.results.map((r) => r.id), ['dictionary:en:multiple-ascending-dose']);
  assert.ok(mad.results[0].excerpt);
  assert.ok(chunks['dictionary:en:multiple-ascending-dose'].includes(mad.results[0].excerpt));

  const ambiguous = await engine.search('BMD', { locale: 'en', limit: 5, debug: true });
  assert.equal(ambiguous.status, 'no_results');
  assert.deepEqual(ambiguous.results, []);
  assert.equal(ambiguous._debug.abbreviation.ambiguous.length, 1);

  const bone = await engine.search('BMD bone density', { locale: 'en', limit: 5 });
  assert.equal(bone.results[0].id, 'dictionary:en:bone-mineral-density');
  const becker = await engine.search('BMD Becker', { locale: 'en', limit: 5 });
  assert.equal(becker.results[0].id, 'dictionary:en:becker-muscular-dystrophy');

  const gcp = await engine.search('What is GCP?', { locale: 'en', limit: 5 });
  assert.equal(gcp.status, 'ok');
  assert.equal(gcp.results[0].id, 'dictionary:en:good-clinical-practice');

  const missingPk = await engine.search('PK', { locale: 'en', limit: 5, mode: 'lexical', debug: true });
  assert.equal(missingPk.status, 'no_results', 'no unverified PK expansion is invented');
  assert.deepEqual(missingPk._debug.abbreviation?.matches || [], []);
});
