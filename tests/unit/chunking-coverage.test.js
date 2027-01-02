import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHUNKING_VERSION,
  DEFAULT_MAX_CHUNKS_SAFETY,
  chunkText,
  chunkTextFull,
  cleanMainTextForIndexing,
  maxCharsForLocale,
  splitSentenceSpans,
} from '../../src/indexer/normalize/chunk.js';
import { processPageToRecord } from '../../src/indexer/page-processor.js';
import { planIndexJob, needsChunkingUpgrade } from '../../src/indexer/job.js';
import { computePendingIndexChanges } from '../../src/indexer/pending.js';
import { assertTokenLengthWithinLimit, E5_MAX_TOKENS } from '../../src/model/embedder.js';
import { computeMigrationProgress } from '../../src/indexer/sync.js';
import { makeEntry, makeInventory, makeHtml } from '../helpers/phase2.js';

test('adaptive chunking covers start, middle and tail of long articles without silent truncation', () => {
  const sentences = [];
  for (let i = 1; i <= 70; i++) {
    sentences.push(`Sentence number ${i} explains the verified clinical evidence about Duchenne muscular dystrophy in detail.`);
  }
  sentences[0] = 'START_MARKER unique opening sentence about vamorolone.';
  sentences[35] = 'MIDDLE_MARKER unique middle sentence about exon skipping.';
  sentences[69] = 'TAIL_MARKER unique closing sentence about regulatory authorization.';
  const text = sentences.join(' ');
  const result = chunkTextFull(text, { maxChars: 700, locale: 'en' });
  assert.ok(result.chunks.length > 5, `expected dynamic chunks > 5, got ${result.chunks.length}`);
  assert.equal(result.metadata.chunking_version, CHUNKING_VERSION);
  assert.equal(result.metadata.coverage_percentage, 100);
  assert.equal(result.metadata.chunk_truncated, false);
  assert.equal(result.metadata.truncation_reason, null);
  assert.equal(result.metadata.chunk_count, result.chunks.length);
  assert.equal(result.metadata.main_text_chars, text.length);
  assert.equal(result.metadata.indexed_chars, result.metadata.content_chars);
  assert.ok(result.chunks.some((c) => c.includes('START_MARKER')));
  assert.ok(result.chunks.some((c) => c.includes('MIDDLE_MARKER')));
  assert.ok(result.chunks.some((c) => c.includes('TAIL_MARKER')));
  for (const chunk of result.chunks) assert.ok(chunk.length <= 700, `chunk length ${chunk.length}`);
  // Legacy capped wrapper still honours an explicit cap (backwards compatibility).
  const capped = chunkText(text, { maxChars: 700, maxChunks: 5 });
  assert.equal(capped.length, 5);
  assert.ok(!capped.join(' ').includes('TAIL_MARKER'));
});

test('explicit safety cap reports truncation instead of dropping content silently', () => {
  const sentence = 'This is a substantive published sentence about Duchenne muscular dystrophy treatment evidence. ';
  const text = sentence.repeat(60);
  const result = chunkTextFull(text, { maxChars: 220, maxChunksSafety: 3 });
  assert.equal(result.chunks.length, 3);
  assert.equal(result.metadata.chunk_truncated, true);
  assert.equal(result.metadata.truncation_reason, 'max_chunks_safety_limit');
  assert.ok(result.metadata.coverage_percentage < 100);
  assert.equal(result.metadata.chunk_count, 3);
  assert.equal(DEFAULT_MAX_CHUNKS_SAFETY, 128);
});

test('Chinese chunking respects the smaller character budget and preserves tail content', () => {
  const parts = [];
  for (let i = 1; i <= 80; i++) parts.push(`第${i}句说明杜氏肌营养不良症的治疗证据与临床研究结果。`);
  parts.push('末尾标记：药物已获得监管部门批准。');
  const text = parts.join('');
  const result = chunkTextFull(text, { maxChars: maxCharsForLocale('zh'), locale: 'zh' });
  assert.ok(result.chunks.length > 5);
  assert.equal(result.metadata.coverage_percentage, 100);
  assert.equal(result.metadata.chunk_truncated, false);
  assert.ok(result.chunks.some((c) => c.includes('末尾标记')));
  for (const chunk of result.chunks) assert.ok(chunk.length <= 420, `zh chunk ${chunk.length}`);
});

