import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../../src/server/runtime.js';
import { writeSnapshot } from '../../src/indexer/snapshot-writer.js';
import { buildLexicalIndex } from '../../src/search/lexical-index.js';
import { loadRuntimeSnapshot, loadRuntimeSnapshotWithFallback } from '../../src/indexer/snapshot.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';
import { LOCALE_ROUTES, canonicalUrl, escapeHtml, getLocaleMessages } from '../../src/server/seo.js';
import { APPROVED_SEO_METADATA } from '../helpers/seo-metadata.js';

const logger = { log() {}, warn() {}, error() {} };

function extractSeoMeta(html) {
  return {
    titles: [...html.matchAll(/<title>([\s\S]*?)<\/title>/g)].map((m) => m[1]),
    descriptions: [...html.matchAll(/<meta name="description" content="([^"]*)">/g)].map((m) => m[1]),
    canonical: html.match(/<link rel="canonical" href="([^"]+)">/)?.[1] || null,
  };
}

async function tmpDir() {
  return mkdtemp(path.join(os.tmpdir(), 'dmdw-availability-'));
}

function tinySnapshot(version, title) {
  const dim = 2;
  const documents = [{
    document_id: `clinical_trial:en:${version}`,
    source_type: 'clinical_trial',
    source_id: version,
    translation_group_id: `clinical_trial:${version}`,
    locale: 'en',
    url: 'https://dmdwarrior.com/clinical-trials/exon-skipping',
    title: `${title} NCT04906460`,
    description: `${title} restores the reading frame for NCT04906460.`,
    published_at: null,
    modified_at: null,
    nct_ids: ['NCT04906460'],
    tags: [],
    content_hash: `h-${version}`,
    status: 'published',
    index_version: version,
    exon_numbers: [],
    alias_groups: [],
    chunk_start: 0,
    chunk_count: 1,
    trial: { studyTitle: `${title}`, sponsor: 'Test', status: 'Recruiting', statusUrl: 'https://schema.org/Recruiting', nctIds: ['NCT04906460'] },
  }];
  const chunks = [{
    chunk_id: `clinical_trial:en:${version}#1`,
    document_id: `clinical_trial:en:${version}`,
    position: 0,
    text: `${title} restores the reading frame for NCT04906460.`,
    text_hash: `t-${version}`,
    vector_offset: 0,
    embedding_model: 'test-model@q8',
  }];
  const vectors = new Float32Array(dim);
  vectors[0] = 1;
  const lexical = buildLexicalIndex({ documents, chunks });
  return {
    documents,
    chunks,
    vectors,
    lexical,
    manifestBase: { embedding_model: 'test-model', embedding_dtype: 'q8', embedding_dim: dim },
  };
}

async function seedSnapshot(tmp, version = 'v1', title = 'Exon Skipping V1') {
  await writeSnapshot({ indexRoot: path.join(tmp, 'index'), version, ...tinySnapshot(version, title), activate: true });
}

function baseEnv(tmp, overrides = {}) {
  return {
    DATA_DIR: tmp,
    MODEL_DIR: path.join(tmp, 'model'),
    MODEL_ENABLED: 'false',
    SEARCH_MODE: 'lexical',
    INDEX_WATCH_ENABLED: 'false',
    RATE_LIMIT_MAX: '1000',
    HOST: '127.0.0.1',
    PORT: '0',
    ALLOWED_ORIGINS: 'https://dmdwarrior.com',
    KILL_SWITCH: 'false',
    ...overrides,
  };
}

async function closeServer(srv) {
  try { srv.indexHolder?.stopWatching?.(); } catch { /* noop */ }
  await new Promise((resolve) => srv.server.close(() => resolve()));
}

async function request(srv, pathname, init = {}) {
  const addr = srv.server.address();
  const res = await fetch(`http://127.0.0.1:${addr.port}${pathname}`, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* html/text */ }
  return { status: res.status, headers: res.headers, text, json };
}

