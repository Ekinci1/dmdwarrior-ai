import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp, createMemoryRateLimiter, validateSearchBody } from '../../src/server/app.js';
import { buildRuntime } from '../../src/server/runtime.js';
import { writeSnapshot } from '../../src/indexer/snapshot-writer.js';
import { buildLexicalIndex } from '../../src/search/lexical-index.js';

async function listen(app) {
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
    s.on('error', reject);
  });
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  return {
    base,
    close: () => new Promise((resolve) => server.close(() => resolve())),
    post: (p, body, headers = {}) => fetch(base + p, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    postRaw: (p, body, headers = {}) => fetch(base + p, { method: 'POST', headers, body }),
    get: (p) => fetch(base + p),
  };
}

function searchCallsEngine(impl) {
  const calls = [];
  return {
    calls,
    search: async (query, opts) => { calls.push({ query, opts }); return impl(query, opts); },
  };
}

test('validateSearchBody accepts valid payloads and rejects invalid ones with stable codes', () => {
  assert.deepEqual(validateSearchBody({ query: '  exon  skipping ', locale: 'tr', limit: 3 }), { ok: true, value: { query: 'exon skipping', locale: 'tr', limit: 3, sourceType: 'all' } });
  assert.deepEqual(validateSearchBody({ query: 'exon' }), { ok: true, value: { query: 'exon', locale: 'en', limit: 5, sourceType: 'all' } });
  assert.deepEqual(validateSearchBody({ query: 'exon', sourceType: 'clinical_trial' }), { ok: true, value: { query: 'exon', locale: 'en', limit: 5, sourceType: 'clinical_trial' } });
  const bad = [
    [{}, 'invalid_query'],
    [{ query: '   ' }, 'empty_query'],
    [{ query: 'x'.repeat(251) }, 'query_too_long'],
    [{ query: 42 }, 'invalid_query'],
    [{ query: 'exon', locale: 'jp' }, 'unsupported_locale'],
    [{ query: 'exon', locale: 7 }, 'unsupported_locale'],
    [{ query: 'exon', limit: 0 }, 'invalid_limit'],
    [{ query: 'exon', limit: 6 }, 'invalid_limit'],
    [{ query: 'exon', limit: 1.5 }, 'invalid_limit'],
    [{ query: 'exon', limit: '5' }, 'invalid_limit'],
    [{ query: 'exon', extra: true }, 'invalid_body'],
    [{ query: 'exon', sourceType: 'news' }, 'invalid_source_type'],
    [{ query: 'exon', sourceType: 7 }, 'invalid_source_type'],
    [null, 'invalid_body'],
    [[], 'invalid_body'],
  ];
  for (const [body, code] of bad) {
    assert.deepEqual(validateSearchBody(body), { ok: false, error: code }, JSON.stringify(body));
  }
});

test('POST /api/search returns sanitized results, applies defaults and never leaks internals or the query', async () => {
  const engine = searchCallsEngine(async () => ({
    status: 'ok',
    locale: 'tr',
    mode: 'hybrid',
    results: [{
      id: 'article:tr:demo', type: 'article', locale: 'tr', title: 'Başlık', description: 'Açıklama',
      url: 'https://dmdwarrior.com/tr/demo/', isLanguageFallback: false,
      updatedAt: '2026-12-29T21:56:40.000Z', nctIds: ['NCT04906460'],
      score: 0.99, vector: [1, 2], _debug: { secret: true },
    }],
  }));
  const app = createApp({ engine, config: { mode: 'hybrid' }, limiter: createMemoryRateLimiter({ max: 0 }) });
  const srv = await listen(app);
  try {
    const res = await srv.post('/api/search', { query: 'gizli sağlık sorusu', locale: 'tr', limit: 4 });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-powered-by'), null);
    const text = await res.text();
    assert.doesNotMatch(text, /gizli sağlık sorusu/);
    const body = JSON.parse(text);
    assert.deepEqual(body.results[0], {
      id: 'article:tr:demo', type: 'article', locale: 'tr', title: 'Başlık', description: 'Açıklama',
      url: 'https://dmdwarrior.com/tr/demo/', isLanguageFallback: false,
      updatedAt: '2026-12-29T21:56:40.000Z', nctIds: ['NCT04906460'],
    });
    assert.ok(!('score' in body.results[0]) && !('vector' in body.results[0]) && !('_debug' in body.results[0]));
    assert.deepEqual(engine.calls[0], { query: 'gizli sağlık sorusu', opts: { locale: 'tr', limit: 4, mode: 'hybrid', sourceType: 'all' } });

    await srv.post('/api/search', { query: 'x' });
    assert.deepEqual(engine.calls[1].opts, { locale: 'en', limit: 5, mode: 'hybrid', sourceType: 'all' });
    const filtered = await srv.post('/api/search', { query: 'x', sourceType: 'dictionary' });
    assert.equal(filtered.status, 200);
    assert.deepEqual(engine.calls[2].opts, { locale: 'en', limit: 5, mode: 'hybrid', sourceType: 'dictionary' });
  } finally {
    await srv.close();
  }
});

