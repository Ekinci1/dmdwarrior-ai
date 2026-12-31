import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractVerifiedCountriesFromHtml,
  groupTrialRecords,
  mergeTrialCountries,
  normalizeCountryList,
} from '../../src/indexer/trial-countries-backfill.js';

const jsonLd = (data) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;

function trialRecord(locale, overrides = {}) {
  return {
    document_id: `clinical_trial:${locale}:demo-trial`,
    source_type: 'clinical_trial',
    source_id: 'demo-trial',
    translation_group_id: 'clinical_trial:demo-trial',
    locale,
    url: `https://dmdwarrior.com/clinical-trials/${locale === 'en' ? '' : `${locale}/`}demo-trial`,
    title: `Demo Trial ${locale}`,
    description: 'Demo trial description.',
    modified_at: '2026-12-17',
    published_at: '2026-07-03T00:00:00.000Z',
    chunks: [{ chunk_id: `clinical_trial:${locale}:demo-trial#1`, text: 'Published chunk text.' }],
    content_hash: 'hash-demo',
    trial: {
      studyTitle: 'Demo Study', sponsor: 'Demo Sponsor', status: 'Recruiting',
      statusUrl: 'https://schema.org/Recruiting', nctIds: ['NCT04906460'],
    },
    ...overrides,
  };
}

test('backfill merge only updates trial.countries and preserves all current production fields', () => {
  const rec = trialRecord('en');
  const before = JSON.stringify({ ...rec, trial: { ...rec.trial } });
  const merged = mergeTrialCountries(rec, ['tr', 'US', 'TR', 'invalid']);
  assert.equal(merged.changed, true);
  assert.deepEqual(merged.countries, ['TR', 'US']);
  assert.deepEqual(merged.record.trial.countries, ['TR', 'US']);
  assert.equal(merged.record.title, rec.title);
  assert.equal(merged.record.description, rec.description);
  assert.deepEqual(merged.record.chunks, rec.chunks);
  assert.equal(merged.record.modified_at, rec.modified_at);
  assert.equal(merged.record.published_at, rec.published_at);
  assert.equal(merged.record.content_hash, rec.content_hash);
  assert.deepEqual({ ...merged.record.trial, countries: undefined }, { ...rec.trial, countries: undefined });
  // Original record object is not mutated.
  assert.equal(JSON.stringify({ ...rec, trial: { ...rec.trial } }), before);

  const same = mergeTrialCountries(merged.record, ['US', 'TR']);
  assert.equal(same.changed, false);
  assert.equal(same.reason, 'unchanged');
});

test('backfill merge is fail-safe for missing metadata or empty verified countries', () => {
  const noTrial = trialRecord('en');
  delete noTrial.trial;
  const merged = mergeTrialCountries(noTrial, ['US']);
  assert.equal(merged.changed, false);
  assert.equal(merged.reason, 'missing_trial_metadata');

  const rec = trialRecord('tr');
  const empty = mergeTrialCountries(rec, []);
  assert.equal(empty.changed, false);
  assert.equal(empty.reason, 'no_verified_countries');
  assert.equal('countries' in rec.trial, false);
  assert.deepEqual(normalizeCountryList(['us', ' TR ', 'bad', 'US', null]), ['TR', 'US']);
});

test('backfill groups all locale records by trial and prefers the English published URL', () => {
  const records = [
    trialRecord('tr', { url: 'https://dmdwarrior.com/clinical-trials/tr/demo-trial' }),
    trialRecord('en'),
    trialRecord('de', { document_id: 'dictionary:de:x', source_type: 'dictionary', translation_group_id: 'dictionary:x' }),
  ];
  const groups = groupTrialRecords(records);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].translation_group_id, 'clinical_trial:demo-trial');
  assert.equal(groups[0].fetch_url, 'https://dmdwarrior.com/clinical-trials/demo-trial');
  assert.equal(groups[0].locale_records, 2);
  assert.deepEqual(groups[0].records.map((r) => r.locale).sort(), ['en', 'tr']);
});

test('backfill extracts verified countries from published MedicalStudy studyLocation only', () => {
  const html = jsonLd({
    '@type': 'MedicalStudy',
    name: 'Demo trial', sponsor: 'Demo', status: 'https://schema.org/Recruiting',
    identifier: 'NCT04906460',
    studyLocation: [{ '@type': 'Country', name: 'Türkiye' }, { '@type': 'Country', name: '美国' }],
  });
  const ok = extractVerifiedCountriesFromHtml(html);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.countries, ['TR', 'US']);

  const noLocations = extractVerifiedCountriesFromHtml(jsonLd({ '@type': 'MedicalStudy', name: 'No loc', sponsor: 'Demo', status: 'Recruiting' }));
  assert.equal(noLocations.ok, false);
  assert.equal(noLocations.hasStudy, true);
  assert.ok(noLocations.issues.includes('missing_verified_study_locations'));

  const noStudy = extractVerifiedCountriesFromHtml('<html><body>No JSON-LD</body></html>');
  assert.equal(noStudy.ok, false);
  assert.equal(noStudy.hasStudy, false);
});