test('overlong sentences split at word boundaries with bounded overlap and full span coverage', () => {
  const longWords = [];
  for (let i = 0; i < 180; i++) longWords.push(`word${i}`);
  const text = longWords.join(' ');
  const result = chunkTextFull(text, { maxChars: 120, overlapChars: 30, locale: 'en' });
  assert.ok(result.chunks.length > 1);
  assert.equal(result.metadata.coverage_percentage, 100);
  assert.equal(result.metadata.chunk_truncated, false);
  assert.ok(result.chunks[0].startsWith('word0'));
  assert.ok(result.chunks[result.chunks.length - 1].includes('word179'));
});

test('boilerplate stripping removes CTA/navigation text but keeps substantive sentences', () => {
  const raw = [
    'Share via WhatsApp',
    'Table of Contents',
    'Vamorolone is a corticosteroid used to treat Duchenne muscular dystrophy.',
    'Patients should discuss the risk of side effects with their specialist.',
    'Support Our Mission.',
    'Protect Our Independence.',
    'Follow Us',
    '[Read More: Related article]',
    'Families can donate tissue samples to research registries.',
  ].join('\n');
  const cleaned = cleanMainTextForIndexing(raw, { locale: 'en' });
  assert.match(cleaned.text, /Vamorolone is a corticosteroid/);
  assert.match(cleaned.text, /discuss the risk of side effects/);
  assert.match(cleaned.text, /donate tissue samples/);
  assert.doesNotMatch(cleaned.text, /Share via WhatsApp|Support Our Mission|Follow Us|Read More|Table of Contents/);
  assert.ok(cleaned.removed_chars > 0);
});

test('sentence splitting keeps abbreviations and source labels together', () => {
  const spans = splitSentenceSpans('In October 2023, the U. S. Food and Drug Administration approved it. Next sentence follows.');
  assert.equal(spans.length, 2);
  assert.match(spans[0].text, /U\. S\. Food and Drug Administration/);
  assert.match(spans[1].text, /Next sentence/);
});

test('processPageToRecord stores chunking version, coverage metadata and article tail', () => {
  const entry = makeEntry({ source_id: 'long-coverage', locale: 'en', url: 'https://dmdwarrior.com/long-coverage/' });
  const body = Array.from({ length: 70 }, (_, i) => `Paragraph ${i + 1} describes verified Duchenne muscular dystrophy clinical evidence.`).join(' ')
    + ' FINAL_TAIL_MARKER regulatory authorization sentence.';
  const html = makeHtml({ title: 'Long coverage article', body });
  const rec = processPageToRecord({ entry, html, now: new Date('2027-01-02T00:00:00.000Z') });
  assert.equal(rec.chunking_version, CHUNKING_VERSION);
  assert.ok(rec.chunks.length > 5);
  assert.equal(rec.chunk_count, rec.chunks.length);
  assert.equal(rec.coverage_percentage, 100);
  assert.equal(rec.chunk_truncated, false);
  assert.equal(rec.truncation_reason, null);
  assert.ok(rec.main_text_chars >= rec.content_chars);
  assert.ok(rec.indexed_chars === rec.content_chars);
  assert.ok(rec.raw_main_text_chars >= rec.main_text_chars);
  assert.ok(rec.removed_boilerplate_chars >= 0);
  assert.match(rec.chunk_manifest_hash, /^[a-f0-9]{64}$/);
  assert.ok(rec.chunks.some((c) => c.text.includes('FINAL_TAIL_MARKER')));
});