test('POST /api/search exposes only allowlisted Phase 4 app metadata and verified links', async () => {
  const engine = searchCallsEngine(async () => ({
    status: 'ok',
    locale: 'en',
    mode: 'hybrid',
    results: [
      {
        id: 'clinical_trial:en:wve-n531', type: 'clinical_trial', locale: 'en', title: 'Trial', description: 'Desc',
        url: 'https://dmdwarrior.com/clinical-trials/wve-n531', isLanguageFallback: false,
        updatedAt: '2026-12-17', nctIds: ['NCT04906460'],
        trial: {
          studyTitle: 'An Open-label Phase 1b/2 Study', sponsor: 'Wave Life Sciences', status: 'ActiveNotRecruiting',
          statusUrl: 'https://schema.org/ActiveNotRecruiting', internalEligibility: 'must not leak', nctIds: ['NCT04906460'],
        },
        termName: 'ignored on non-dictionary', relatedLinks: [{ title: 'Bad', url: 'https://evil.example/x', type: 'article' }],
        internalTrial: { secret: true },
      },
      {
        id: 'dictionary:en:exon-skipping', type: 'dictionary', locale: 'en', title: 'Exon skipping', description: 'Desc',
        url: 'https://dmdwarrior.com/duchenne-dictionary/exon-skipping', isLanguageFallback: false,
        term: { name: 'Exon Skipping', definition: 'internal definition' }, termName: 'Exon Skipping',
      },
      {
        id: 'tool:en:exon-44-deletion', type: 'tool', locale: 'en', title: 'Exon 44', description: 'Desc',
        url: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/exon-44-deletion', isLanguageFallback: false,
        tool: { mutationAnalysis: 'must not leak' },
        relatedLinks: [
          { title: 'Verified article', url: 'https://dmdwarrior.com/verified-article', type: 'article' },
          { title: 'External', url: 'https://evil.example/x', type: 'article' },
          { title: 'Bad type', url: 'https://dmdwarrior.com/x', type: 'unknown' },
          { title: 'Missing url', type: 'article' },
        ],
      },
    ],
  }));
  const app = createApp({ engine, limiter: createMemoryRateLimiter({ max: 0 }) });
  const srv = await listen(app);
  try {
    const res = await srv.post('/api/search', { query: 'exon 44 deletion' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.results[0].trial, {
      studyTitle: 'An Open-label Phase 1b/2 Study', sponsor: 'Wave Life Sciences', status: 'ActiveNotRecruiting',
      statusUrl: 'https://schema.org/ActiveNotRecruiting',
    });
    assert.equal(body.results[0].internalTrial, undefined);
    assert.equal(body.results[0].relatedLinks, undefined, 'invalid/external links are dropped');
    assert.equal(body.results[1].termName, 'Exon Skipping');
    assert.equal('term' in body.results[1], false);
    assert.deepEqual(body.results[2].relatedLinks, [
      { title: 'Verified article', url: 'https://dmdwarrior.com/verified-article', type: 'article' },
    ]);
    assert.equal('tool' in body.results[2], false);
  } finally {
    await srv.close();
  }
});

test('POST /api/search exposes sanitized optional excerpt and caps its length', async () => {
  const longExcerpt = `Exon skipping restores the reading frame. ${'More published context. '.repeat(30)}`;
  const engine = searchCallsEngine(async () => ({
    status: 'ok', locale: 'en', mode: 'hybrid',
    results: [{
      id: 'dictionary:en:exon-skipping', type: 'dictionary', locale: 'en', title: 'Exon skipping', description: 'Short description.',
      excerpt: longExcerpt, url: 'https://dmdwarrior.com/duchenne-dictionary/exon-skipping', isLanguageFallback: false,
      excerptInternal: 'do not leak',
    }],
  }));
  const app = createApp({ engine, limiter: createMemoryRateLimiter({ max: 0 }) });
  const srv = await listen(app);
  try {
    const res = await srv.post('/api/search', { query: 'exon skipping' });
    const body = await res.json();
    assert.ok(body.results[0].excerpt.startsWith('Exon skipping restores the reading frame.'));
    assert.ok(Array.from(body.results[0].excerpt).length <= 240);
    assert.equal(body.results[0].description, 'Short description.');
    assert.equal('excerptInternal' in body.results[0], false);
  } finally {
    await srv.close();
  }
});

test('POST /api/search maps no_results, notices and lexical fallback fields', async () => {
  const engine = searchCallsEngine(async () => ({ status: 'no_results', locale: 'en', mode: 'lexical', modelFallback: true, notices: ['medical_advice'], results: [] }));
  const app = createApp({ engine, limiter: createMemoryRateLimiter({ max: 0 }) });
  const srv = await listen(app);
  try {
    const res = await srv.post('/api/search', { query: 'Which medicine should I take?' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { status: 'no_results', locale: 'en', mode: 'lexical', results: [], modelFallback: true, notices: ['medical_advice'] });
  } finally {
    await srv.close();
  }
});

test('POST /api/search validates HTTP input: content type, JSON, size, schema', async () => {
  const engine = searchCallsEngine(async () => ({ status: 'no_results', locale: 'en', mode: 'hybrid', results: [] }));
  const app = createApp({ engine, config: { maxBodyBytes: 1024 }, limiter: createMemoryRateLimiter({ max: 0 }) });
  const srv = await listen(app);
  try {
    const wrongType = await srv.postRaw('/api/search', '{"query":"exon"}', { 'content-type': 'text/plain' });
    assert.equal(wrongType.status, 400);
    assert.equal((await wrongType.json()).error, 'invalid_content_type');

    const badJson = await srv.postRaw('/api/search', '{"query":', { 'content-type': 'application/json' });
    assert.equal(badJson.status, 400);
    assert.equal((await badJson.json()).error, 'invalid_json');

    const tooBig = await srv.post('/api/search', { query: 'a'.repeat(1500) });
    assert.equal(tooBig.status, 413);
    assert.equal((await tooBig.json()).error, 'payload_too_large');

    for (const [body, error] of [
      [{ query: '' }, 'empty_query'],
      [{ query: 'a'.repeat(251) }, 'query_too_long'],
      [{ query: 'exon', locale: 'xx' }, 'unsupported_locale'],
      [{ query: 'exon', limit: 9 }, 'invalid_limit'],
      [{ query: 'exon', sourceType: 'unknown' }, 'invalid_source_type'],
      [{ query: 'exon', unknown: 1 }, 'invalid_body'],
    ]) {
      const res = await srv.post('/api/search', body);
      assert.equal(res.status, 400, error);
      assert.deepEqual(await res.json(), { status: 'error', error });
    }
    assert.equal(engine.calls.length, 0, 'invalid requests must not reach the engine');
  } finally {
    await srv.close();
  }
});

test('engine failure returns 503 with Retry-After and no internal details', async () => {
  const engine = { async search() { throw new Error('secret stack detail /path'); } };
  const app = createApp({ engine, limiter: createMemoryRateLimiter({ max: 0 }) });
  const srv = await listen(app);
  try {
    const res = await srv.post('/api/search', { query: 'exon' });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('retry-after'), '5');
    const text = await res.text();
    assert.doesNotMatch(text, /secret|stack|\/path/);
    assert.deepEqual(JSON.parse(text), { status: 'error', error: 'service_unavailable' });
  } finally {
    await srv.close();
  }
});

test('rate limiter returns 429 + Retry-After and resets after the window', async () => {
  let fakeNow = 1_000_000;
  const limiter = createMemoryRateLimiter({ max: 2, windowMs: 1000, now: () => fakeNow });
  const engine = searchCallsEngine(async () => ({ status: 'no_results', locale: 'en', mode: 'hybrid', results: [] }));
  const app = createApp({ engine, limiter });
  const srv = await listen(app);
  try {
    const ok = () => srv.post('/api/search', { query: 'exon' });
    assert.equal((await ok()).status, 200);
    assert.equal((await ok()).status, 200);
    const limited = await ok();
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
    assert.deepEqual(await limited.json(), { status: 'error', error: 'rate_limited' });
    assert.equal(engine.calls.length, 2);
    fakeNow += 1500;
    assert.equal((await ok()).status, 200);
  } finally {
    await srv.close();
  }
});

test('GET /health is safe, whitelisted and reports readiness/mode; methods and unknown routes handled', async () => {
  const engine = searchCallsEngine(async () => ({ status: 'no_results', locale: 'en', mode: 'hybrid', results: [] }));
  const app = createApp({
    engine,
    limiter: createMemoryRateLimiter({ max: 0 }),
    healthInfo: () => ({ ready: true, index_version: 'v-test', documents: 10, chunks: 42, modelReady: true, secretPath: 'C:/secret', env: { TOKEN: 'x' } }),
  });
  const srv = await listen(app);
  try {
    const res = await srv.get('/health');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const text = await res.text();
    assert.doesNotMatch(text, /secret|TOKEN|C:/);
    assert.deepEqual(JSON.parse(text), { status: 'ok', service: 'dmdwarrior-ai', index_version: 'v-test', documents: 10, chunks: 42, mode: 'hybrid', modelReady: true });

    const notReady = createApp({ engine, limiter: createMemoryRateLimiter({ max: 0 }), healthInfo: () => ({ ready: false }) });
    const srv2 = await listen(notReady);
    try {
      const r = await srv2.get('/health');
      assert.equal(r.status, 503);
      assert.equal(r.headers.get('retry-after'), '5');
      assert.deepEqual(await r.json(), { status: 'initializing', service: 'dmdwarrior-ai', ready: false, phase: 'starting', modelReady: false });
    } finally { await srv2.close(); }

    const wrongHealth = await srv.post('/health', { query: 'x' });
    assert.equal(wrongHealth.status, 405);
    assert.equal(wrongHealth.headers.get('allow'), 'GET');
    assert.equal((await whatMethod(srv, 'GET', '/api/search')).status, 405);
    const missingPage = await srv.get('/nope');
    assert.equal(missingPage.status, 404);
    assert.match(missingPage.headers.get('content-type') || '', /text\/html/);
    assert.match(await missingPage.text(), /Page not found/);
    const missingApi = await srv.get('/api/nope');
    assert.equal(missingApi.status, 404);
    assert.deepEqual(await missingApi.json(), { status: 'error', error: 'not_found' });
  } finally {
    await srv.close();
  }
});

async function whatMethod(srv, method, p) {
  return fetch(srv.base + p, { method });
}

test('buildRuntime (no model) serves lexical fallback over a compact snapshot and reports it honestly', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-api-'));
  try {
    const docs = [];
    const chunks = [];
    const dim = 2;
    for (let i = 0; i < 21; i++) {
      const isTarget = i < 3;
      docs.push({
        document_id: `article:en:doc-${i}`, source_type: 'article', source_id: `doc-${i}`, locale: 'en',
        translation_group_id: `article:doc-${i}`, url: `https://dmdwarrior.com/doc-${i}/`,
        title: isTarget ? `Exon skipping therapy ${i}` : `Unrelated DMD news ${i}`,
        description: isTarget ? 'Exon skipping restores the reading frame.' : 'General research news about muscle health.',
        published_at: null, modified_at: null, nct_ids: [], tags: [], content_hash: `h${i}`, status: 'published',
        index_version: 'v1', exon_numbers: [], alias_groups: [], chunk_start: i, chunk_count: 1,
      });
      chunks.push({
        chunk_id: `article:en:doc-${i}#1`, document_id: `article:en:doc-${i}`, position: 0,
        text: isTarget ? `Exon skipping therapy restores the reading frame in Duchenne muscular dystrophy ${i}.` : `General research news about muscle health and clinical care ${i}.`,
        text_hash: `t${i}`, vector_offset: i * dim, embedding_model: 'test@q8',
      });
    }
    const vectors = new Float32Array(docs.length * dim).fill(0);
    for (let i = 0; i < docs.length; i++) vectors[i * dim] = 1;
    const lexical = buildLexicalIndex({ documents: docs, chunks });
    await writeSnapshot({
      indexRoot: path.join(tmp, 'index'), version: 'v1', documents: docs, chunks, vectors, lexical,
      manifestBase: { embedding_model: 'test-model', embedding_dtype: 'q8', embedding_dim: dim },
    });
    await writeFile(path.join(tmp, 'index', 'ACTIVE.json'), JSON.stringify({ active: 'snapshots/v1', index_version: 'v1' }));

    const runtime = await buildRuntime({ env: { DATA_DIR: tmp, MODEL_ENABLED: 'false', RATE_LIMIT_MAX: '100', SEARCH_MODE: 'hybrid' }, rootDir: process.cwd() });
    const srv = await listen(runtime.app);
    try {
      const health = await (await srv.get('/health')).json();
      assert.deepEqual(health, { status: 'ok', service: 'dmdwarrior-ai', index_version: 'v1', documents: 21, chunks: 21, mode: 'lexical', modelReady: false });

      const res = await srv.post('/api/search', { query: 'exon skipping therapy', locale: 'en', limit: 3 });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.status, 'ok');
      assert.equal(body.mode, 'lexical');
      assert.equal(body.modelFallback, true);
      assert.ok(body.results.length >= 1 && body.results.length <= 3, `no-padding result count: ${body.results.length}`);
      for (const r of body.results) {
        assert.equal(r.type, 'article');
        assert.equal(r.locale, 'en');
        assert.equal(r.isLanguageFallback, false);
        assert.match(r.url, /^https:\/\/dmdwarrior\.com\/doc-\d+\/$/);
        assert.ok(!('score' in r) && !('vector' in r));
      }

      const empty = await srv.post('/api/search', { query: 'quantum submarine', locale: 'en' });
      const emptyBody = await empty.json();
      assert.equal(empty.status, 200);
      assert.equal(emptyBody.status, 'no_results');
      assert.deepEqual(emptyBody.results, []);
    } finally {
      await srv.close();
    }
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
