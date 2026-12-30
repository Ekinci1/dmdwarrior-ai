import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  createApp,
  createConcurrencyGate,
  createMemoryRateLimiter,
  parseAllowedOrigins,
  CSP_HEADER,
} from '../../src/server/app.js';

function listen(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        base: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

const okEngine = {
  calls: [],
  async search(query, opts) {
    this.calls.push({ query, opts });
    return { status: 'ok', locale: opts.locale, mode: 'hybrid', results: [] };
  },
};

function makeApp(overrides = {}) {
  return createApp({
    engine: overrides.engine || okEngine,
    healthInfo: overrides.healthInfo || (() => ({ ready: true, index_version: 'phase4-full-v1', documents: 9030, chunks: 40736, modelReady: true })),
    config: {
      allowedOrigins: ['https://dmdwarrior.com'],
      rateLimit: { max: 0 },
      ...(overrides.config || {}),
    },
    limiter: overrides.limiter,
  });
}

test('parseAllowedOrigins accepts exact https origins only and never wildcards', () => {
  assert.deepEqual(parseAllowedOrigins('https://dmdwarrior.com'), ['https://dmdwarrior.com']);
  assert.deepEqual(parseAllowedOrigins('https://dmdwarrior.com/, https://dmdwarrior.com, http://localhost:3000, *, https://user:pass@x.com, https://x.com/path?y=1, https://x.com:8443, not-a-url'), ['https://dmdwarrior.com']);
  assert.deepEqual(parseAllowedOrigins(['https://a.example', 'https://a.example']), ['https://a.example']);
  assert.deepEqual(parseAllowedOrigins(''), []);
  assert.deepEqual(parseAllowedOrigins('*'), []);
});

test('CORS: allowed origin gets exact ACAO; disallowed origin is rejected on API', async () => {
  const srv = await listen(makeApp());
  try {
    const allowed = await fetch(`${srv.base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://dmdwarrior.com' },
      body: JSON.stringify({ query: 'exon 44', locale: 'en' }),
    });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://dmdwarrior.com');
    assert.match(allowed.headers.get('vary') || '', /Origin/);
    assert.match(allowed.headers.get('access-control-expose-headers') || '', /Retry-After/);

    const denied = await fetch(`${srv.base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ query: 'exon 44', locale: 'en' }),
    });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
    assert.deepEqual(await denied.json(), { status: 'error', error: 'origin_not_allowed' });

    const noOrigin = await fetch(`${srv.base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'exon 44', locale: 'en' }),
    });
    assert.equal(noOrigin.status, 200);
    assert.equal(noOrigin.headers.get('access-control-allow-origin'), null);

    // Browsers send Origin on same-origin POST too; same-origin must always be allowed.
    const sameOrigin = await fetch(`${srv.base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv.base },
      body: JSON.stringify({ query: 'exon 44', locale: 'en' }),
    });
    assert.equal(sameOrigin.status, 200);
    assert.equal(sameOrigin.headers.get('access-control-allow-origin'), srv.base);
  } finally {
    await srv.close();
  }
});

