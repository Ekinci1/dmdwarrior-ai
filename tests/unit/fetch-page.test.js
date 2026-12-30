import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchPageOutcome, normalizeUrlForCompare } from '../../src/indexer/sources/fetch-page.js';

const URL_A = 'https://dmdwarrior.com/duchenne-dictionary/exon-skipping';
const URL_B = 'https://dmdwarrior.com/duchenne-dictionary/reading-frame';

function response(status, url = URL_A, text = '<html>ok</html>') {
  return { status, url, text, contentType: 'text/html', headers: {}, bytes: text.length, fromCache: false };
}

function scriptedFetch(results) {
  let i = 0;
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const next = results[Math.min(i++, results.length - 1)];
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next(url) : next;
  };
  fn.calls = calls;
  return fn;
}

test('normalizeUrlForCompare ignores only trailing slash differences', () => {
  assert.equal(normalizeUrlForCompare('https://dmdwarrior.com/clinical-trials/x'), normalizeUrlForCompare('https://dmdwarrior.com/clinical-trials/x/'));
  assert.notEqual(normalizeUrlForCompare('https://dmdwarrior.com/a'), normalizeUrlForCompare('https://dmdwarrior.com/b'));
});

test('200 on same URL (or trailing-slash variant) is ok', async () => {
  const fetcher = scriptedFetch([response(200, URL_A), response(200, `${URL_A}/`)]);
  const r1 = await fetchPageOutcome(URL_A, { fetchImpl: fetcher, sleep: async () => {} });
  assert.equal(r1.outcome, 'ok');
  assert.equal(r1.html, '<html>ok</html>');
  const r2 = await fetchPageOutcome(URL_A, { fetchImpl: fetcher, sleep: async () => {} });
  assert.equal(r2.outcome, 'ok');
});

test('200 after redirect to a different page is classified as redirected', async () => {
  const fetcher = scriptedFetch([response(200, URL_B)]);
  const r = await fetchPageOutcome(URL_A, { fetchImpl: fetcher, sleep: async () => {} });
  assert.equal(r.outcome, 'redirected');
  assert.equal(r.finalUrl, URL_B);
  assert.equal(fetcher.calls.length, 1);
});

test('404 and 410 are verified removals without retries', async () => {
  for (const status of [404, 410]) {
    const fetcher = scriptedFetch([response(status)]);
    const r = await fetchPageOutcome(URL_A, { fetchImpl: fetcher, sleep: async () => {} });
    assert.equal(r.outcome, 'removed');
    assert.equal(r.status, status);
    assert.equal(fetcher.calls.length, 1);
  }
});

test('401/403/other 4xx are blocked, never removals, and not retried', async () => {
  for (const status of [401, 403, 400]) {
    const fetcher = scriptedFetch([response(status)]);
    const r = await fetchPageOutcome(URL_A, { fetchImpl: fetcher, sleep: async () => {} });
    assert.equal(r.outcome, 'blocked');
    assert.equal(fetcher.calls.length, 1);
  }
});

test('5xx and 429 retry with exponential backoff then succeed or become transient', async () => {
  const sleeps = [];
  const fetcher = scriptedFetch([response(500), response(429), response(200)]);
  const ok = await fetchPageOutcome(URL_A, { fetchImpl: fetcher, retries: 2, baseDelayMs: 100, sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(ok.outcome, 'ok');
  assert.deepEqual(sleeps, [100, 200]);
  assert.equal(fetcher.calls.length, 3);

  const alwaysFail = scriptedFetch([response(500)]);
  const r = await fetchPageOutcome(URL_A, { fetchImpl: alwaysFail, retries: 2, baseDelayMs: 10, sleep: async () => {} });
  assert.equal(r.outcome, 'transient');
  assert.equal(r.status, 500);
  assert.equal(alwaysFail.calls.length, 3);
});

test('network errors become transient after retries', async () => {
  const fetcher = scriptedFetch([new Error('ETIMEDOUT'), new Error('ECONNRESET'), response(200)]);
  const r = await fetchPageOutcome(URL_A, { fetchImpl: fetcher, retries: 2, baseDelayMs: 1, sleep: async () => {} });
  assert.equal(r.outcome, 'ok');
  const failing = scriptedFetch([new Error('network down')]);
  const f = await fetchPageOutcome(URL_A, { fetchImpl: failing, retries: 1, baseDelayMs: 1, sleep: async () => {} });
  assert.equal(f.outcome, 'transient');
  assert.match(f.error, /network down/);
  assert.equal(failing.calls.length, 2);
});
