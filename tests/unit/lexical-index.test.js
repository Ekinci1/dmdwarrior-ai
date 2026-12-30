import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildLexicalIndex, CompactLexicalIndex } from '../../src/search/lexical-index.js';
import { SearchEngine } from '../../src/search/engine.js';
import { writeSnapshot } from '../../src/indexer/snapshot-writer.js';
import { loadRuntimeSnapshot, resolveActiveSnapshot } from '../../src/indexer/snapshot.js';

const DIM = 2;
const DOCS = [
  {
    document_id: 'dictionary:en:exon-skipping', source_type: 'dictionary', source_id: 'exon-skipping', locale: 'en',
    translation_group_id: 'dictionary:exon-skipping', url: 'https://dmdwarrior.com/duchenne-dictionary/exon-skipping',
    title: 'Exon Skipping', description: 'Exon skipping restores the reading frame.', published_at: null, modified_at: null,
    nct_ids: [], tags: [], content_hash: 'h1', status: 'published', index_version: 't', exon_numbers: [], alias_groups: [],
    chunk_start: 0, chunk_count: 2,
  },
  {
    document_id: 'clinical_trial:en:wve', source_type: 'clinical_trial', source_id: 'wve-n531-forward-53', locale: 'en',
    translation_group_id: 'clinical_trial:wve-n531-forward-53', url: 'https://dmdwarrior.com/clinical-trials/wve-n531-forward-53',
    title: 'WVE-N531 Exon 53 Trial', description: 'FORWARD-53 trial for Duchenne.', published_at: null, modified_at: null,
    nct_ids: ['NCT04906460'], tags: [], content_hash: 'h2', status: 'published', index_version: 't', exon_numbers: [53], alias_groups: ['wve-n531'],
    chunk_start: 2, chunk_count: 1,
  },
  {
    document_id: 'dictionary:tr:exon-skipping', source_type: 'dictionary', source_id: 'exon-skipping', locale: 'tr',
    translation_group_id: 'dictionary:exon-skipping', url: 'https://dmdwarrior.com/duchenne-dictionary/tr/exon-skipping',
    title: 'Ekzon Atlama', description: 'Ekzon atlama okuma çerçevesini düzeltir.', published_at: null, modified_at: null,
    nct_ids: [], tags: [], content_hash: 'h3', status: 'published', index_version: 't', exon_numbers: [], alias_groups: [],
    chunk_start: 3, chunk_count: 1,
  },
];
const CHUNKS = [
  { chunk_id: 'dictionary:en:exon-skipping#1', document_id: 'dictionary:en:exon-skipping', position: 0, text: 'Exon skipping is a mutation-specific strategy for Duchenne muscular dystrophy.', text_hash: 'a', vector_offset: 0, embedding_model: 'test@q8' },
  { chunk_id: 'dictionary:en:exon-skipping#2', document_id: 'dictionary:en:exon-skipping', position: 1, text: 'It restores the reading frame by omitting selected exons.', text_hash: 'b', vector_offset: 2, embedding_model: 'test@q8' },
  { chunk_id: 'clinical_trial:en:wve#1', document_id: 'clinical_trial:en:wve', position: 0, text: 'WVE-N531 FORWARD-53 trial evaluates exon 53 skipping.', text_hash: 'c', vector_offset: 4, embedding_model: 'test@q8' },
  { chunk_id: 'dictionary:tr:exon-skipping#1', document_id: 'dictionary:tr:exon-skipping', position: 0, text: 'Ekzon atlama okuma çerçevesini düzeltir ve seçili ekzonları atlar.', text_hash: 'd', vector_offset: 6, embedding_model: 'test@q8' },
];
const VECTORS = new Float32Array([1, 0, 0, 1, 1, 0, 0, 1]);
const MANIFEST = { snapshot_schema: 1, index_version: 't', embedding_model: 'test', embedding_dtype: 'q8', embedding_dim: DIM, doc_count: 3, chunk_count: 4 };

