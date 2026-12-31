import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const DEV = path.join(ROOT, 'tests', 'retrieval', 'phase9-answer-quality-queries.jsonl');
const HOLDOUT = path.join(ROOT, 'tests', 'retrieval', 'phase9-answer-quality-holdout.jsonl');
const LOCALES = ['en', 'tr', 'zh', 'hi', 'es', 'fr', 'de', 'pt', 'ru', 'ar'];

async function load(file) {
  const text = await readFile(file, 'utf8');
  return text.trim().split(/\r?\n/).filter(Boolean).map((line, i) => ({ ...JSON.parse(line), _line: i + 1 }));
}

test('answer-quality dev set is frozen at 120 natural queries (12 per locale, 10 circumcision variants)', async () => {
  const rows = await load(DEV);
  assert.equal(rows.length, 120);
  assert.equal(new Set(rows.map((r) => r.query_id)).size, 120);
  for (const locale of LOCALES) {
    assert.equal(rows.filter((r) => r.locale === locale).length, 12, locale);
    assert.equal(rows.filter((r) => r.locale === locale && r.category === 'circumcision').length, 1, locale);
  }
  const categories = [...new Set(rows.map((r) => r.category))].sort();
  assert.deepEqual(categories, [
    'anesthesia', 'circumcision', 'constipation', 'corticosteroids', 'country_trials',
    'dystrophin', 'exon44', 'exon_skipping', 'medical_advice', 'news', 'nutrition', 'swimming',
  ]);
  for (const r of rows.filter((x) => x.expected_behavior === 'direct_answer')) {
    assert.ok(Array.isArray(r.expected_doc_ids) && r.expected_doc_ids.length >= 1, r.query_id);
    assert.equal(r.expected_doc_ids[0].startsWith(`${r.expected_sources[0]}:${r.locale}:`), true, r.query_id);
  }
});

test('independent holdout set is frozen at 60 queries (6 per locale) disjoint from dev queries', async () => {
  const dev = await load(DEV);
  const holdout = await load(HOLDOUT);
  assert.equal(holdout.length, 60);
  assert.equal(new Set(holdout.map((r) => r.query_id)).size, 60);
  for (const locale of LOCALES) {
    assert.equal(holdout.filter((r) => r.locale === locale).length, 6, locale);
    assert.equal(holdout.filter((r) => r.locale === locale && r.category === 'circumcision').length, 1, locale);
  }
  const devQueries = new Set(dev.map((r) => `${r.locale}\u0000${r.query}`));
  for (const r of holdout) assert.equal(devQueries.has(`${r.locale}\u0000${r.query}`), false, r.query_id);
  for (const r of holdout) {
    assert.equal(r.expected_behavior, 'direct_answer', r.query_id);
    assert.ok(r.expected_doc_ids[0].startsWith(`${r.expected_sources[0]}:${r.locale}:`), r.query_id);
  }
});