test('CORS preflight: allowed POST preflight returns 204; disallowed/method rejected', async () => {
  const srv = await listen(makeApp());
  try {
    const preflight = await fetch(`${srv.base}/api/search`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://dmdwarrior.com',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://dmdwarrior.com');
    assert.match(preflight.headers.get('access-control-allow-methods') || '', /POST/);
    assert.match(preflight.headers.get('access-control-allow-headers') || '', /Content-Type/i);
    assert.equal(preflight.headers.get('access-control-max-age'), '600');
    assert.match(preflight.headers.get('vary') || '', /Origin/);

    const badOrigin = await fetch(`${srv.base}/api/search`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(badOrigin.status, 403);
    assert.equal(badOrigin.headers.get('access-control-allow-origin'), null);
    assert.equal((await badOrigin.json()).error, 'origin_not_allowed');

    const badMethod = await fetch(`${srv.base}/api/search`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://dmdwarrior.com', 'Access-Control-Request-Method': 'GET' },
    });
    assert.equal(badMethod.status, 403);
    assert.equal((await badMethod.json()).error, 'cors_method_not_allowed');

    const noOrigin = await fetch(`${srv.base}/api/search`, { method: 'OPTIONS' });
    assert.equal(noOrigin.status, 405);
  } finally {
    await srv.close();
  }
});

test('CORS headers are applied to static UI/locale assets served by Express for allowed origins', async () => {
  const srv = await listen(makeApp());
  try {
    for (const asset of ['/ui/app.css', '/ui/locales/en.json', '/embed/loader.js', '/embed/widget.js', '/ui/ui-core.js']) {
      const allowed = await fetch(`${srv.base}${asset}`, { headers: { Origin: 'https://dmdwarrior.com' } });
      assert.equal(allowed.status, 200, asset);
      assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://dmdwarrior.com', asset);
      assert.match(allowed.headers.get('x-content-type-options') || '', /nosniff/, asset);
      const denied = await fetch(`${srv.base}${asset}`, { headers: { Origin: 'https://evil.example' } });
      assert.equal(denied.status, 200, asset);
      assert.equal(denied.headers.get('access-control-allow-origin'), null, asset);
    }
  } finally {
    await srv.close();
  }
});

test('strict security headers and CSP are present on landing, preview, API and static responses', async () => {
  const srv = await listen(makeApp({ config: { trustProxy: 1 } }));
  try {
    const nonLanding = [
      ['/preview/wordpress', {}],
      ['/health', {}],
      ['/ui/app.css', {}],
      ['/robots.txt', {}],
      ['/sitemap.xml', {}],
      ['/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'exon 44', locale: 'en' }) }],
      ['/does-not-exist', {}],
    ];
    for (const [pathName, init] of nonLanding) {
      const res = await fetch(`${srv.base}${pathName}`, init);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff', pathName);
      assert.equal(res.headers.get('x-frame-options'), 'DENY', pathName);
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer', pathName);
      assert.match(res.headers.get('x-robots-tag') || '', /noindex/, pathName);
      assert.equal(res.headers.get('x-powered-by'), null, pathName);
      const csp = res.headers.get('content-security-policy') || '';
      assert.equal(csp, CSP_HEADER, pathName);
      assert.match(csp, /default-src 'none'/);
      assert.match(csp, /frame-ancestors 'none'/);
      assert.match(csp, /script-src 'self'/);
      assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|\*/);
      assert.match(res.headers.get('permissions-policy') || '', /camera=\(\)/, pathName);
    }

    for (const [pathName, init] of [
      ['/', {}],
      ['/tr', {}],
      ['/', { headers: { 'X-Forwarded-Proto': 'https' } }],
    ]) {
      const res = await fetch(`${srv.base}${pathName}`, init);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff', pathName);
      assert.equal(res.headers.get('x-frame-options'), 'DENY', pathName);
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer', pathName);
      assert.equal(res.headers.get('x-robots-tag'), 'index, follow', pathName);
      assert.equal(res.headers.get('x-powered-by'), null, pathName);
      const csp = res.headers.get('content-security-policy') || '';
      assert.notEqual(csp, CSP_HEADER, pathName);
      assert.match(csp, /^default-src 'none'; script-src 'self' 'sha256-[A-Za-z0-9+/=]+'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'$/, pathName);
      assert.match(csp, /default-src 'none'/);
      assert.match(csp, /frame-ancestors 'none'/);
      assert.match(csp, /script-src 'self'/);
      assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|\*/);
      assert.match(res.headers.get('permissions-policy') || '', /camera=\(\)/, pathName);
      await res.text();
      if (init.headers?.['X-Forwarded-Proto'] === 'https') {
        assert.match(res.headers.get('strict-transport-security') || '', /max-age=15552000/);
      } else {
        assert.equal(res.headers.get('strict-transport-security'), null, pathName);
      }
    }
  } finally {
    await srv.close();
  }
});

test('UI documents contain no inline script or inline style under the strict CSP', async () => {
  const srv = await listen(makeApp());
  try {
    for (const route of ['/', '/preview/wordpress']) {
      const res = await fetch(`${srv.base}${route}`);
      const text = await res.text();
      assert.doesNotMatch(text, /<script(?![^>]*\bsrc=)(?![^>]*application\/ld\+json)[^>]*>/i, route);
      assert.doesNotMatch(text, /<style\b/i, route);
      assert.doesNotMatch(text, /\son\w+\s*=/i, route);
      if (route === '/') {
        const ldMatch = text.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
        assert.ok(ldMatch, 'landing page has one JSON-LD data block');
        assert.doesNotThrow(() => JSON.parse(ldMatch[1]));
        const csp = res.headers.get('content-security-policy') || '';
        assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|\*/);
        assert.match(csp, /'sha256-[A-Za-z0-9+/=]+'/);
      } else {
        assert.doesNotMatch(text, /application\/ld\+json/);
      }
    }
  } finally {
    await srv.close();
  }
});

