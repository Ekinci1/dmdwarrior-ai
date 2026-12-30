import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectDrugGroups,
  docMatchesExonRanges,
  extractDocExonNumbers,
  extractExonRanges,
  extractNctIds,
} from '../../src/search/identifiers.js';

test('extractNctIds handles plain, spaced and hyphenated forms', () => {
  assert.deepEqual(extractNctIds('See NCT04906460 and NCT 04768062 and nct-04060199.'), ['NCT04906460', 'NCT04768062', 'NCT04060199']);
  assert.deepEqual(extractNctIds('no identifiers here'), []);
  assert.deepEqual(extractNctIds('NCT1234 is too short'), []);
});

test('extractExonRanges recognizes exon keywords in all 10 locales', () => {
  const cases = [
    ['en', 'exon 44 deletion'],
    ['tr', 'ekzon 53 atlama'],
    ['zh', '外显子44缺失'],
    ['hi', 'एक्सॉन 53 स्किपिंग'],
    ['es', 'deleción del exón 44'],
    ['fr', "saut de l'exon 53"],
    ['de', 'Exon-44-Deletion'],
    ['pt', 'salto do éxon 53'],
    ['ru', 'делеция экзона 44'],
    ['ar', 'حذف الإكسون 44'],
  ];
  for (const [lang, text] of cases) {
    const ranges = extractExonRanges(text);
    assert.equal(ranges.length, 1, `${lang}: ${text}`);
    assert.equal(ranges[0].start, ranges[0].end, `${lang}`);
  }
  assert.equal(extractExonRanges('ekzon 53 atlama')[0].start, 53);
  assert.equal(extractExonRanges('exon 44 deletion')[0].start, 44);
});

test('extractExonRanges handles ranges and ignores invalid numbers', () => {
  assert.deepEqual(extractExonRanges('exon 45-55 deletion'), [{ start: 45, end: 55 }]);
  assert.deepEqual(extractExonRanges('exon 99'), []);
  assert.deepEqual(extractExonRanges('exon 0'), []);
  assert.deepEqual(extractExonRanges('FORWARD-53 phase 3'), []);
});

test('extractDocExonNumbers prefers the stable slug over the title', () => {
  const nums = extractDocExonNumbers({
    source_id: 'exon-44-deletion',
    title: 'DMD Exon 44 Deletion | Out-Of-Frame, Exon 45 Skip',
  });
  assert.deepEqual(nums, [44]);
  assert.deepEqual(extractDocExonNumbers({ source_id: 'wve-n531-forward-53-phase-1b-2', title: 'WVE-N531 Exon 53 Skipping Trial' }), [53]);
  assert.deepEqual(extractDocExonNumbers({ source_id: 'elevidys-envision-phase-3-clinical-trial', title: 'ELEVIDYS Phase 3 Clinical Trial' }), []);
  assert.deepEqual(extractDocExonNumbers({ source_id: 'exon-skipping', title: 'What does Exon Skipping mean?' }), []);
});

test('docMatchesExonRanges requires overlap with the queried exon', () => {
  assert.equal(docMatchesExonRanges([44], [{ start: 44, end: 44 }]), true);
  assert.equal(docMatchesExonRanges([53], [{ start: 44, end: 44 }]), false);
  assert.equal(docMatchesExonRanges([46], [{ start: 45, end: 50 }]), true);
  assert.equal(docMatchesExonRanges([], [{ start: 44, end: 44 }]), false);
});

test('detectDrugGroups recognizes curated drug/trial aliases', () => {
  assert.deepEqual(detectDrugGroups('WVE-N531 FORWARD-53 study'), ['wve-n531']);
  assert.deepEqual(detectDrugGroups('AOC 1044 SAFARI44'), ['aoc-1044']);
  assert.deepEqual(detectDrugGroups('ELEVIDYS ENVISION'), ['elevidys']);
  assert.ok(detectDrugGroups('Viltolarsen phase 3').includes('viltolarsen'));
  assert.ok(detectDrugGroups('исследование Вилтоларсена').includes('viltolarsen'));
  assert.deepEqual(detectDrugGroups('exon 53 skipping trial'), []);
});
