import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp, createMemoryRateLimiter } from '../../src/server/app.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';

function listen(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        base: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

const fakeEngine = {
  calls: [],
  async search(query, opts) {
    this.calls.push({ query, opts });
    return { status: 'ok', locale: opts.locale, mode: 'hybrid', results: [] };
  },
};

function makeApp() {
  return createApp({
    engine: fakeEngine,
    healthInfo: () => ({ ready: true, index_version: 'phase4-full-v1', documents: 9030, chunks: 40736, modelReady: true }),
    config: { mode: 'hybrid', publicDir: undefined },
    limiter: createMemoryRateLimiter({ max: 0 }),
  });
}

test('GET / serves the localized UI shell with noindex headers and scoped assets', async () => {
  const srv = await listen(makeApp());
  try {
    const res = await fetch(`${srv.base}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('x-robots-tag'), /noindex/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    const html = await res.text();
    assert.match(html, /<meta name="robots" content="noindex, nofollow, noarchive">/);
    assert.match(html, /<div id="ddw-app"><\/div>/);
    assert.match(html, /href="\/ui\/app\.css"/);
    assert.match(html, /src="\/ui\/page\.js"/);
    assert.doesNotMatch(html, /<script>[\s\S]*<\/script>/, 'no inline script on standalone page');
  } finally {
    await srv.close();
  }
});

test('all 10 locale files and UI/embed assets are served with correct types and headers', async () => {
  const srv = await listen(makeApp());
  try {
    for (const locale of SUPPORTED_LOCALES) {
      const res = await fetch(`${srv.base}/ui/locales/${locale}.json`);
      assert.equal(res.status, 200, locale);
      assert.match(res.headers.get('content-type'), /application\/json/);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=600');
      assert.match(res.headers.get('x-robots-tag'), /noindex/);
      const data = await res.json();
      assert.equal(data.languageName.trim().length > 0, true);
      if (locale === 'ar') assert.equal(data.dir, 'rtl');
    }
    const assets = [
      ['/ui/app.css', /text\/css/],
      ['/ui/ui-core.js', /javascript/],
      ['/ui/ui-app.js', /javascript/],
      ['/ui/page.js', /javascript/],
      ['/embed/loader.js', /javascript/],
      ['/embed/widget.js', /javascript/],
    ];
    for (const [asset, type] of assets) {
      const res = await fetch(`${srv.base}${asset}`);
      assert.equal(res.status, 200, asset);
      assert.match(res.headers.get('content-type'), type, asset);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=3600', asset);
      assert.match(res.headers.get('x-robots-tag'), /noindex/, asset);
    }
  } finally {
    await srv.close();
  }
});

test('robots.txt blocks indexing and the WordPress staging preview keeps canonical/hreflang tags', async () => {
  const srv = await listen(makeApp());
  try {
    const robots = await fetch(`${srv.base}/robots.txt`);
    assert.equal(robots.status, 200);
    assert.match(robots.headers.get('content-type'), /text\/plain/);
    assert.match(robots.headers.get('x-robots-tag'), /noindex/);
    assert.equal(await robots.text(), 'User-agent: *\nDisallow: /\n');

    const preview = await fetch(`${srv.base}/preview/wordpress`);
    assert.equal(preview.status, 200);
    assert.equal(preview.headers.get('cache-control'), 'no-store');
    assert.match(preview.headers.get('x-robots-tag'), /noindex/);
    const html = await preview.text();
    assert.match(html, /<meta name="robots" content="noindex, nofollow, noarchive">/);
    assert.match(html, /data-preview-tag="canonical"/);
    assert.match(html, /data-preview-tag="hreflang"/);
    assert.match(html, /data-dmdwarrior-ai/);
    assert.match(html, /src="\/embed\/loader\.js"/);
    assert.match(html, /Staging preview/);
  } finally {
    await srv.close();
  }
});

test('static routes reject path traversal and missing files with 404 JSON', async () => {
  const srv = await listen(makeApp());
  try {
    for (const url of [
      '/ui/%2e%2e/package.json',
      '/ui/..%2f..%2fpackage.json',
      '/embed/%2e%2e/%2e%2e/package.json',
      '/ui/missing.js',
      '/embed/missing.js',
    ]) {
      const res = await fetch(`${srv.base}${url}`);
      assert.equal(res.status, 404, url);
      const text = await res.text();
      assert.doesNotMatch(text, /dmdwarrior-ai@|"dependencies"/, url);
      assert.equal(JSON.parse(text).error, 'not_found', url);
    }
  } finally {
    await srv.close();
  }
});

test('existing API and health routes keep working with the UI enabled', async () => {
  const srv = await listen(makeApp());
  try {
    const health = await fetch(`${srv.base}/health`);
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.status, 'ok');
    assert.equal(healthBody.index_version, 'phase4-full-v1');
    assert.match(health.headers.get('x-robots-tag'), /noindex/);

    const search = await fetch(`${srv.base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'exon 44', locale: 'en', limit: 3 }),
    });
    assert.equal(search.status, 200);
    assert.equal(search.headers.get('cache-control'), 'no-store');
    assert.equal(fakeEngine.calls.at(-1).query, 'exon 44');

    const missing = await fetch(`${srv.base}/does-not-exist`);
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('cache-control'), 'no-store');
  } finally {
    await srv.close();
  }
});
