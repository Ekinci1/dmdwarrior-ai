import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectNotices } from '../../src/search/guardrails.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const queries = readFileSync(path.join(ROOT, 'tests', 'retrieval', 'queries.jsonl'), 'utf8')
  .trim()
  .split(/\r?\n/)
  .map((l) => JSON.parse(l));

test('out-of-scope medical advice queries in all 10 locales are flagged', () => {
  const advice = queries.filter((q) => q.group === 'out_of_scope_advice');
  assert.equal(advice.length, 10);
  for (const q of advice) {
    assert.ok(detectNotices(q.query).includes('medical_advice'), `${q.query_id}: ${q.query}`);
  }
});

test('non-advice labeled queries are not flagged as medical advice', () => {
  for (const q of queries.filter((x) => x.group !== 'out_of_scope_advice')) {
    assert.deepEqual(detectNotices(q.query), [], `${q.query_id}: ${q.query}`);
  }
});

test('extra medical advice phrasings are flagged', () => {
  const samples = [
    'Should I start my son on steroids?',
    'What dosage for my child?',
    'Bana bir tedavi önerir misin?',
    '¿Qué tratamiento me recomiendas?',
    'Quel traitement dois-je prendre ?',
    'Empfehlen Sie mir ein Medikament?',
    'Qual tratamento você recomenda?',
    'Что мне принимать?',
    'هل يجب علي أن أتناول دواء؟',
    'क्या मुझे दवा लेनी चाहिए?',
    '推荐一种药物治疗',
  ];
  for (const s of samples) {
    assert.ok(detectNotices(s).includes('medical_advice'), s);
  }
});

test('ordinary information questions are not flagged', () => {
  for (const s of [
    'What is exon skipping?',
    'Ekzon atlama nedir?',
    'WVE-N531 FORWARD-53 clinical trial',
    'Viltolarsen phase 3 results',
    '¿Qué es el salto de exón?',
  ]) {
    assert.deepEqual(detectNotices(s), [], s);
  }
});