test('kill switch disables search (503) while health reports disabled and static UI still loads', async () => {
  const srv = await listen(makeApp({ config: { killSwitch: true } }));
  try {
    const health = await fetch(`${srv.base}/health`);
    assert.equal(health.status, 200);
    const hb = await health.json();
    assert.equal(hb.status, 'disabled');
    assert.equal(hb.mode, 'disabled');
    assert.equal(hb.modelReady, false);
    assert.equal(hb.service, 'dmdwarrior-ai');

    const search = await fetch(`${srv.base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'exon 44', locale: 'en' }),
    });
    assert.equal(search.status, 503);
    assert.equal(search.headers.get('retry-after'), '60');
    assert.deepEqual(await search.json(), { status: 'error', error: 'service_disabled' });

    const root = await fetch(`${srv.base}/`);
    assert.equal(root.status, 200);
    const preflight = await fetch(`${srv.base}/api/search`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://dmdwarrior.com', 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(preflight.status, 204);
  } finally {
    await srv.close();
  }
});

test('concurrency gate queues within limit, rejects overload and times out queued waiters', async () => {
  const gate = createConcurrencyGate({ maxConcurrent: 1, maxQueue: 1, queueTimeoutMs: 30 });
  const release1 = await gate.acquire();
  assert.deepEqual(gate.stats(), { active: 1, waiting: 0, maxConcurrent: 1, maxQueue: 1 });
  const waiter = gate.acquire();
  assert.deepEqual(gate.stats(), { active: 1, waiting: 1, maxConcurrent: 1, maxQueue: 1 });
  await assert.rejects(() => gate.acquire(), (err) => err.code === 'busy');
  await assert.rejects(() => waiter, (err) => err.code === 'queue_timeout');
  assert.deepEqual(gate.stats(), { active: 1, waiting: 0, maxConcurrent: 1, maxQueue: 1 });
  release1();
  assert.deepEqual(gate.stats(), { active: 0, waiting: 0, maxConcurrent: 1, maxQueue: 1 });

  // A queued waiter proceeds when capacity is released in time.
  const gate2 = createConcurrencyGate({ maxConcurrent: 1, maxQueue: 1, queueTimeoutMs: 500 });
  const first = await gate2.acquire();
  const second = gate2.acquire();
  first();
  const release2 = await second;
  assert.deepEqual(gate2.stats(), { active: 1, waiting: 0, maxConcurrent: 1, maxQueue: 1 });
  release2();
  assert.equal(gate2.stats().active, 0);
});

test('API backpressure returns 503 server_busy when the waiting queue is full', async () => {
  let active = 0;
  let maxActive = 0;
  const slowEngine = {
    async search(query, opts) {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 60));
      active--;
      return { status: 'no_results', locale: opts.locale, mode: 'hybrid', results: [] };
    },
  };
  const srv = await listen(makeApp({
    engine: slowEngine,
    config: { maxConcurrentSearches: 1, maxQueueSize: 1, queueTimeoutMs: 1000 },
  }));
  try {
    const post = () => fetch(`${srv.base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'exon 44', locale: 'en' }),
    });
    const responses = await Promise.all([post(), post(), post()]);
    const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 200, 503]);
    const busy = responses.find((r) => r.status === 503);
    assert.equal(busy.headers.get('retry-after'), '1');
    assert.deepEqual(await busy.json(), { status: 'error', error: 'server_busy' });
    assert.equal(maxActive, 1, 'engine never runs more than maxConcurrentSearches');
  } finally {
    await srv.close();
  }
});

