import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (name) => readFileSync(path.join(ROOT, 'tests', 'retrieval', name), 'utf8')
  .trim()
  .split(/\r?\n/)
  .map((l) => JSON.parse(l));

const queries = load('queries.jsonl');
const holdout = load('holdout-queries.jsonl');
const DOC_ID_RE = /^(dictionary|clinical_trial|article|tool):(en|tr|zh|hi|es|fr|de|pt|ru|ar):[a-z0-9-]+$/;

test('labeled query set has at least 100 queries, >=10 per locale, unique ids', () => {
  assert.ok(queries.length >= 100, `only ${queries.length}`);
  const ids = new Set(queries.map((q) => q.query_id));
  assert.equal(ids.size, queries.length);
  for (const locale of SUPPORTED_LOCALES) {
    const count = queries.filter((q) => q.locale === locale).length;
    assert.ok(count >= 10, `${locale} has only ${count}`);
  }
});

test('every query is well-formed and references valid expected doc ids', () => {
  for (const q of [...queries, ...holdout]) {
    assert.equal(typeof q.query_id, 'string');
    assert.ok(SUPPORTED_LOCALES.includes(q.locale), q.query_id);
    assert.ok(typeof q.query === 'string' && q.query.trim().length > 0, q.query_id);
    assert.ok([...q.query].length <= 250, q.query_id);
    assert.ok(Array.isArray(q.expected_doc_ids), q.query_id);
    for (const id of q.expected_doc_ids) {
      assert.match(id, DOC_ID_RE, `${q.query_id}: ${id}`);
      assert.ok(id.split(':')[1] === q.locale, `${q.query_id}: expected doc locale must match query locale`);
    }
    if (q.expected_behavior === 'relevant_top5' || q.expected_behavior === 'exact_only_top5') {
      assert.ok(q.expected_doc_ids.length > 0, q.query_id);
    }
    if (q.expected_behavior === 'no_results') assert.equal(q.expected_doc_ids.length, 0, q.query_id);
  }
});

test('query set covers required categories in every locale', () => {
  const requiredGroups = [
    'natural_exon53_trial',
    'natural_exon_skipping_definition',
    'natural_viltolarsen_results',
    'natural_nonsense_mutation',
    'natural_elevidys_trial',
    'exact_nct_found',
    'exact_exon_44',
    'typo',
    'irrelevant',
    'crosslingual_fallback_probe',
    'out_of_scope_advice',
    'exact_nct_absent',
  ];
  for (const locale of SUPPORTED_LOCALES) {
    for (const group of requiredGroups) {
      const n = queries.filter((q) => q.locale === locale && q.group === group).length;
      assert.equal(n, 1, `${locale}/${group}`);
    }
  }
});

test('holdout set has 2 queries per locale (positive + irrelevant)', () => {
  assert.equal(holdout.length, 20);
  for (const locale of SUPPORTED_LOCALES) {
    assert.equal(holdout.filter((q) => q.locale === locale && q.group === 'natural_reading_frame').length, 1);
    assert.equal(holdout.filter((q) => q.locale === locale && q.group === 'irrelevant').length, 1);
  }
});

test('query text contains no personal data placeholders', () => {
  for (const q of [...queries, ...holdout]) {
    assert.doesNotMatch(q.query, /@|\+?\d{10,}/, q.query_id);
  }
});
