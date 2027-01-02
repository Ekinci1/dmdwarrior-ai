import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractDocumentAbbreviations,
  buildAbbreviationIndex,
  matchQueryAbbreviations,
} from '../../src/search/abbreviations.js';

test('extractDocumentAbbreviations reads verified parenthetical, alternative, label and initialism forms', () => {
  const mad = extractDocumentAbbreviations(
    { document_id: 'dictionary:en:multiple-ascending-dose', term: { name: 'Multiple Ascending Dose' }, description: '' },
    ['Multiple Ascending Dose (MAD) is an early clinical trial design. Some MAD protocols allow dose increases.'],
  );
  assert.deepEqual(mad.map((e) => e.abbreviation), ['MAD']);
  assert.equal(mad[0].expansion, 'Multiple Ascending Dose');
  assert.ok(mad[0].methods.includes('term_parenthetical'));
  assert.ok(mad[0].methods.includes('term_initialism'));

  const zh = extractDocumentAbbreviations(
    { term: { name: '多次递增剂量' }, description: '' },
    ['多次递增剂量（MAD）是一种早期临床试验设计。'],
  );
  assert.deepEqual(zh.map((e) => e.abbreviation), ['MAD']);

  const ruAlt = extractDocumentAbbreviations(
    { term: { name: 'Фракция выброса левого желудочка' }, description: '' },
    ['Фракция выброса левого желудочка (ФВЛЖ, LVEF) — показатель функции сердца.'],
  );
  assert.deepEqual(new Set(ruAlt.map((e) => e.abbreviation)), new Set(['ФВЛЖ', 'LVEF']));
  assert.ok(ruAlt.every((e) => e.expansion === 'Фракция выброса левого желудочка'));

  const zhLabel = extractDocumentAbbreviations(
    { term: { name: '药代动力学' }, description: '' },
    ['缩写 :PK英文术语 :Pharmacokinetics'],
  );
  assert.deepEqual(zhLabel.map((e) => e.abbreviation), ['PK']);

  const sae = extractDocumentAbbreviations(
    { term: { name: 'Serious Adverse Event' }, description: '' },
    ['A Serious Adverse Event has serious consequences. An SAE does not automatically mean the treatment caused it.'],
  );
  assert.deepEqual(sae.map((e) => e.abbreviation), ['SAE']);
  assert.deepEqual(sae[0].methods, ['term_initialism']);

  const bmdName = extractDocumentAbbreviations(
    { term: { name: 'Becker-Muskeldystrophie (BMD)' }, description: '' },
    ['Becker-Muskeldystrophie (BMD) ist eine Muskelerkrankung.'],
  );
  assert.equal(bmdName[0].abbreviation, 'BMD');
  assert.equal(bmdName[0].expansion, 'Becker-Muskeldystrophie');
  assert.ok(bmdName[0].methods.includes('term_name_paren'));
});

test('extractDocumentAbbreviations never invents unverified expansions', () => {
  const unrelated = extractDocumentAbbreviations(
    { term: { name: 'Foo Bar' }, description: '' },
    ['Foo Bar is explained here. Other terms mention (XYZ) and DMD.'],
  );
  assert.deepEqual(unrelated, []);
  const noEvidence = extractDocumentAbbreviations(
    { term: { name: 'Pharmacokinetics' }, description: 'Pharmacokinetics measures drug exposure.' },
    ['Pharmacokinetics is the study of drug exposure over time.'],
  );
  assert.deepEqual(noEvidence, []);
});

test('abbreviation index matches case-insensitively, bidirectionally and flags unresolved ambiguity', () => {
  const documents = [
    {
      document_id: 'dictionary:en:multiple-ascending-dose', source_type: 'dictionary', locale: 'en',
      title: 'What does Multiple Ascending Dose mean in Duchenne (DMD)?',
      description: 'Multiple Ascending Dose describes repeated dosing at rising dose levels.',
      term: { name: 'Multiple Ascending Dose' },
    },
    {
      document_id: 'dictionary:en:becker-muscular-dystrophy', source_type: 'dictionary', locale: 'en',
      title: 'What does Becker Muscular Dystrophy mean?',
      description: 'Becker Muscular Dystrophy affects muscle strength and heart health.',
      term: { name: 'Becker Muscular Dystrophy' },
    },
    {
      document_id: 'dictionary:en:bone-mineral-density', source_type: 'dictionary', locale: 'en',
      title: 'What does Bone Mineral Density mean?',
      description: 'Bone Mineral Density measures bone strength and fracture risk.',
      term: { name: 'Bone Mineral Density' },
    },
  ];
  const textsByDoc = new Map([
    ['dictionary:en:multiple-ascending-dose', ['Multiple Ascending Dose (MAD) is an early clinical trial design.']],
    ['dictionary:en:becker-muscular-dystrophy', ['Becker Muscular Dystrophy (BMD) causes progressive weakness.']],
    ['dictionary:en:bone-mineral-density', ['Bone Mineral Density (BMD) is measured by DXA.']],
  ]);
  const index = buildAbbreviationIndex({ documents, locale: 'en', textsByDoc });
  const allowedDocIds = new Set(documents.map((d) => d.document_id));

  const lower = matchQueryAbbreviations({ query: 'what is mad?', locale: 'en', index, allowedDocIds, focusTokens: ['mad'], definitionLookup: true });
  assert.equal(lower.matches.get('dictionary:en:multiple-ascending-dose')?.direction, 'abbreviation');
  assert.equal(lower.ambiguous.length, 0);

  const expansion = matchQueryAbbreviations({ query: 'What is Multiple Ascending Dose?', locale: 'en', index, allowedDocIds, focusTokens: ['multiple', 'ascending', 'dose'], definitionLookup: true });
  assert.equal(expansion.matches.get('dictionary:en:multiple-ascending-dose')?.direction, 'expansion');

  const ambiguous = matchQueryAbbreviations({ query: 'What does BMD mean?', locale: 'en', index, allowedDocIds, focusTokens: ['bmd'], definitionLookup: true });
  assert.equal(ambiguous.matches.size, 0);
  assert.equal(ambiguous.ambiguous.length, 1);
  assert.equal(ambiguous.ambiguous[0].senses.length, 2);

  const resolvedBone = matchQueryAbbreviations({ query: 'BMD bone density', locale: 'en', index, allowedDocIds, focusTokens: ['bmd', 'bone', 'density'] });
  assert.equal(resolvedBone.ambiguous.length, 0);
  assert.ok(resolvedBone.matches.has('dictionary:en:bone-mineral-density'));
  assert.equal(resolvedBone.matches.has('dictionary:en:becker-muscular-dystrophy'), false);
});
