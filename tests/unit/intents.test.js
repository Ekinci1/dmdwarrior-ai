import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyQueryIntent, QUERY_INTENTS } from '../../src/search/intents.js';

test('query intent classification covers all approved categories', () => {
  assert.equal(QUERY_INTENTS.length, 12);
  const cases = [
    ['NCT06138639', 'en', 'exact_nct'],
    ['CK nedir?', 'tr', 'medical_term'],
    ['Ekzon 44 delesyonu', 'tr', 'exon_variant'],
    ['Türkiye\'deki klinik araştırmalar', 'tr', 'country_clinical_research'],
    ['Satellos hakkında son gelişmeler', 'tr', 'research_news'],
    ['How can Duchenne families manage daily care?', 'en', 'daily_care'],
    ['ELEVIDYS', 'en', 'exact_drug_treatment'],
    ['What is exon skipping in Duchenne muscular dystrophy?', 'en', 'medical_term'],
    ['was ist eine Exon-44-Deletion?', 'de', 'exon_variant'],
    ['What is a nonsense mutation?', 'en', 'medical_term'],
    ['Aziz\'in hikayesi', 'tr', 'patient_story'],
    ['Duchenne clinical trials in Turkey', 'en', 'country_clinical_research'],
  ];
  for (const [query, locale, expected] of cases) {
    const result = classifyQueryIntent(query, locale);
    assert.equal(result.primary, expected, `${locale}: ${query}`);
  }
  const trial = classifyQueryIntent('Türkiye\'deki klinik araştırmalar', 'tr');
  assert.ok(trial.intents.includes('clinical_trial_search'));
  assert.ok(trial.intents.includes('country_clinical_research'));
  assert.deepEqual(trial.countries, ['TR']);
  const story = classifyQueryIntent('Aziz\'in hikayesi', 'tr');
  assert.ok(story.intents.includes('patient_story'));
  assert.ok(!story.intents.includes('country_clinical_research'));
  const exon = classifyQueryIntent('Ekzon 44 delesyonu', 'tr');
  assert.deepEqual(exon.exact.exons, [{ start: 44, end: 44 }]);
  const nct = classifyQueryIntent('NCT06138639', 'en');
  assert.deepEqual(nct.exact.nct, ['NCT06138639']);
});

test('intent classification does not invent identifiers or mutate exact tokens', () => {
  const nct = classifyQueryIntent('NCT06138639 nedir?', 'tr');
  assert.deepEqual(nct.exact.nct, ['NCT06138639']);
  assert.equal(nct.primary, 'exact_nct');
  const drug = classifyQueryIntent('ELEVIDYS son gelişmeler', 'tr');
  assert.ok(drug.exact.drugs.length > 0);
  assert.equal(drug.primary, 'exact_drug_treatment');
  assert.ok(drug.intents.includes('research_news'));
});