test('API queue timeout returns 503 service_timeout when a search waits too long', async () => {
  const slowEngine = {
    async search(query, opts) {
      await new Promise((resolve) => setTimeout(resolve, 80));
      return { status: 'no_results', locale: opts.locale, mode: 'hybrid', results: [] };
    },
  };
  const srv = await listen(makeApp({
    engine: slowEngine,
    config: { maxConcurrentSearches: 1, maxQueueSize: 2, queueTimeoutMs: 15 },
  }));
  try {
    const post = () => fetch(`${srv.base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'exon 44', locale: 'en' }),
    });
    const responses = await Promise.all([post(), post()]);
    assert.deepEqual(responses.map((r) => r.status).sort((a, b) => a - b), [200, 503]);
    const timeout = responses.find((r) => r.status === 503);
    assert.deepEqual(await timeout.json(), { status: 'error', error: 'service_timeout' });
  } finally {
    await srv.close();
  }
});

test('injection/SSRF-style inputs are handled safely and never trigger outbound fetches or server errors', async () => {
  const seen = [];
  const engine = {
    async search(query, opts) {
      seen.push(query);
      return { status: 'no_results', locale: opts.locale, mode: 'hybrid', results: [] };
    },
  };
  const realFetch = globalThis.fetch;
  let offlineFetchCalls = 0;
  globalThis.fetch = async () => { offlineFetchCalls++; throw new Error('network disabled'); };
  const srv = await listen(makeApp({ engine }));
  try {
    const payloads = [
      '<script>alert(1)</script>',
      "exon 44' OR 1=1 --",
      'http://169.254.169.254/latest/meta-data/',
      'https://evil.example/?q=exon',
      'NCT04906460\r\nX-Injected: 1',
      'exon\u0000 44',
      '{"$gt": ""}',
    ];
    for (const payload of payloads) {
      // Use the saved pre-patch fetch to call the local test server while global fetch is disabled.
      const res = await realFetch(`${srv.base}/api/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: payload, locale: 'en' }),
      });
      assert.equal(res.status, 200, payload);
      const text = await res.text();
      assert.equal(res.headers.get('Content-Type')?.includes('application/json'), true);
      assert.equal(res.headers.get('x-injected'), null, 'CRLF payload must not become a response header');
      assert.doesNotMatch(text, /<script>alert/);
      assert.equal(text.includes('"query"'), false);
    }
    assert.equal(offlineFetchCalls, 0, 'server search path must not perform outbound network calls');
    assert.equal(seen.length, payloads.length);
    // eslint-disable-next-line no-control-regex
    assert.equal(seen.some((q) => /[\u0000-\u001F\u007F]/.test(q)), false, 'control characters are removed/collapsed before the engine');
  } finally {
    globalThis.fetch = realFetch;
    await srv.close();
  }
});