test('migration planning refreshes outdated chunking version even when sitemap lastmod is unchanged', () => {
  const now = new Date('2027-01-02T12:00:00.000Z');
  const entries = [
    makeEntry({ source_id: 'old', lastmod: '2026-12-01T00:00:00+00:00' }),
    makeEntry({ source_id: 'new', lastmod: '2027-01-02T00:00:00+00:00' }),
    makeEntry({ source_id: 'changed', lastmod: '2027-01-02T00:00:00+00:00' }),
    makeEntry({ source_id: 'current', lastmod: '2026-12-01T00:00:00+00:00' }),
  ];
  const baseRec = (entry, overrides = {}) => ({
    document_id: entry.document_id,
    source_type: entry.source_type,
    locale: entry.locale,
    url: entry.url,
    status: 'published',
    title: entry.source_id,
    description: 'Demo',
    source_lastmod: entry.lastmod,
    last_verified_at: now.toISOString(),
    last_fetched_at: now.toISOString(),
    content_hash: 'h',
    chunks: [{ text: 'x' }],
    ...overrides,
  });
  const records = new Map([
    [entries[0].document_id, baseRec(entries[0], { chunking_version: undefined, coverage_percentage: 60 })],
    [entries[1].document_id, null],
    [entries[2].document_id, baseRec(entries[2], { source_lastmod: '2026-12-01T00:00:00+00:00', chunking_version: CHUNKING_VERSION })],
    [entries[3].document_id, baseRec(entries[3], { chunking_version: CHUNKING_VERSION, coverage_percentage: 100, chunk_truncated: false })],
  ]);
  records.delete(entries[1].document_id);
  assert.equal(needsChunkingUpgrade(records.get(entries[0].document_id)), true);
  assert.equal(needsChunkingUpgrade(records.get(entries[3].document_id)), false);
  const plan = planIndexJob({ inventory: makeInventory(entries), records, mode: 'incremental', now, reconcileAfterHours: 0 });
  const executed = plan.executed.map((a) => `${a.action}:${a.reason}:${a.entry?.source_id ?? a.record?.source_id}`);
  assert.ok(executed.includes('add:new:new'));
  assert.ok(executed.some((x) => x.startsWith('refresh:lastmod_changed:changed')));
  assert.ok(executed.some((x) => x.startsWith('refresh:chunking_version_upgrade:old')));
  assert.ok(!executed.some((x) => x.includes(':current')));
  // New content is prioritized ahead of chunking migration.
  const newIndex = executed.findIndex((x) => x.startsWith('add:new'));
  const migrationIndex = executed.findIndex((x) => x.includes('chunking_version_upgrade:old'));
  assert.ok(newIndex < migrationIndex, 'new content precedes migration refresh');
});

test('progressive migration batch defaults to 50 pages, respects total page limit, and preserves new-content priority', () => {
  const now = new Date('2027-01-02T12:00:00.000Z');
  const entries = [];
  for (let i = 0; i < 120; i++) entries.push(makeEntry({ source_id: `legacy-${String(i).padStart(3, '0')}` }));
  const newEntry = makeEntry({ source_id: 'brand-new', lastmod: '2027-01-02T00:00:00+00:00' });
  entries.push(newEntry);
  const records = new Map();
  for (const entry of entries.slice(0, 120)) {
    records.set(entry.document_id, {
      document_id: entry.document_id, source_type: 'article', locale: 'en', url: entry.url,
      status: 'published', title: entry.source_id, description: 'x', source_lastmod: entry.lastmod,
      last_verified_at: now.toISOString(), last_fetched_at: now.toISOString(), content_hash: 'h', chunks: [{ text: 'x' }],
    });
  }
  // CPU-protected total page limit (50) binds before the migration cap:
  // 1 new content + 49 migration upgrades, remaining 71 legacy deferred.
  const bounded = planIndexJob({
    inventory: makeInventory(entries), records, mode: 'incremental', limit: 50, now,
    reconcileAfterHours: 0, migrationMaxPages: undefined,
  });
  assert.equal(bounded.summary.migration_batch_limit, 50);
  assert.equal(bounded.summary.reasons['add:new'], 1);
  assert.equal(bounded.executed.length, 50, 'total maxPages limit is respected');
  assert.equal(bounded.executed[0].action, 'add');
  assert.equal(bounded.executed[0].entry.source_id, 'brand-new');
  assert.equal(bounded.executed.filter((a) => a.reason === 'chunking_version_upgrade').length, 49);
  assert.equal(bounded.deferred.length, 71);
  assert.ok(bounded.deferred.every((a) => a.reason === 'chunking_version_upgrade'));

  // Without the overall limit, the migration cap itself holds at 50 upgrades.
  const capOnly = planIndexJob({
    inventory: makeInventory(entries), records, mode: 'incremental', limit: null, now,
    reconcileAfterHours: 0, migrationMaxPages: undefined,
  });
  assert.equal(capOnly.summary.migration_batch_limit, 50);
  assert.equal(capOnly.summary.migration_batch_deferred, 70);
  assert.equal(capOnly.executed.length, 51, '1 new content + 50 migration upgrades');
  assert.equal(capOnly.deferred.length, 70);
});

