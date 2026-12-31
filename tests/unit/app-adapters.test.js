import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { extractClinicalTrial } from '../../src/indexer/sources/adapters/clinical-trial.js';
import { extractDictionaryTerm } from '../../src/indexer/sources/adapters/dictionary.js';
import { extractExonTool } from '../../src/indexer/sources/adapters/exon-tool.js';
import { runAppAdapter } from '../../src/indexer/sources/adapters/index.js';

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'apps');
const fixture = (name) => readFileSync(path.join(FIXTURES, name), 'utf8');
const jsonLd = (data) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;

test('clinical trial adapter: real public sample (WVE-N531 / FORWARD-53)', () => {
  const ext = extractClinicalTrial(fixture('clinical-trial-wve-n531.html'));
  assert.equal(ext.adapter, 'clinical_trial');
  assert.equal(ext.ok, true);
  assert.deepEqual(ext.issues, []);
  assert.equal(ext.trial.studyTitle, 'An Open-label Phase 1b/2 Study of WVE-N531 in Patients With Duchenne Muscular Dystrophy');
  assert.equal(ext.trial.sponsor, 'Wave Life Sciences');
  assert.equal(ext.trial.status, 'ActiveNotRecruiting');
  assert.equal(ext.trial.statusUrl, 'https://schema.org/ActiveNotRecruiting');
  assert.deepEqual(ext.trial.nctIds, ['NCT04906460']);
  assert.equal(ext.publishedAt, '2026-07-03T00:00:00.000Z');
  assert.equal(ext.updatedAt, '2026-12-17T00:00:00.000Z');
});

test('clinical trial adapter: extracts verified localized studyLocation countries as canonical ids', () => {
  const html = jsonLd({
    '@type': 'MedicalStudy',
    name: 'International location trial',
    sponsor: 'Example Sponsor',
    status: 'https://schema.org/Recruiting',
    identifier: 'NCT04906460',
    studyLocation: [
      { '@type': 'Country', name: 'Türkiye' },
      { '@type': 'Country', name: '美国' },
      { '@type': 'Country', name: 'Türkiye' },
      { '@type': 'Country', name: '香港' },
      { '@type': 'Country', name: 'Not A Real Country' },
    ],
  });
  const ext = extractClinicalTrial(html);
  assert.equal(ext.ok, true);
  assert.deepEqual(ext.trial.countries, ['HK', 'TR', 'US']);

  const noLocations = extractClinicalTrial(jsonLd({ '@type': 'MedicalStudy', name: 'No location trial', sponsor: 'S', status: 'Recruiting' }));
  assert.equal(noLocations.ok, true);
  assert.equal('countries' in noLocations.trial, false);
});

test('clinical trial adapter: mock contract without NCT keeps nctIds empty (no invented identifiers)', () => {
  const html = jsonLd({
    '@type': 'MedicalStudy',
    name: 'DT-DEC01 Phase 1 Study',
    sponsor: { '@type': 'Organization', name: 'Drenal Therapeutics' },
    status: 'https://schema.org/Recruiting',
  });
  const ext = extractClinicalTrial(html);
  assert.equal(ext.ok, true);
  assert.equal(ext.trial.studyTitle, 'DT-DEC01 Phase 1 Study');
  assert.equal(ext.trial.sponsor, 'Drenal Therapeutics');
  assert.equal(ext.trial.status, 'Recruiting');
  assert.deepEqual(ext.trial.nctIds, []);
  assert.equal(ext.publishedAt, null);
  assert.equal(ext.updatedAt, null);
});

test('clinical trial adapter: only valid NCT identifiers and published fields are accepted', () => {
  const html =
    jsonLd({
      '@type': 'MedicalStudy',
      name: 'Trial with identifier objects',
      sponsor: 'Example Sponsor',
      status: 'Completed',
      identifier: [{ value: 'NCT04906460' }, 'NCT04906461', 'EUCT2024-0001', 'not-an-id'],
    }) +
    '<script>self.__next_f.push([1,"{\\"lastUpdated\\":\\"2026-12-01T10:00:00.000Z\\"}"])</script>';
  const ext = extractClinicalTrial(html);
  assert.equal(ext.ok, true);
  assert.deepEqual(ext.trial.nctIds, ['NCT04906460', 'NCT04906461']);
  assert.equal(ext.trial.status, 'Completed');
  assert.equal(ext.updatedAt, '2026-12-01T10:00:00.000Z');
});

test('clinical trial adapter: "Last updated" UI labels are skipped when reading dates', () => {
  const html =
    jsonLd({ '@type': 'MedicalStudy', name: 'Date order trial', sponsor: 'S', status: 'Active' }) +
    '<script>self.__next_f.push([1,"{\\"lastUpdated\\":\\"Last updated\\"}"])</script>' +
    '<script>self.__next_f.push([1,"{\\"lastUpdated\\":\\"2026-11-05\\"}"])</script>';
  const ext = extractClinicalTrial(html);
  assert.equal(ext.updatedAt, '2026-11-05');
});

