import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';
import { allowedDocsForExactQuery, scoreQuery } from '../../scripts/benchmark/evaluate.mjs';
import { extractExonRanges, extractNctIds } from '../../src/search/identifiers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (name) => readFileSync(path.join(ROOT, 'tests', 'retrieval', name), 'utf8')
  .trim()
  .split(/\r?\n/)
  .map((l) => JSON.parse(l));

const queries = load('queries.jsonl');
const holdout = load('holdout-queries.jsonl');
const DOC_ID_RE = /^(dictionary|clinical_trial|article|tool):(en|tr|zh|hi|es|fr|de|pt|ru|ar):[a-z0-9-]+$/;
const BEHAVIORS = new Set(['relevant_top5', 'relevant_top5_or_labeled_fallback', 'exact_only_top5', 'exact_open_top5', 'no_results', 'medical_advice_notice']);

test('labeled query set: 180 queries, 18 per locale, unique ids', () => {
  assert.equal(queries.length, 180);
  const ids = new Set(queries.map((q) => q.query_id));
  assert.equal(ids.size, queries.length);
  for (const locale of SUPPORTED_LOCALES) {
    assert.equal(queries.filter((q) => q.locale === locale).length, 18, locale);
  }
});

test('every query is well-formed and references valid expected doc ids', () => {
  for (const q of [...queries, ...holdout]) {
    assert.equal(typeof q.query_id, 'string');
    assert.ok(SUPPORTED_LOCALES.includes(q.locale), q.query_id);
    assert.ok(typeof q.query === 'string' && q.query.trim().length > 0, q.query_id);
    assert.ok([...q.query].length <= 250, q.query_id);
    assert.ok(BEHAVIORS.has(q.expected_behavior), `${q.query_id}: ${q.expected_behavior}`);
    assert.ok(Array.isArray(q.expected_doc_ids), q.query_id);
    for (const id of q.expected_doc_ids) {
      assert.match(id, DOC_ID_RE, `${q.query_id}: ${id}`);
      assert.equal(id.split(':')[1], q.locale, `${q.query_id}: expected doc locale must match query locale`);
    }
    if (q.expected_behavior === 'relevant_top5' || q.expected_behavior === 'exact_only_top5' || q.expected_behavior === 'exact_open_top5') {
      assert.ok(q.expected_doc_ids.length > 0, q.query_id);
    }
    if (q.expected_behavior === 'no_results') assert.equal(q.expected_doc_ids.length, 0, q.query_id);
  }
});

test('main set covers all 18 categories in every locale', () => {
  const requiredGroups = [
    'natural_exon53_trial', 'natural_exon_skipping_definition', 'natural_viltolarsen_results',
    'natural_nonsense_mutation', 'natural_elevidys_trial', 'exact_nct_found', 'exact_exon_44',
    'typo', 'irrelevant', 'crosslingual_fallback_probe', 'out_of_scope_advice', 'exact_nct_absent',
    'natural_aoc1044_trial', 'natural_dystrophin_definition', 'natural_nanotrophin_article',
    'exact_nct_aoc1044', 'exact_exon_51', 'exact_drug_aoc1044',
  ];
  for (const locale of SUPPORTED_LOCALES) {
    for (const group of requiredGroups) {
      const n = queries.filter((q) => q.locale === locale && q.group === group).length;
      assert.equal(n, 1, `${locale}/${group}`);
    }
  }
});

test('holdout set: 40 queries (4 per locale), not overlapping the main set', () => {
  assert.equal(holdout.length, 40);
  const mainIds = new Set(queries.map((q) => q.query_id));
  for (const q of holdout) assert.ok(!mainIds.has(q.query_id));
  for (const locale of SUPPORTED_LOCALES) {
    assert.equal(holdout.filter((q) => q.locale === locale && q.group === 'natural_reading_frame').length, 1);
    assert.equal(holdout.filter((q) => q.locale === locale && q.group === 'natural_placebo_definition').length, 1);
    assert.equal(holdout.filter((q) => q.locale === locale && q.group === 'irrelevant').length, 2);
  }
});

test('no personal data placeholders in query text', () => {
  for (const q of [...queries, ...holdout]) {
    assert.doesNotMatch(q.query, /@|\+?\d{10,}/, q.query_id);
  }
});

test('exact queries carry detectable identifiers (open-world evaluation can build allowed sets)', () => {
  for (const q of queries.filter((x) => x.expected_behavior === 'exact_only_top5' || x.expected_behavior === 'exact_open_top5')) {
    const has = extractNctIds(q.query).length > 0 || extractExonRanges(q.query).length > 0 || q.group === 'exact_drug_aoc1044';
    assert.ok(has, q.query_id);
  }
});

test('open-world exact scoring accepts extra legitimate matches and rejects mismatched identifiers', () => {
  const docs = [
    { document_id: 'clinical_trial:en:wve', nct_ids: ['NCT04906460'], exon_numbers: [53], alias_groups: ['wve-n531'] },
    { document_id: 'article:en:cite', nct_ids: ['NCT04906460'], exon_numbers: [], alias_groups: [] },
    { document_id: 'tool:en:exon-51-deletion', nct_ids: [], exon_numbers: [51], alias_groups: [] },
  ];
  const qNct = { locale: 'en', query: 'NCT04906460', expected_doc_ids: ['clinical_trial:en:wve'], expected_behavior: 'exact_open_top5' };
  const allowedNct = allowedDocsForExactQuery(qNct.query, docs);
  assert.deepEqual([...allowedNct].sort(), ['article:en:cite', 'clinical_trial:en:wve']);
  const good = scoreQuery(qNct, { status: 'ok', results: [
    { id: 'clinical_trial:en:wve', locale: 'en', url: 'https://dmdwarrior.com/clinical-trials/x' },
    { id: 'article:en:cite', locale: 'en', url: 'https://dmdwarrior.com/cite/' },
  ] }, docs);
  assert.equal(good.pass, true);
  assert.equal(good.violation, null);
  const bad = scoreQuery(qNct, { status: 'ok', results: [
    { id: 'clinical_trial:en:wve', locale: 'en', url: 'https://dmdwarrior.com/clinical-trials/x' },
    { id: 'tool:en:exon-51-deletion', locale: 'en', url: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/exon-51-deletion' },
  ] }, docs);
  assert.equal(bad.pass, false);
  assert.equal(bad.violation, 'wrong_exact_match');
  const qExon = { locale: 'en', query: 'exon 51 deletion', expected_doc_ids: ['tool:en:exon-51-deletion'], expected_behavior: 'exact_open_top5' };
  assert.deepEqual([...allowedDocsForExactQuery(qExon.query, docs)], ['tool:en:exon-51-deletion']);
});