test('pending snapshot backlog pauses further legacy migration fetches while keeping new content priority', () => {
  const now = new Date('2027-01-02T12:00:00.000Z');
  const entries = [
    makeEntry({ source_id: 'legacy-a' }),
    makeEntry({ source_id: 'brand-new', lastmod: '2027-01-02T00:00:00+00:00' }),
  ];
  const records = new Map();
  const legacy = makeEntry({ source_id: 'legacy-a' });
  records.set(legacy.document_id, {
    document_id: legacy.document_id, source_type: 'article', locale: 'en', url: legacy.url,
    status: 'published', title: 'legacy-a', description: 'x', source_lastmod: legacy.lastmod,
    last_verified_at: now.toISOString(), last_fetched_at: now.toISOString(), content_hash: 'h', chunks: [{ text: 'x' }],
  });
  const plan = planIndexJob({
    inventory: makeInventory(entries), records, mode: 'incremental', limit: 50, now,
    reconcileAfterHours: 0, migrationPaused: true,
  });
  assert.equal(plan.summary.migration_paused, true);
  assert.equal(plan.summary.migration_batch_limit, 50);
  assert.equal(plan.executed.length, 1);
  assert.equal(plan.executed[0].action, 'add');
  assert.ok(plan.deferred.every((a) => a.reason === 'chunking_version_upgrade'));
});

test('current-version permanently truncated or incomplete records do not cause a refresh loop', () => {
  const now = new Date('2027-01-02T12:00:00.000Z');
  const entry = makeEntry({ source_id: 'safety-cap' });
  const base = {
    document_id: entry.document_id, source_type: 'article', locale: 'en', url: entry.url,
    status: 'published', title: 'x', description: 'x', source_lastmod: entry.lastmod,
    last_verified_at: now.toISOString(), last_fetched_at: now.toISOString(),
    content_hash: 'h', chunking_version: CHUNKING_VERSION, chunks: [{ text: 'x' }],
  };
  const truncated = { ...base, chunk_truncated: true, truncation_reason: 'max_chunks_safety_limit', coverage_percentage: 82 };
  const incomplete = { ...base, chunk_truncated: false, coverage_percentage: 60 };
  assert.equal(needsChunkingUpgrade(truncated), false);
  assert.equal(needsChunkingUpgrade(incomplete), false);
  assert.equal(needsChunkingUpgrade({ ...base, chunks: [] }), false);
  for (const rec of [truncated, incomplete, { ...base, chunks: [] }]) {
    const plan = planIndexJob({
      inventory: makeInventory([entry]), records: new Map([[entry.document_id, rec]]),
      mode: 'incremental', now, reconcileAfterHours: 0,
    });
    assert.equal(plan.executed.some((a) => a.reason === 'chunking_version_upgrade'), false);
    assert.ok(plan.actions.every((a) => a.action === 'skip'), 'no repeated refresh or snapshot loop');
  }
});