test('clinical trial adapter: missing or malformed metadata reports issues without throwing', () => {
  const missing = extractClinicalTrial('<html><body>No structured data</body></html>');
  assert.equal(missing.ok, false);
  assert.equal(missing.trial, null);
  assert.deepEqual(missing.issues, ['missing_medical_study_jsonld']);

  const partial = extractClinicalTrial(jsonLd({ '@type': 'MedicalStudy', identifier: 'NCT04906460' }));
  assert.equal(partial.ok, false);
  assert.deepEqual(partial.issues, ['missing_study_title', 'missing_sponsor', 'missing_status']);

  const malformed = extractClinicalTrial('<script type="application/ld+json">{not json</script>');
  assert.equal(malformed.ok, false);
  assert.deepEqual(malformed.issues, ['missing_medical_study_jsonld']);
});

test('dictionary adapter: real public term sample (exon skipping)', () => {
  const ext = extractDictionaryTerm(fixture('dictionary-exon-skipping.html'));
  assert.equal(ext.adapter, 'dictionary');
  assert.equal(ext.ok, true);
  assert.deepEqual(ext.issues, []);
  assert.equal(ext.term.name, 'Exon Skipping');
  assert.match(ext.term.definition, /^Exon Skipping in Duchenne \(DMD\) aims to restore the dystrophin reading frame/);
});

test('dictionary adapter: synthetic definition is trimmed and missing definition is reported', () => {
  const ok = extractDictionaryTerm(jsonLd({ '@type': 'DefinedTerm', name: '  Exon 44  ', description: '  Deletion of exon 44.  ' }));
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.term, { name: 'Exon 44', definition: 'Deletion of exon 44.' });

  const bad = extractDictionaryTerm(jsonLd({ '@type': 'DefinedTerm', name: 'Exon 51' }));
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.issues, ['missing_definition']);

  const none = extractDictionaryTerm('<html></html>');
  assert.equal(none.ok, false);
  assert.deepEqual(none.issues, ['missing_defined_term_jsonld']);
});

test('exon tool adapter: real public tool sample with verified related links only', () => {
  const url = 'https://dmdwarrior.com/duchenne-exon-deletion-tool/exon-44-deletion';
  const inventoryUrlSet = new Set([
    'https://dmdwarrior.com/what-is-exon-deletion-in-duchenne-muscular-dystrophy-dmd',
    'https://dmdwarrior.com/what-is-exon-skipping-and-how-does-it-work',
    'https://example.com/not-our-site',
  ]);
  const ext = extractExonTool(fixture('exon-tool-exon-44.html'), { url, inventoryUrlSet });
  assert.equal(ext.adapter, 'exon_tool');
  assert.equal(ext.ok, true);
  assert.deepEqual(ext.issues, []);
  assert.equal(ext.tool.name, 'Duchenne Exon Deletion Tool');
  assert.match(ext.tool.description, /reading-frame rule/);
  assert.equal(ext.tool.applicationCategory, 'HealthApplication');
  assert.deepEqual(ext.tool.relatedLinks, [
    'https://dmdwarrior.com/what-is-exon-deletion-in-duchenne-muscular-dystrophy-dmd',
    'https://dmdwarrior.com/what-is-exon-skipping-and-how-does-it-work',
  ]);
  // Unverified inventory URLs are dropped too.
  const filtered = extractExonTool(fixture('exon-tool-exon-44.html'), { url, inventoryUrlSet: new Set([inventoryUrlSet.values().next().value]) });
  assert.deepEqual(filtered.tool.relatedLinks, ['https://dmdwarrior.com/what-is-exon-deletion-in-duchenne-muscular-dystrophy-dmd']);
});

test('exon tool adapter: no inventory means no related links; broken page fails safely', () => {
  const html = jsonLd({ '@type': 'WebApplication', name: 'Tool', description: 'Desc' });
  const noInv = extractExonTool(html, { url: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/exon-44-deletion', inventoryUrlSet: null });
  assert.equal(noInv.ok, true);
  assert.deepEqual(noInv.tool.relatedLinks, []);

  const broken = extractExonTool('<html><body>No app metadata</body></html>', { url: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/root' });
  assert.equal(broken.ok, false);
  assert.equal(broken.tool, null);
  assert.deepEqual(broken.issues, ['missing_web_application_jsonld']);
});

test('adapter dispatcher isolates unsupported and malformed sources', () => {
  assert.equal(runAppAdapter({ source_type: 'unknown', html: '<html></html>' }).issues[0], 'no_adapter');
  const ct = runAppAdapter({ source_type: 'clinical_trial', html: '<html></html>' });
  assert.equal(ct.adapter, 'clinical_trial');
  assert.equal(ct.ok, false);
  assert.deepEqual(ct.issues, ['missing_medical_study_jsonld']);
  const dict = runAppAdapter({ source_type: 'dictionary', html: fixture('dictionary-exon-skipping.html') });
  assert.equal(dict.ok, true);
});