test('queries with XSS/SQLi-like payloads remain safe even when engine returns matching free text', async () => {
  const engine = {
    async search(query, opts) {
      return {
        status: 'ok',
        locale: opts.locale,
        mode: 'hybrid',
        results: [{
          id: 'article:en:demo', type: 'article', locale: 'en', title: '<img src=x onerror=alert(1)>',
          description: '<script>alert(1)</script>', url: 'https://dmdwarrior.com/demo/',
          isLanguageFallback: false, score: 0.99, vector: [1, 2], _debug: { a: 1 },
        }],
      };
    },
  };
  const srv = await listen(makeApp({ engine }));
  try {
    const res = await fetch(`${srv.base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '<script>alert(1)</script>', locale: 'en' }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type')?.includes('application/json'), true);
    const body = await res.json();
    assert.equal(body.results[0].title, '<img src=x onerror=alert(1)>');
    assert.equal('score' in body.results[0], false);
    assert.equal('vector' in body.results[0], false);
    assert.equal('_debug' in body.results[0], false);
  } finally {
    await srv.close();
  }
});

test('privacy: query text is never logged and responses set no-store without cookies', async () => {
  const secretQuery = 'gizli-hasta-sorgusu-12345';
  const engine = {
    async search(query, opts) {
      if (query.includes('boom')) throw new Error(`boom ${query}`);
      return { status: 'no_results', locale: opts.locale, mode: 'hybrid', results: [] };
    },
  };
  const srv = await listen(makeApp({ engine }));
  const logs = [];
  const original = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const level of Object.keys(original)) console[level] = (...args) => logs.push({ level, text: args.map((a) => String(a)).join(' ') });
  try {
    const ok = await fetch(`${srv.base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: secretQuery, locale: 'tr' }),
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    assert.equal(ok.headers.get('set-cookie'), null);
    await ok.text();
    const boom = await fetch(`${srv.base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: `boom ${secretQuery}`, locale: 'tr' }),
    });
    assert.equal(boom.status, 503);
    assert.equal(boom.headers.get('cache-control'), 'no-store');
    assert.equal(boom.headers.get('set-cookie'), null);
    await boom.text();
    assert.equal(logs.some((entry) => entry.text.includes(secretQuery)), false, 'query must not appear in any console log');
    assert.ok(logs.some((entry) => entry.text.includes('[api] search failed (Error)')), 'generic error class is still logged');
  } finally {
    Object.assign(console, original);
    await srv.close();
  }
});

test('body size/content-type/schema defenses reject malformed requests with stable codes', async () => {
  const srv = await listen(makeApp({ config: { maxBodyBytes: 1024 } }));
  try {
    const wrongType = await fetch(`${srv.base}/api/search`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"query":"x"}' });
    assert.equal(wrongType.status, 400);
    assert.equal((await wrongType.json()).error, 'invalid_content_type');

    const badJson = await fetch(`${srv.base}/api/search`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"query":' });
    assert.equal(badJson.status, 400);
    assert.equal((await badJson.json()).error, 'invalid_json');

    const tooBig = await fetch(`${srv.base}/api/search`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'a'.repeat(2000), locale: 'en' }),
    });
    assert.equal(tooBig.status, 413);
    assert.equal((await tooBig.json()).error, 'payload_too_large');

    const extraKeys = await fetch(`${srv.base}/api/search`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'exon 44', locale: 'en', url: 'https://evil.example' }),
    });
    assert.equal(extraKeys.status, 400);
    assert.equal((await extraKeys.json()).error, 'invalid_body');

    const badLocale = await fetch(`${srv.base}/api/search`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'exon 44', locale: 'xx' }),
    });
    assert.equal(badLocale.status, 400);
    assert.equal((await badLocale.json()).error, 'unsupported_locale');

    const badLimit = await fetch(`${srv.base}/api/search`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'exon 44', locale: 'en', limit: 6 }),
    });
    assert.equal(badLimit.status, 400);
    assert.equal((await badLimit.json()).error, 'invalid_limit');

    const tooLong = await fetch(`${srv.base}/api/search`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'a'.repeat(251), locale: 'en' }),
    });
    assert.equal(tooLong.status, 400);
    assert.equal((await tooLong.json()).error, 'query_too_long');

    const getMethod = await fetch(`${srv.base}/api/search`);
    assert.equal(getMethod.status, 405);
    assert.equal(getMethod.headers.get('allow'), 'POST');
    assert.equal((await getMethod.json()).error, 'method_not_allowed');
  } finally {
    await srv.close();
  }
});

test('rate limiter evicts stale keys and keeps bounded memory under many IPs', async () => {
  let now = 1_000;
  const limiter = createMemoryRateLimiter({ windowMs: 1000, max: 2, maxKeys: 3, now: () => now });
  const seen = [];
  const run = (ip) => new Promise((resolve) => {
    const res = {
      headers: {},
      statusCode: 200,
      setHeader(k, v) { this.headers[k] = v; return this; },
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body, headers: this.headers }); return this; },
    };
    limiter({ ip, socket: {} }, res, () => resolve({ status: 200 }));
  });
  for (let i = 0; i < 20; i++) {
    const r = await run(`10.0.0.${i}`);
    seen.push(r.status);
  }
  assert.ok(seen.every((s) => s === 200));
  // Same IP within window is limited on third request.
  await run('10.9.9.9');
  await run('10.9.9.9');
  const limited = await run('10.9.9.9');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers['Retry-After']) >= 1);
  now += 2000;
  assert.equal((await run('10.9.9.9')).status, 200, 'window reset allows the IP again');
});