test('coverage exceptions stay visible and are not counted as successfully migrated', () => {
  const rec = (id, overrides = {}) => ({
    document_id: id, status: 'published', chunks: [{ text: 'x' }], ...overrides,
  });
  const records = new Map([
    ['legacy', rec('legacy', {})],
    ['ok', rec('ok', { chunking_version: CHUNKING_VERSION, coverage_percentage: 100, chunk_truncated: false })],
    ['truncated', rec('truncated', { chunking_version: CHUNKING_VERSION, coverage_percentage: 80, chunk_truncated: true, truncation_reason: 'max_chunks_safety_limit' })],
    ['low-coverage', rec('low-coverage', { chunking_version: CHUNKING_VERSION, coverage_percentage: 90, chunk_truncated: false })],
    ['empty', rec('empty', { chunking_version: CHUNKING_VERSION, coverage_percentage: 100, chunks: [] })],
    ['no-meta', rec('no-meta', { chunking_version: CHUNKING_VERSION, chunks: [{ text: 'x' }] })],
  ]);
  const progress = computeMigrationProgress({
    records, migrationMaxPages: 50, cronIntervalHours: 4, now: new Date('2027-01-02T12:00:00Z'),
  });
  assert.equal(progress.total_documents, 6);
  assert.equal(progress.migrated_documents, 1, 'only full covered current-version record counts as migrated');
  assert.equal(progress.fully_covered_documents, 1);
  assert.equal(progress.remaining_legacy_documents, 1);
  assert.equal(progress.coverage_exception_documents, 4);
  assert.equal(progress.unresolved_documents, 5);
  assert.equal(progress.truncated_documents, 1);
  assert.equal(progress.blocking_coverage_exceptions, 4);
  assert.equal(progress.coverage_gate_ready, false);
  assert.equal(progress.migration_percentage, Number(((1 / 6) * 100).toFixed(2)));
  assert.deepEqual(progress.coverage_exceptions.map((e) => e.document_id), ['empty', 'low-coverage', 'no-meta', 'truncated']);
  assert.equal(progress.coverage_exceptions.find((e) => e.document_id === 'truncated').truncation_reason, 'max_chunks_safety_limit');
  const allGood = computeMigrationProgress({
    records: new Map([['ok', rec('ok', { chunking_version: CHUNKING_VERSION, coverage_percentage: 100, chunk_truncated: false })]]),
    now: new Date('2027-01-02T12:00:00Z'),
  });
  assert.equal(allGood.migrated_documents, 1);
  assert.equal(allGood.coverage_exception_documents, 0);
  assert.equal(allGood.coverage_gate_ready, true);
});

test('embedding token guard rejects inputs over E5 limit instead of silently truncating', () => {
  assert.equal(E5_MAX_TOKENS, 512);
  assert.equal(assertTokenLengthWithinLimit(372, E5_MAX_TOKENS), true);
  assert.equal(assertTokenLengthWithinLimit(512, E5_MAX_TOKENS), true);
  assert.throws(() => assertTokenLengthWithinLimit(513, E5_MAX_TOKENS), /silent token truncation/);
  assert.throws(() => assertTokenLengthWithinLimit(0, E5_MAX_TOKENS), /Invalid tokenized sequence length/);
});

test('pending detection notices chunking version/chunk changes even with identical content hash', () => {
  const record = {
    document_id: 'article:en:a', status: 'published', content_hash: 'h1',
    url: 'https://dmdwarrior.com/a/', title: 'A', locale: 'en', source_type: 'article',
    chunking_version: CHUNKING_VERSION, chunk_manifest_hash: 'new-hash', chunks: [{ text: 'a' }, { text: 'b' }],
  };
  const oldActive = {
    document_id: 'article:en:a', content_hash: 'h1', url: 'https://dmdwarrior.com/a/',
    title: 'A', locale: 'en', source_type: 'article', chunk_count: 1,
  };
  const pending = computePendingIndexChanges({ records: new Map([[record.document_id, record]]), activeDocuments: [oldActive] });
  assert.deepEqual(pending.updateIds, ['article:en:a']);
  const matchingActive = {
    ...oldActive, chunking_version: CHUNKING_VERSION, chunk_manifest_hash: 'new-hash', chunk_count: 2,
  };
  const noPending = computePendingIndexChanges({ records: new Map([[record.document_id, record]]), activeDocuments: [matchingActive] });
  assert.deepEqual(noPending.updateIds, []);
});
