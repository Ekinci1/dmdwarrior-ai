import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { collectSitemapEntries } from '../../src/indexer/sources/sitemaps.js';

function urlset(entries) {
  return `<?xml version="1.0" encoding="UTF-8"?><urlset>${entries.map(([loc, lastmod]) => `<url><loc>${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`).join('')}</urlset>`;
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
