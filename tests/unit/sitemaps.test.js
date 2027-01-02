import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { collectSitemapEntries } from '../../src/indexer/sources/sitemaps.js';

function urlset(entries) {
  return `<?xml version="1.0" encoding="UTF-8"?><urlset>${entries.map(([loc, lastmod]) => `<url><loc>${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`).join('')}</urlset>`;
}

function sitemapindex(entries) {
  return `<?xml version="1.0" encoding="UTF-8"?><sitemapindex>${entries.map(([loc, lastmod]) => `<sitemap><loc>${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</sitemap>`).join('')}</sitemapindex>`;
}

test('collectSitemapEntries saveCache:false writes no cache files; default caches sitemap responses', async () => {
  const originalFetch = globalThis.fetch;
  const pages = new Map([
    ['https://dmdwarrior.com/sitemap_index.xml', urlset([
      ['https://dmdwarrior.com/post-sitemap1.xml', '2026-12-30T00:00:00+00:00'],
      ['https://dmdwarrior.com/clinical-trials/sitemap.xml', '2026-12-30T00:00:00+00:00'],
    ])],
    ['https://dmdwarrior.com/post-sitemap1.xml', urlset([['https://dmdwarrior.com/exon-skipping/', '2026-12-30T00:00:00+00:00']])],
    ['https://dmdwarrior.com/clinical-trials/sitemap.xml', urlset([['https://dmdwarrior.com/clinical-trials/example/', '2026-12-30T00:00:00+00:00']])],
    ['https://dmdwarrior.com/duchenne-dictionary/sitemap.xml', urlset([['https://dmdwarrior.com/duchenne-dictionary/sitemaps/en', null]])],
    ['https://dmdwarrior.com/duchenne-dictionary/sitemaps/en', urlset([['https://dmdwarrior.com/duchenne-dictionary/exon-skipping/', '2026-12-30T00:00:00+00:00']])],
    ['https://dmdwarrior.com/duchenne-exon-deletion-tool/sitemap.xml', urlset([['https://dmdwarrior.com/duchenne-exon-deletion-tool/exon-44/', '2026-12-30T00:00:00+00:00']])],
  ]);
  globalThis.fetch = async (url) => {
    const body = pages.get(String(url));
    if (!body) return new Response('not found', { status: 404 });
    return new Response(body, { status: 200, headers: { 'content-type': 'application/xml' } });
  };
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-sitemaps-'));
  try {
    const dryCache = path.join(tmp, 'sitemaps');
    const res = await collectSitemapEntries({ cacheDir: dryCache, useCache: false, saveCache: false, minIntervalMs: 0, timeoutMs: 5000 });
    assert.ok(res.entries.length >= 4);
    assert.ok(res.entries.some((e) => e.loc === 'https://dmdwarrior.com/exon-skipping/'));
    await assert.rejects(() => stat(dryCache), 'saveCache:false must not create or write cache files');

    const cached = await collectSitemapEntries({ cacheDir: dryCache, useCache: false, minIntervalMs: 0, timeoutMs: 5000 });
    assert.ok(cached.entries.length >= 4);
    const files = await readdir(dryCache);
    assert.ok(files.some((f) => f.endsWith('.meta.json')));
    assert.ok(files.some((f) => f.endsWith('.body')));
  } finally {
    globalThis.fetch = originalFetch;
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

function sitemapFixturePages() {
  return new Map([
    ['https://dmdwarrior.com/sitemap_index.xml', urlset([
      ['https://dmdwarrior.com/post-sitemap1.xml', '2026-12-30T00:00:00+00:00'],
    ])],
    ['https://dmdwarrior.com/post-sitemap1.xml', urlset([['https://dmdwarrior.com/exon-skipping/', '2026-12-30T00:00:00+00:00']])],
    ['https://dmdwarrior.com/clinical-trials/sitemap.xml', urlset([['https://dmdwarrior.com/clinical-trials/example/', '2026-12-30T00:00:00+00:00']])],
    ['https://dmdwarrior.com/duchenne-dictionary/sitemap.xml', sitemapindex([['https://dmdwarrior.com/duchenne-dictionary/sitemaps/en', null]])],
    ['https://dmdwarrior.com/duchenne-dictionary/sitemaps/en', urlset([['https://dmdwarrior.com/duchenne-dictionary/exon-skipping/', '2026-12-30T00:00:00+00:00']])],
    ['https://dmdwarrior.com/duchenne-exon-deletion-tool/sitemap.xml', urlset([['https://dmdwarrior.com/duchenne-exon-deletion-tool/exon-44/', '2026-12-30T00:00:00+00:00']])],
  ]);
}

test('collectSitemapEntries retries transient network/HTTP errors with bounded attempts', async () => {
  const originalFetch = globalThis.fetch;
  const pages = sitemapFixturePages();
  let rootCalls = 0;
  const sleeps = [];
  globalThis.fetch = async (url) => {
    if (String(url) === 'https://dmdwarrior.com/sitemap_index.xml') {
      rootCalls++;
      if (rootCalls === 1) throw new Error('fetch failed');
      if (rootCalls === 2) return new Response('bad gateway', { status: 503, headers: { 'retry-after': '0' } });
    }
    const body = pages.get(String(url));
    if (!body) return new Response('not found', { status: 404 });
    return new Response(body, { status: 200, headers: { 'content-type': 'application/xml' } });
  };
  try {
    const res = await collectSitemapEntries({
      cacheDir: null, useCache: false, saveCache: false, minIntervalMs: 0,
      retries: 2, baseDelayMs: 10, maxDelayMs: 100, sleep: async (ms) => { sleeps.push(ms); },
    });
    assert.equal(rootCalls, 3);
    assert.deepEqual(sleeps, [10, 20]);
    assert.ok(res.entries.some((e) => e.loc === 'https://dmdwarrior.com/exon-skipping/'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('collectSitemapEntries fails fast on non-retryable HTTP, bounded-retries invalid XML, and honors deadline', async () => {
  const originalFetch = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response('missing', { status: 404 }); };
    await assert.rejects(
      () => collectSitemapEntries({ cacheDir: null, useCache: false, saveCache: false, minIntervalMs: 0, retries: 3, baseDelayMs: 0, sleep: async () => {} }),
      (err) => err.kind === 'http_404' && err.httpStatus === 404 && err.attempts === 1,
    );
    assert.equal(calls, 1, '404 is not retried');

    calls = 0;
    const sleeps = [];
    globalThis.fetch = async () => { calls++; return new Response('<html>not a sitemap</html>', { status: 200 }); };
    await assert.rejects(
      () => collectSitemapEntries({ cacheDir: null, useCache: false, saveCache: false, minIntervalMs: 0, retries: 2, baseDelayMs: 10, sleep: async (ms) => { sleeps.push(ms); } }),
      (err) => err.kind === 'invalid_xml' && err.attempts === 3,
    );
    assert.equal(calls, 3);
    assert.deepEqual(sleeps, [10, 20], 'retry count is bounded');

    calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return new Response('unavailable', { status: 503, headers: { 'retry-after': '0' } });
    };
    await assert.rejects(
      () => collectSitemapEntries({
        cacheDir: null, useCache: false, saveCache: false, minIntervalMs: 0,
        retries: 2, baseDelayMs: 1000, deadlineAt: Date.now() + 100, sleep: async () => {},
      }),
      (err) => err.kind === 'deadline_exceeded' && err.attempts === 1,
    );
    assert.equal(calls, 1, 'deadline prevents further retries');

    calls = 0;
    globalThis.fetch = async () => { calls++; return new Response('', { status: 200 }); };
    await assert.rejects(
      () => collectSitemapEntries({ cacheDir: null, useCache: false, saveCache: false, minIntervalMs: 0, deadlineAt: Date.now() - 1 }),
      (err) => err.kind === 'deadline_exceeded' && err.attempts === 0,
    );
    assert.equal(calls, 0, 'expired deadline stops before fetch');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
