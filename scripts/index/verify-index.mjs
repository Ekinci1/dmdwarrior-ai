#!/usr/bin/env node
/** Verifies the active index snapshot: schema, checksums, URLs, vectors, duplicates. */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSnapshot, resolveActiveSnapshot, sha256Hex } from '../../src/indexer/snapshot.js';
import { isAllowedUrl, validateResultUrl } from '../../src/security/url.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';
import { l2Norm } from '../../src/model/embedder.js';
import { resolveDataDir } from '../../src/config/paths.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ALLOWED_HOSTS = ['dmdwarrior.com'];
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}

async function main() {
  const dataDir = resolveDataDir({ env: process.env, rootDir: ROOT, override: arg('data-dir', null) });
  const indexRoot = path.join(dataDir, 'index');
  const write = process.argv.includes('--write');
  const { dir, active } = await resolveActiveSnapshot(indexRoot);
  const { manifest, documents, chunks, vectors, lexical, files } = await loadSnapshot(dir);
  const checks = [];
  const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail: String(detail) });

  check('active.index_version == manifest.index_version', active.index_version === manifest.index_version, `${active.index_version} / ${manifest.index_version}`);
  check('documents == manifest.doc_count', documents.length === manifest.doc_count, `${documents.length} / ${manifest.doc_count}`);
  check('chunks == manifest.chunk_count', chunks.length === manifest.chunk_count, `${chunks.length} / ${manifest.chunk_count}`);
  check('vectors length == chunks * dim', vectors.length === chunks.length * manifest.embedding_dim, `${vectors.length}`);
  check('embedding_dim == 384', manifest.embedding_dim === 384, manifest.embedding_dim);

  const docIds = new Set();
  let dupDocIds = 0;
  let dupUrls = 0;
  const urls = new Set();
  const badUrls = [];
  const badResultUrls = [];
  const emptyText = [];
  for (const d of documents) {
    if (docIds.has(d.document_id)) dupDocIds++;
    docIds.add(d.document_id);
    if (urls.has(d.url)) dupUrls++;
    urls.add(d.url);
    if (!isAllowedUrl(d.url, ALLOWED_HOSTS)) badUrls.push(d.document_id);
    try { validateResultUrl(d.url, ALLOWED_HOSTS); } catch { badResultUrls.push(d.document_id); }
    if (!d.title || !d.description) emptyText.push(d.document_id);
    if (d.status !== 'published') emptyText.push(`${d.document_id}:status`);
    if (!SUPPORTED_LOCALES.includes(d.locale)) emptyText.push(`${d.document_id}:locale`);
  }
  check('no duplicate document_id', dupDocIds === 0, `${dupDocIds} duplicates`);
  check('no duplicate URL', dupUrls === 0, `${dupUrls} duplicates`);
  check('all URLs allowed (https, dmdwarrior.com)', badUrls.length === 0, badUrls.slice(0, 5).join(', '));
  check('all URLs valid public result URLs', badResultUrls.length === 0, badResultUrls.slice(0, 5).join(', '));
  check('all docs have title/description/status/locale', emptyText.length === 0, emptyText.slice(0, 5).join(', '));

  const perLocale = Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, 0]));
  for (const d of documents) perLocale[d.locale] = (perLocale[d.locale] || 0) + 1;
  check('all 10 locales represented', SUPPORTED_LOCALES.every((l) => perLocale[l] > 0), JSON.stringify(perLocale));
  const requiredDocFields = ['document_id', 'source_type', 'source_id', 'locale', 'translation_group_id', 'url', 'title', 'description', 'content_hash', 'status', 'chunk_count'];
  const missingDocFields = documents.filter((d) => requiredDocFields.some((f) => d[f] === undefined || d[f] === null || d[f] === '')).map((d) => d.document_id);
  check('all docs have required metadata fields', missingDocFields.length === 0, missingDocFields.slice(0, 5).join(', '));
  const perType = {};
  for (const d of documents) perType[d.source_type] = (perType[d.source_type] || 0) + 1;
  check('all source types present', ['article', 'clinical_trial', 'dictionary', 'tool'].every((t) => (perType[t] || 0) > 0), JSON.stringify(perType));

  const chunkIds = new Set();
  let dupChunks = 0;
  let offsetBad = 0;
  let hashBad = 0;
  let normBad = 0;
  let orphanChunks = 0;
  let modelBad = 0;
  const docChunkCounts = new Map();
  chunks.forEach((c, i) => {
    if (chunkIds.has(c.chunk_id)) dupChunks++;
    chunkIds.add(c.chunk_id);
    if (c.vector_offset !== i * manifest.embedding_dim) offsetBad++;
    if (c.text_hash !== sha256Hex(c.text)) hashBad++;
    if (!docIds.has(c.document_id)) orphanChunks++;
    if (c.embedding_model !== `${manifest.embedding_model}@${manifest.embedding_dtype}`) modelBad++;
    const vec = vectors.subarray(i * manifest.embedding_dim, (i + 1) * manifest.embedding_dim);
    if (Math.abs(l2Norm(vec) - 1) > 0.01) normBad++;
    docChunkCounts.set(c.document_id, (docChunkCounts.get(c.document_id) || 0) + 1);
  });
  check('no duplicate chunk_id', dupChunks === 0, `${dupChunks}`);
  check('chunk vector offsets contiguous', offsetBad === 0, `${offsetBad} bad offsets`);
  check('chunk text hashes match', hashBad === 0, `${hashBad} mismatches`);
  check('no orphan chunks', orphanChunks === 0, `${orphanChunks}`);
  check('chunk embedding_model matches manifest', modelBad === 0, `${modelBad}`);
  check('all chunk vectors L2-normalized', normBad === 0, `${normBad} bad norms`);
  const chunkCountBad = documents.filter((d) => (docChunkCounts.get(d.document_id) || 0) !== d.chunk_count).map((d) => d.document_id);
  check('document chunk_count matches chunks', chunkCountBad.length === 0, chunkCountBad.slice(0, 3).join(', '));
  check('every doc has >=1 chunk', documents.every((d) => (docChunkCounts.get(d.document_id) || 0) >= 1), '');

  const hasChunkStart = documents.some((d) => d.chunk_start !== undefined);
  let rangeBad = 0;
  if (hasChunkStart) {
    let expected = 0;
    for (const d of documents) {
      if (d.chunk_start !== expected) { rangeBad++; break; }
      for (let i = d.chunk_start; i < d.chunk_start + d.chunk_count; i++) {
        if (!chunks[i] || chunks[i].document_id !== d.document_id) { rangeBad++; break; }
      }
      expected += d.chunk_count;
    }
  }
  check('document chunk ranges contiguous and aligned (if present)', rangeBad === 0, `${rangeBad} bad ranges`);
  check('compact lexical index present and valid', Boolean(lexical && manifest.files['lexical.json'] && manifest.files['lexical.bin'] && lexical.meta?.schema === 1 && lexical.meta?.binBytes === files['lexical.bin'].bytes), lexical ? `postings=${lexical.meta?.totalPostings} vocab=${lexical.meta?.totalVocab}` : 'missing');

  const failed = checks.filter((c) => !c.ok);
  const summary = {
    verifiedAt: new Date().toISOString(),
    snapshot: dir,
    index_version: manifest.index_version,
    snapshot_files: files,
    total_checks: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    checks,
    counts: { documents: documents.length, chunks: chunks.length, by_locale: perLocale, by_type: perType, vectors_bytes: files['vectors.f32'].bytes },
  };
  console.log(JSON.stringify({ snapshot: summary.snapshot, index_version: summary.index_version, total_checks: summary.total_checks, passed: summary.passed, failed: summary.failed, failed_checks: failed }, null, 2));
  if (write) {
    const outDir = path.join(dataDir, 'verify');
    await mkdir(outDir, { recursive: true });
    await writeFile(path.join(outDir, 'index-verify.json'), JSON.stringify(summary, null, 2) + '\n');
  }
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
