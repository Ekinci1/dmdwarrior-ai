import test from 'node:test';
import assert from 'node:assert/strict';
import { processPageToRecord, buildUnavailableRecord } from '../../src/indexer/page-processor.js';
import { makeEntry, makeHtml } from '../helpers/phase2.js';

test('processPageToRecord extracts metadata, chunks, NCT ids and hashes deterministically', () => {
  const entry = makeEntry({ source_id: 'demo', locale: 'en', url: 'https://dmdwarrior.com/demo/' });
  const html = makeHtml({
    title: 'Demo article about exon skipping',
    description: 'Short source description.',
    canonical: 'https://dmdwarrior.com/demo/',
    jsonLd: {
      '@type': 'NewsArticle',
      headline: 'Demo',
      datePublished: '2026-12-01T10:00:00+03:00',
      dateModified: '2026-12-02T10:00:00+03:00',
    },
  });
  const now = new Date('2026-12-30T10:00:00.000Z');
  const rec = processPageToRecord({ entry, html, now });
  assert.equal(rec.status, 'published');
  assert.equal(rec.title, 'Demo article about exon skipping');
  assert.equal(rec.description, 'Short source description.');
  assert.equal(rec.published_at, '2026-12-01T07:00:00.000Z');
  assert.equal(rec.modified_at, '2026-12-02T07:00:00.000Z');
  assert.equal(rec.canonical_matches_url, true);
  assert.equal(rec.source_lastmod, entry.lastmod);
  assert.ok(rec.chunks.length >= 1 && rec.chunks.length <= 5);
  rec.chunks.forEach((c, i) => {
    assert.equal(c.chunk_id, `article:en:demo#${i + 1}`);
    assert.equal(c.position, i);
    assert.match(c.text_hash, /^[a-f0-9]{64}$/);
    assert.doesNotMatch(c.text, /Navigation noise|Footer noise/);
  });
  assert.equal(rec.first_seen_at, now.toISOString());
  assert.equal(rec.last_fetched_at, now.toISOString());

  const second = processPageToRecord({ entry, html, now: new Date('2026-12-31T10:00:00.000Z'), previousFirstSeenAt: rec.first_seen_at });
  assert.equal(second.content_hash, rec.content_hash);
  assert.equal(second.first_seen_at, now.toISOString());
  assert.equal(second.last_fetched_at, '2026-12-31T10:00:00.000Z');
});

test('clinical trial records only take NCT ids from structured metadata (not related-study cards)', () => {
  const entry = makeEntry({
    source_type: 'clinical_trial', source_id: 'demo-trial', locale: 'en',
    url: 'https://dmdwarrior.com/clinical-trials/demo-trial',
  });
  const html = makeHtml({
    title: 'Demo Trial',
    body: 'This trial NCT04906460 mentions related study NCT99999999 in body text.',
    jsonLd: { '@graph': [{ '@type': 'MedicalStudy', identifier: 'NCT04906460', name: 'Demo' }] },
  });
  const rec = processPageToRecord({ entry, html });
  assert.deepEqual(rec.nct_ids, ['NCT04906460']);
});

test('article records add NCT ids found in body text', () => {
  const entry = makeEntry({ source_id: 'news', locale: 'en', url: 'https://dmdwarrior.com/news/' });
  const html = makeHtml({ body: 'Results from NCT04768062 and NCT04060199 were discussed.' });
  const rec = processPageToRecord({ entry, html });
  assert.deepEqual(rec.nct_ids, ['NCT04060199', 'NCT04768062']);
});

test('buildUnavailableRecord keeps history but drops chunks/status', () => {
  const entry = makeEntry();
  const rec = processPageToRecord({ entry, html: makeHtml(), now: new Date('2026-12-30T00:00:00.000Z') });
  const un = buildUnavailableRecord({ previous: rec, reason: 'http_404', httpStatus: 404, now: new Date('2026-12-31T00:00:00.000Z') });
  assert.equal(un.status, 'unavailable');
  assert.equal(un.unavailable_reason, 'http_404');
  assert.equal(un.http_status, 404);
  assert.deepEqual(un.chunks, []);
  assert.equal(un.url, rec.url);
  assert.equal(un.first_seen_at, rec.first_seen_at);
  assert.equal(un.last_verified_at, '2026-12-31T00:00:00.000Z');
});
