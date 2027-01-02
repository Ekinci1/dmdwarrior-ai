import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractDocumentDrugAliases,
  buildDrugAliasIndex,
  matchQueryDrugAliases,
  textMentionsAlias,
} from '../../src/search/drug-aliases.js';

function dictDoc(overrides = {}) {
  return {
    document_id: 'dictionary:en:demo',
    source_type: 'dictionary',
    source_id: 'demo',
    locale: 'en',
    translation_group_id: 'dictionary:demo',
    title: 'What does Demo mean in Duchenne (DMD)?',
    description: 'Demo is an oral medicine for Duchenne (DMD).',
    term: { name: 'Demo' },
    ...overrides,
  };
}

test('extractDocumentDrugAliases reads generalized parenthetical brand pairs and marketed-as cues in all 10 locales', () => {
  const parenthetical = extractDocumentDrugAliases(
    dictDoc({
      term: { name: 'BrandX (GenericY)' },
      description: 'BrandX (GenericY) is an oral medicine for Duchenne (DMD).',
    }),
    ['BrandX (GenericY) is an oral medicine for Duchenne (DMD).'],
  );
  assert.ok(parenthetical.aliases.map((item) => item.alias).includes('BrandX'));
  assert.ok(parenthetical.aliases.map((item) => item.alias).includes('GenericY'));
  assert.ok(parenthetical.brandAliases.includes('BrandX'));
  assert.ok(parenthetical.genericAliases.includes('GenericY'));

  const cues = {
    en: 'Marketed as BrandZ, it is an oral medicine.',
    tr: 'BrandZ adıyla pazarlanan bu ilaç oral bir kortikosteroiddir.',
    zh: '该药以BrandZ为商品名上市，是一种口服药物。',
    hi: 'BrandZ नाम से विपणित यह दवा मौखिक दवा है।',
    es: 'Comercializada como BrandZ, es un medicamento oral.',
    fr: 'Commercialisée sous le nom BrandZ, elle est un médicament oral.',
    de: 'Es wird als BrandZ vermarktet und ist ein orales Arzneimittel.',
    pt: 'Comercializada como BrandZ, é um medicamento oral.',
    ru: 'Он выпускается под торговым названием BrandZ, это лекарственный препарат.',
    ar: 'يُسوّق باسم BrandZ وهو دواء فموي.',
  };
  for (const [locale, chunk] of Object.entries(cues)) {
    const extracted = extractDocumentDrugAliases(
      dictDoc({
        document_id: `dictionary:${locale}:generic-z`,
        locale,
        translation_group_id: 'dictionary:generic-z',
        term: { name: 'Zenormin' },
        description: locale === 'en' ? 'An oral medicine for Duchenne (DMD).' : 'Oral medicine.',
      }),
      [chunk],
    );
    assert.ok(extracted.aliases.map((item) => item.alias).includes('BrandZ'), `${locale} brand cue`);
    assert.ok(extracted.genericAliases.includes('Zenormin'), `${locale} generic term`);
    assert.ok(extracted.methods.includes('brand_name_cue'), `${locale} cue method`);
  }
});

test('extractDocumentDrugAliases rejects non-drug parentheticals and invents no unverified aliases or research codes', () => {
  const muscleFiber = extractDocumentDrugAliases(
    dictDoc({
      term: { name: 'Muscle Fiber (Myofiber)' },
      description: 'Muscle fiber (myofiber) is a structural cell in skeletal muscle.',
    }),
    ['Muscle fiber (myofiber) is a structural cell in skeletal muscle.'],
  );
  assert.deepEqual(muscleFiber.aliases, []);

  const noCue = extractDocumentDrugAliases(
    dictDoc({ term: { name: 'SingleName' }, description: 'SingleName is an oral medicine researched as VBP-15.' }),
    ['SingleName is an oral medicine researched as VBP-15.'],
  );
  assert.deepEqual(noCue.aliases, []);

  const shortAbbrev = extractDocumentDrugAliases(
    dictDoc({
      term: { name: 'Becker-Muskeldystrophie (BMD)' },
      description: 'Becker-Muskeldystrophie (BMD) ist eine Muskelerkrankung.',
      locale: 'de',
    }),
    ['Becker-Muskeldystrophie (BMD) ist eine Muskelerkrankung.'],
  );
  assert.deepEqual(shortAbbrev.aliases, []);
});

test('drug alias index matches bidirectional forms, case-insensitively, and uses published translation-group terms', () => {
  const enDoc = dictDoc({
    document_id: 'dictionary:en:generic-y',
    source_id: 'generic-y',
    translation_group_id: 'dictionary:generic-y',
    title: 'What does GenericY mean?',
    description: 'BrandX (GenericY) is an oral medicine for Duchenne (DMD).',
    term: { name: 'BrandX (GenericY)' },
  });
  const ruDoc = dictDoc({
    document_id: 'dictionary:ru:generic-y',
    locale: 'ru',
    source_id: 'generic-y',
    translation_group_id: 'dictionary:generic-y',
    title: 'Что такое GenericY?',
    description: 'Препарат выпускается под торговым названием BrandX, это лекарственный препарат.',
    term: { name: 'Дженерик' },
  });
  const enChunks = new Map([[enDoc.document_id, ['BrandX (GenericY) is an oral medicine for Duchenne (DMD).']]]);
  const enIndex = buildDrugAliasIndex({ documents: [enDoc, ruDoc], locale: 'en', textsByDoc: enChunks });
  const lower = matchQueryDrugAliases({ query: 'what is brandx?', locale: 'en', index: enIndex });
  assert.ok(lower.matches.has(enDoc.document_id));
  const generic = matchQueryDrugAliases({ query: 'What is GenericY used for?', locale: 'en', index: enIndex });
  assert.ok(generic.matches.has(enDoc.document_id));
  const crossLocale = matchQueryDrugAliases({ query: 'Что такое дженерик?', locale: 'en', index: enIndex });
  assert.ok(crossLocale.matches.has(enDoc.document_id), 'published translation-group term resolves cross-locale');

  const ruChunks = new Map([[ruDoc.document_id, ['Препарат выпускается под торговым названием BrandX, это лекарственный препарат.']]]);
  const ruIndex = buildDrugAliasIndex({ documents: [enDoc, ruDoc], locale: 'ru', textsByDoc: ruChunks });
  const ruMatch = matchQueryDrugAliases({ query: 'BrandX', locale: 'ru', index: ruIndex });
  assert.ok(ruMatch.matches.has(ruDoc.document_id));
  assert.equal(textMentionsAlias('BrandX是什么？', 'BrandX', 'zh'), true);
  assert.equal(textMentionsAlias('unrelated article about another medicine', 'BrandX', 'en'), false);
});