test('buildLexicalIndex + CompactLexicalIndex produce BM25 scores per locale', () => {
  const built = buildLexicalIndex({ documents: DOCS, chunks: CHUNKS });
  assert.equal(built.meta.schema, 1);
  assert.ok(built.meta.locales.en.vocabSize > 0);
  assert.ok(built.meta.locales.tr.vocabSize > 0);
  assert.equal(built.meta.locales.en.chunkCount, 3);
  assert.equal(built.meta.locales.tr.chunkCount, 1);
  assert.equal(built.bin.length, built.meta.binBytes);

  const idx = new CompactLexicalIndex({ meta: built.meta, buffer: built.bin, documents: DOCS });
  const en = idx.search('en', ['exon', 'skipping'], null);
  assert.ok(en.has(0), 'dictionary:en:exon-skipping should match');
  assert.ok(!en.has(2), 'tr doc must not appear in en search');
  const tr = idx.search('tr', ['ekzon', 'atlama'], null);
  assert.deepEqual([...tr.keys()], [2]);
  assert.equal(idx.countMatchedTerms('en', ['exon', 'skipping', 'missingterm'], null), 2);
  const filtered = idx.search('en', ['exon', 'skipping'], new Set([1]));
  assert.equal(filtered.has(0), false);
  assert.ok([...filtered.keys()].every((d) => d === 1));
});

test('compact lexical engine returns the same lexical results as legacy in-memory BM25', async () => {
  const built = buildLexicalIndex({ documents: DOCS, chunks: CHUNKS });
  const compactEngine = new SearchEngine({ manifest: MANIFEST, documents: DOCS, vectors: VECTORS, lexical: { meta: built.meta, buffer: built.bin } }, { embedder: null });
  const legacyEngine = new SearchEngine({ manifest: MANIFEST, documents: DOCS, chunks: CHUNKS, vectors: VECTORS }, { embedder: null });
  assert.equal(compactEngine.usesCompactLexical, true);
  assert.equal(legacyEngine.usesCompactLexical, false);
  const options = { semanticMin: 0.5, semanticMinByLocale: {}, lexicalMin: 0.1, lexicalMinTerms: 1, relativeGap: 0.1 };
  for (const eng of [compactEngine, legacyEngine]) eng.options = { ...eng.options, ...options };
  for (const [query, locale] of [['exon skipping', 'en'], ['WVE-N531 trial', 'en'], ['ekzon atlama', 'tr'], ['unrelated football match', 'en']]) {
    const a = await compactEngine.search(query, { locale });
    const b = await legacyEngine.search(query, { locale });
    assert.equal(a.status, b.status, query);
    assert.deepEqual(a.results.map((r) => r.id), b.results.map((r) => r.id), query);
    assert.deepEqual(a.results.map((r) => r.title), b.results.map((r) => r.title), query);
  }
});

test('runtime snapshot load keeps compact lexical data and skips chunk parsing; tamper detection works', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-lex-'));
  try {
    const built = buildLexicalIndex({ documents: DOCS, chunks: CHUNKS });
    await writeSnapshot({
      indexRoot: tmp, version: 'v1', documents: DOCS, chunks: CHUNKS, vectors: VECTORS, lexical: built,
      manifestBase: { embedding_model: 'test', embedding_dtype: 'q8', embedding_dim: DIM },
    });
    const { dir } = await resolveActiveSnapshot(tmp);
    const runtime = await loadRuntimeSnapshot(dir);
    assert.equal(runtime.documents.length, 3);
    assert.equal(runtime.vectors.length, 8);
    assert.ok(runtime.lexical.meta.locales.en);
    assert.equal(runtime.lexical.buffer.length, built.bin.length);
    assert.equal('chunks' in runtime, false);
    // engine can serve lexical queries without chunks
    const engine = new SearchEngine(runtime, { embedder: null, options: { semanticMinByLocale: {}, lexicalMin: 0.1, lexicalMinTerms: 1, relativeGap: 0.1 } });
    const res = await engine.search('exon skipping', { locale: 'en' });
    assert.equal(res.status, 'ok');
    assert.equal(res.results[0].id, 'dictionary:en:exon-skipping');

    // corrupting lexical.bin must fail checksum verification
    const fs = await import('node:fs/promises');
    const binPath = path.join(dir, 'lexical.bin');
    const buf = await fs.readFile(binPath);
    buf[10] = buf[10] ^ 0xff;
    await fs.writeFile(binPath, buf);
    await assert.rejects(() => loadRuntimeSnapshot(dir), /Checksum mismatch for lexical\.bin/);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
