import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareIndexInputs } from '../../src/indexer/build.js';
import { E5_DIMENSIONS } from '../../src/model/embedder.js';

function rec(overrides) {
  return {
    document_id: 'article:en:a',
    source_type: 'article',
    source_id: 'a',
    translation_group_id: 'article:a',
    locale: 'en',
    url: 'https://dmdwarrior.com/a/',
    status: 'published',
    title: 'Title A',
    description: 'Desc A',
    content_hash: 'hash-a',
    nct_ids: [],
    chunks: [{ chunk_id: 'article:en:a#1', position: 0, text: 'Alpha exon skipping text.', text_hash: 'h1' }],
    ...overrides,
  };
}

test('prepareIndexInputs excludes unavailable/empty records and is deterministic', () => {
  const records = [
    rec({ document_id: 'article:en:b', source_id: 'b', title: 'Beta', chunks: [{ chunk_id: 'article:en:b#1', position: 0, text: 'Beta text.', text_hash: 'hb' }] }),
    rec({ document_id: 'article:en:a', source_id: 'a' }),
    rec({ document_id: 'article:en:gone', source_id: 'gone', status: 'unavailable', chunks: [] }),
    rec({ document_id: 'article:en:empty', source_id: 'empty', chunks: [] }),
  ];
  const one = prepareIndexInputs({ records, version: 'v-test' });
  const two = prepareIndexInputs({ records: [...records].reverse(), version: 'v-test' });
  assert.deepEqual(one.documents.map((d) => d.document_id), ['article:en:a', 'article:en:b']);
  assert.equal(one.counts.unavailableExcluded, 1);
  assert.equal(one.counts.skippedEmptyChunks, 1);
  assert.equal(one.chunks.length, 2);
  assert.equal(one.chunks[0].vector_offset, 0);
  assert.equal(one.chunks[1].vector_offset, E5_DIMENSIONS);
  assert.deepEqual(one.embedInputs, ['Title A\nAlpha exon skipping text.', 'Beta\nBeta text.']);
  assert.equal(one.chunks[1].embedding_model, 'Xenova/multilingual-e5-small@q8');
  assert.deepEqual(one, two);
  assert.equal(one.documents[0].index_version, 'v-test');
  assert.equal(one.documents[0].status, 'published');
  assert.equal(one.documents[0].chunk_start, 0);
  assert.equal(one.documents[0].chunk_count, 1);
  assert.equal(one.documents[1].chunk_start, 1);
  assert.equal(one.documents[1].chunk_count, 1);
});

test('prepareIndexInputs fills missing chunk text hashes and document defaults', () => {
  const records = [rec({
    chunks: [{ chunk_id: 'article:en:a#1', position: 0, text: 'no hash here' }],
    nct_ids: undefined, tags: undefined, published_at: undefined, modified_at: undefined,
  })];
  const out = prepareIndexInputs({ records, version: 'v-test' });
  assert.match(out.chunks[0].text_hash, /^[a-f0-9]{64}$/);
  assert.deepEqual(out.documents[0].nct_ids, []);
  assert.deepEqual(out.documents[0].tags, []);
  assert.equal(out.documents[0].published_at, null);
});

test('prepareIndexInputs computes exon numbers and drug alias groups for filtering', () => {
  const records = [
    rec({
      document_id: 'clinical_trial:en:wve', source_type: 'clinical_trial', source_id: 'wve-n531-forward-53-phase-1b-2',
      title: 'WVE-N531 Exon 53 Skipping Trial', description: 'FORWARD-53 trial of WVE-N531.',
    }),
    rec({
      document_id: 'dictionary:en:exon-skipping', source_type: 'dictionary', source_id: 'exon-skipping',
      title: 'What does Exon Skipping mean?', description: 'Exon skipping.',
    }),
  ];
  const out = prepareIndexInputs({ records, version: 'v-test' });
  const wve = out.documents.find((d) => d.source_id === 'wve-n531-forward-53-phase-1b-2');
  assert.deepEqual(wve.exon_numbers, [53]);
  assert.ok(wve.alias_groups.includes('wve-n531'));
  const dict = out.documents.find((d) => d.source_id === 'exon-skipping');
  assert.deepEqual(dict.exon_numbers, []);
  assert.deepEqual(dict.alias_groups, []);
});
