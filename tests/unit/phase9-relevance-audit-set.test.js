import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const LOCALES = ['en', 'tr', 'zh', 'hi', 'es', 'fr', 'de', 'pt', 'ru', 'ar'];
const REQUIRED_CATEGORIES = [
  'country_trials', 'trial_centers', 'active_recruiting', 'exact_nct', 'drugs_treatments',
  'research_news', 'medical_term', 'exon_deletion', 'daily_care', 'patient_story',
  'irrelevant', 'ambiguous_general', 'medical_advice',
];

test('Phase 9 real-data relevance audit query set is large, multilingual and category-complete', async () => {
  const raw = await readFile('tests/retrieval/phase9-relevance-audit.jsonl', 'utf8');
  const rows = raw.trim().split(/\r?\n/).map((line) => JSON.parse(line));
  assert.ok(rows.length >= 250, `need at least 250 audit queries, got ${rows.length}`);
  const ids = new Set();
  const byLocale = Object.fromEntries(LOCALES.map((l) => [l, 0]));
  const byCategory = {};
  for (const row of rows) {
    assert.equal(ids.has(row.query_id), false, `duplicate query_id ${row.query_id}`);
    ids.add(row.query_id);
    assert.ok(LOCALES.includes(row.locale), `valid locale ${row.locale}`);
    assert.ok(typeof row.query === 'string' && row.query.trim().length > 0);
    assert.ok(REQUIRED_CATEGORIES.includes(row.category), `known category ${row.category}`);
    assert.ok(Array.isArray(row.expected_sources), 'expected_sources array');
    assert.ok(['results', 'no_results', 'medical_advice_notice'].includes(row.expected_behavior));
    byLocale[row.locale]++;
    byCategory[row.category] = (byCategory[row.category] || 0) + 1;
  }
  for (const locale of LOCALES) assert.ok(byLocale[locale] >= 25, `${locale} has >= 25 queries`);
  for (const category of REQUIRED_CATEGORIES) assert.ok((byCategory[category] || 0) > 0, `${category} covered`);
  const expectedCountries = new Set(rows.map((r) => r.expected_country).filter(Boolean));
  assert.ok(expectedCountries.size >= 29, 'country coverage includes verified and absent countries');
  const noResultCountries = new Set(rows.filter((r) => r.category === 'country_trials' && r.expected_behavior === 'no_results').map((r) => r.expected_country));
  assert.ok(noResultCountries.size >= 5, 'queries also verify countries without verified trial locations');
  const personRows = rows.filter((r) => r.category === 'patient_story' && r.exclusive_person === true);
  assert.equal(personRows.length, 10, 'each locale has one named-person story query');
  assert.ok(personRows.every((r) => r.expected_doc_ids.length === 1));
  const recruitingRows = rows.filter((r) => r.category === 'active_recruiting' && r.expected_statuses?.includes('Recruiting'));
  assert.ok(recruitingRows.length >= 10);
  assert.ok(recruitingRows.filter((r) => r.expected_statuses.length === 1).every((r) => r.expected_statuses[0] === 'Recruiting'));
});