function search(srv, body) {
  return request(srv, '/api/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('cold start: SSR landings, assets, SEO routes and 503 contracts are available before runtime ready', async () => {
  const tmp = await tmpDir();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let srv = null;
  try {
    await seedSnapshot(tmp);
    const loadInitialSnapshot = async (indexRoot, options) => {
      await gate;
      return loadRuntimeSnapshotWithFallback(indexRoot, options);
    };
    srv = await startServer({
      env: baseEnv(tmp),
      rootDir: process.cwd(),
      deps: { logger, loadInitialSnapshot },
    });
    // startServer must resolve once listening, while the index load is still gated.
    assert.equal(srv.runtimeState.ready, false);
    assert.equal(srv.runtimeState.phase, 'loading_index');
    assert.equal(srv.healthInfo().phase, 'loading_index');

    const health = await request(srv, '/health');
    assert.equal(health.status, 503);
    assert.equal(health.headers.get('retry-after'), '5');
    assert.deepEqual(health.json, { status: 'initializing', service: 'dmdwarrior-ai', ready: false, phase: 'loading_index', modelReady: false });

    const searchRes = await search(srv, { query: 'exon skipping', locale: 'en' });
    assert.equal(searchRes.status, 503);
    assert.equal(searchRes.headers.get('retry-after'), '5');
    assert.equal(searchRes.headers.get('cache-control'), 'no-store');
    assert.deepEqual(searchRes.json, { status: 'error', error: 'service_initializing' });

    const preflight = await request(srv, '/api/search', {
      method: 'OPTIONS',
      headers: { Origin: 'https://dmdwarrior.com', 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://dmdwarrior.com');
    assert.equal(preflight.headers.get('access-control-allow-methods'), 'POST, OPTIONS');

    // All 10 localized SSR landings, logo/H1/nav/language/theme and security/SEO headers work while loading.
    const initMeta = {};
    for (const locale of SUPPORTED_LOCALES) {
      const messages = await getLocaleMessages(locale);
      const page = await request(srv, LOCALE_ROUTES[locale]);
      assert.equal(page.status, 200, locale);
      assert.match(page.headers.get('content-type') || '', /text\/html/, locale);
      assert.equal(page.headers.get('x-robots-tag'), 'index, follow', locale);
      assert.equal(page.headers.get('cache-control'), 'public, max-age=300', locale);
      assert.match(page.headers.get('content-security-policy') || '', /'sha256-[A-Za-z0-9+/=]+'/, locale);
      assert.ok(page.text.includes(`<h1 class="ddw-header__title">${escapeHtml(messages.headerHeadline)}</h1>`), `${locale} H1`);
      assert.ok(page.text.includes('/ui/brand/dmdwarrior-logo-light.png'), `${locale} logo`);
      assert.ok(page.text.includes('class="ddw-lang"'), `${locale} language selector`);
      assert.ok(page.text.includes('class="ddw-nav"'), `${locale} nav`);
      assert.ok(page.text.includes('class="ddw-theme-switch"'), `${locale} theme switch`);
      assert.ok(!page.text.includes('service_unavailable'), `${locale} raw JSON error absent`);
      const meta = extractSeoMeta(page.text);
      assert.deepEqual(meta.titles, [escapeHtml(APPROVED_SEO_METADATA[locale].title)], `${locale} title during initialization`);
      assert.deepEqual(meta.descriptions, [escapeHtml(APPROVED_SEO_METADATA[locale].description)], `${locale} description during initialization`);
      assert.equal(meta.canonical, canonicalUrl(locale), `${locale} canonical during initialization`);
      initMeta[locale] = meta;
    }

    for (const asset of ['/ui/app.css', '/ui/page.js', '/ui/ui-app.js', '/ui/ui-core.js', '/ui/locales/en.json', '/ui/locales/tr.json', '/ui/brand/favicon-32.png', '/embed/loader.js', '/embed/launcher.css', '/embed/widget.js', '/robots.txt', '/sitemap.xml', '/preview/wordpress']) {
      const res = await request(srv, asset);
      assert.equal(res.status, 200, asset);
    }
    assert.ok(!(await request(srv, '/')).text.startsWith('{"status":"error"'));

    // Release initialization and verify the same app becomes ready without a restart.
    release();
    const ready = await srv.runtimeReady;
    assert.ok(ready);
    const healthReady = await request(srv, '/health');
    assert.equal(healthReady.status, 200);
    assert.deepEqual(healthReady.json, { status: 'ok', service: 'dmdwarrior-ai', index_version: 'v1', documents: 1, chunks: 1, mode: 'lexical', modelReady: false });
    const okSearch = await search(srv, { query: 'NCT04906460', locale: 'en' });
    assert.equal(okSearch.status, 200);
    assert.equal(okSearch.json.status, 'ok');
    assert.equal(okSearch.json.results[0].id, 'clinical_trial:en:v1');
    for (const locale of SUPPORTED_LOCALES) {
      const page = await request(srv, LOCALE_ROUTES[locale]);
      assert.equal(page.status, 200, `${locale} ready SSR`);
      assert.deepEqual(extractSeoMeta(page.text), initMeta[locale], `${locale} metadata identical initializing vs ready`);
    }
  } finally {
    release?.();
    if (srv) {
      await srv.runtimeReady.catch(() => null);
      await closeServer(srv);
    }
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('delayed initialization: model phase is reported honestly, then transitions to ready with hybrid model flag', async () => {
  const tmp = await tmpDir();
  let releaseModel;
  const modelGate = new Promise((resolve) => { releaseModel = resolve; });
  let srv = null;
  try {
    await seedSnapshot(tmp);
    const fakeEmbedder = {
      isLoaded: false,
      async load() { await modelGate; this.isLoaded = true; return 1; },
      async embedQueries(texts) {
        return texts.map(() => { const v = new Float32Array(2); v[0] = 1; return v; });
      },
      async embedPassages(texts) {
        return texts.map(() => { const v = new Float32Array(2); v[0] = 1; return v; });
      },
    };
    const t0 = performance.now();
    srv = await startServer({
      env: baseEnv(tmp, { MODEL_ENABLED: 'true', SEARCH_MODE: 'hybrid' }),
      rootDir: process.cwd(),
      deps: { logger, createEmbedder: () => fakeEmbedder },
    });
    const listenMs = performance.now() - t0;
    assert.ok(listenMs < 5000, `listen() must not wait for model/index initialization (${listenMs.toFixed(1)} ms)`);
    assert.equal(srv.runtimeState.phase, 'loading_model');
    assert.equal(srv.healthInfo().modelReady, false);

    const loadingHealth = await request(srv, '/health');
    assert.equal(loadingHealth.status, 503);
    assert.deepEqual(loadingHealth.json, { status: 'initializing', service: 'dmdwarrior-ai', ready: false, phase: 'loading_model', modelReady: false });
    const loadingSearch = await search(srv, { query: 'exon skipping', locale: 'en' });
    assert.equal(loadingSearch.status, 503);
    assert.equal(loadingSearch.headers.get('retry-after'), '5');
    assert.equal(loadingSearch.json.error, 'service_initializing');
    const landing = await request(srv, '/');
    assert.equal(landing.status, 200);
    assert.ok(landing.text.includes('<h1 class="ddw-header__title">'));

    releaseModel();
    assert.ok(await srv.runtimeReady);
    const readyHealth = await request(srv, '/health');
    assert.equal(readyHealth.status, 200);
    assert.deepEqual(readyHealth.json, { status: 'ok', service: 'dmdwarrior-ai', index_version: 'v1', documents: 1, chunks: 1, mode: 'hybrid', modelReady: true });
    const readySearch = await search(srv, { query: 'NCT04906460', locale: 'en' });
    assert.equal(readySearch.status, 200);
    assert.equal(readySearch.json.results[0].id, 'clinical_trial:en:v1');
  } finally {
    releaseModel?.();
    if (srv) {
      await srv.runtimeReady.catch(() => null);
      await closeServer(srv);
    }
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('model load failure falls back to lexical-only readiness instead of failing startup', async () => {
  const tmp = await tmpDir();
  let srv = null;
  try {
    await seedSnapshot(tmp);
    srv = await startServer({
      env: baseEnv(tmp, { MODEL_ENABLED: 'true', SEARCH_MODE: 'hybrid' }),
      rootDir: process.cwd(),
      deps: {
        logger,
        createEmbedder: () => ({ async load() { throw new Error('model files missing'); } }),
      },
    });
    assert.ok(await srv.runtimeReady);
    assert.equal(srv.runtimeState.phase, 'ready');
    assert.equal(srv.runtimeState.modelReady, false);
    const health = await request(srv, '/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.json, { status: 'ok', service: 'dmdwarrior-ai', index_version: 'v1', documents: 1, chunks: 1, mode: 'lexical', modelReady: false });
    const res = await search(srv, { query: 'NCT04906460', locale: 'en' });
    assert.equal(res.status, 200);
    assert.equal(res.json.modelFallback, true);
    assert.equal(res.json.results[0].id, 'clinical_trial:en:v1');
    assert.equal((await request(srv, '/')).status, 200);
  } finally {
    if (srv) {
      await srv.runtimeReady.catch(() => null);
      await closeServer(srv);
    }
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('failed initialization is distinguished from transient readiness and never shows raw JSON on pages', async () => {
  const tmp = await tmpDir();
  let srv = null;
  try {
    // No snapshot / LAST_GOOD in the data dir => real startup failure.
    srv = await startServer({ env: baseEnv(tmp), rootDir: process.cwd(), deps: { logger } });
    const ready = await srv.runtimeReady;
    assert.equal(ready, null);
    assert.equal(srv.runtimeState.phase, 'failed');
    assert.equal(srv.runtimeState.failed, true);
    assert.equal(srv.runtimeState.ready, false);

    const health = await request(srv, '/health');
    assert.equal(health.status, 503);
    assert.equal(health.headers.get('retry-after'), '30');
    assert.deepEqual(health.json, { status: 'unavailable', service: 'dmdwarrior-ai', ready: false, phase: 'failed', modelReady: false });

    const searchRes = await search(srv, { query: 'exon skipping', locale: 'en' });
    assert.equal(searchRes.status, 503);
    assert.equal(searchRes.headers.get('retry-after'), '30');
    assert.deepEqual(searchRes.json, { status: 'error', error: 'service_unavailable' });

    for (const locale of SUPPORTED_LOCALES) {
      const page = await request(srv, LOCALE_ROUTES[locale]);
      assert.equal(page.status, 200, locale);
      assert.match(page.headers.get('content-type') || '', /text\/html/, locale);
      assert.ok(page.text.includes('class="ddw-theme-switch"'), locale);
      assert.ok(!page.text.includes('service_unavailable'), locale);
      const meta = extractSeoMeta(page.text);
      assert.deepEqual(meta.titles, [escapeHtml(APPROVED_SEO_METADATA[locale].title)], `${locale} failed-state title`);
      assert.deepEqual(meta.descriptions, [escapeHtml(APPROVED_SEO_METADATA[locale].description)], `${locale} failed-state description`);
    }
    for (const asset of ['/ui/app.css', '/ui/page.js', '/ui/locales/en.json', '/robots.txt', '/sitemap.xml', '/preview/wordpress']) {
      assert.equal((await request(srv, asset)).status, 200, asset);
    }
    const notFound = await request(srv, '/api/nope');
    assert.equal(notFound.status, 404);
    assert.deepEqual(notFound.json, { status: 'error', error: 'not_found' });
  } finally {
    if (srv) {
      await srv.runtimeReady.catch(() => null);
      await closeServer(srv);
    }
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('hot reload keeps the previous engine serving while a candidate loads and after a rejected candidate', async () => {
  const tmp = await tmpDir();
  let releaseReload;
  const reloadGate = new Promise((resolve) => { releaseReload = resolve; });
  let reloadStartedResolve;
  const reloadStarted = new Promise((resolve) => { reloadStartedResolve = resolve; });
  let srv = null;
  try {
    await seedSnapshot(tmp, 'v1', 'Exon Skipping V1');
    const slowLoadSnapshot = async (dir) => {
      reloadStartedResolve();
      await reloadGate;
      return loadRuntimeSnapshot(dir);
    };
    srv = await startServer({
      env: baseEnv(tmp),
      rootDir: process.cwd(),
      deps: { logger, loadSnapshot: slowLoadSnapshot },
    });
    assert.ok(await srv.runtimeReady);

    // Prepare v2 and start a slow hot reload.
    await writeSnapshot({ indexRoot: path.join(tmp, 'index'), version: 'v2', ...tinySnapshot('v2', 'Exon Skipping V2'), activate: true });
    const reloadPromise = srv.runtimeController.holder.checkNow();
    await reloadStarted;

    // While reload is pending, old engine and ready health stay available.
    const healthDuring = await request(srv, '/health');
    assert.equal(healthDuring.status, 200);
    assert.equal(healthDuring.json.index_version, 'v1');
    const searchDuring = await search(srv, { query: 'NCT04906460', locale: 'en' });
    assert.equal(searchDuring.status, 200);
    assert.equal(searchDuring.json.results[0].id, 'clinical_trial:en:v1');

    releaseReload();
    const reload = await reloadPromise;
    assert.equal(reload.reloaded, true);
    const healthAfter = await request(srv, '/health');
    assert.equal(healthAfter.status, 200);
    assert.equal(healthAfter.json.index_version, 'v2');
    const searchAfter = await search(srv, { query: 'NCT04906460', locale: 'en' });
    assert.equal(searchAfter.status, 200);
    assert.equal(searchAfter.json.results[0].id, 'clinical_trial:en:v2');
    assert.equal(JSON.parse(await readFile(path.join(tmp, 'index', 'LAST_GOOD.json'), 'utf8')).index_version, 'v2');

    // A corrupt candidate must be rejected and keep v2 serving / LAST_GOOD unchanged.
    await writeSnapshot({ indexRoot: path.join(tmp, 'index'), version: 'v3', ...tinySnapshot('v3', 'Exon Skipping V3'), activate: false });
    const v3Dir = path.join(tmp, 'index', 'snapshots', 'v3');
    const vecPath = path.join(v3Dir, 'vectors.f32');
    const buf = await readFile(vecPath);
    buf[0] = buf[0] ^ 0xff;
    await writeFile(vecPath, buf);
    await writeFile(path.join(tmp, 'index', 'ACTIVE.json'), JSON.stringify({ active: 'snapshots/v3', index_version: 'v3' }));
    const rejected = await srv.runtimeController.holder.checkNow();
    assert.equal(rejected.rejected, true);
    const healthRejected = await request(srv, '/health');
    assert.equal(healthRejected.status, 200);
    assert.equal(healthRejected.json.index_version, 'v2');
    const searchRejected = await search(srv, { query: 'NCT04906460', locale: 'en' });
    assert.equal(searchRejected.status, 200);
    assert.equal(searchRejected.json.results[0].id, 'clinical_trial:en:v2');
    assert.equal(JSON.parse(await readFile(path.join(tmp, 'index', 'LAST_GOOD.json'), 'utf8')).index_version, 'v2');
  } finally {
    releaseReload?.();
    if (srv) {
      await srv.runtimeReady.catch(() => null);
      await closeServer(srv);
    }
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
