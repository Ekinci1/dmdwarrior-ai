import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedUrl, parseAllowedUrl, validateResultUrl } from '../../src/security/url.js';
import { fetchText } from '../../src/indexer/sources/http.js';

const HOSTS = ['dmdwarrior.com'];

test('allows only https URLs on the exact allowlisted host', () => {
  assert.equal(isAllowedUrl('https://dmdwarrior.com/duchenne-dictionary/exon-skipping', HOSTS), true);
  assert.equal(isAllowedUrl('http://dmdwarrior.com/duchenne-dictionary/exon-skipping', HOSTS), false);
  assert.equal(isAllowedUrl('https://evil.example/exon-skipping', HOSTS), false);
  assert.equal(isAllowedUrl('https://dmdwarrior.com.evil.example/x', HOSTS), false);
  assert.equal(isAllowedUrl('https://sub.dmdwarrior.com/x', HOSTS), false);
  assert.equal(isAllowedUrl('https://user:pass@dmdwarrior.com/x', HOSTS), false);
  assert.equal(isAllowedUrl('javascript:alert(1)', HOSTS), false);
  assert.equal(isAllowedUrl('not a url', HOSTS), false);
  assert.equal(isAllowedUrl('https://dmdwarrior.com/x', []), false);
});

test('parseAllowedUrl strips fragments', () => {
  const u = parseAllowedUrl('https://dmdwarrior.com/foo/#section', HOSTS);
  assert.equal(u.href, 'https://dmdwarrior.com/foo/');
});

test('validateResultUrl blocks admin, login, feeds, REST and search URLs', () => {
  for (const bad of [
    'https://dmdwarrior.com/wp-admin/admin-ajax.php',
    'https://dmdwarrior.com/wp-login.php',
    'https://dmdwarrior.com/feed/',
    'https://dmdwarrior.com/wp-json/wp/v2/posts',
    'https://dmdwarrior.com/?s=exon',
    'https://dmdwarrior.com/clinical-trials/?s=exon',
  ]) {
    assert.throws(() => validateResultUrl(bad, HOSTS), undefined, bad);
  }
  for (const ok of [
    'https://dmdwarrior.com/duchenne-dictionary/exon-skipping',
    'https://dmdwarrior.com/clinical-trials/wve-n531-forward-53-phase-1b-2',
    'https://dmdwarrior.com/tr/viltolarsen-phase-3-results-racer53-x/',
  ]) {
    assert.equal(validateResultUrl(ok, HOSTS).hostname, 'dmdwarrior.com');
  }
});

test('fetchText rejects non-allowlisted hosts before any network request', async () => {
  await assert.rejects(
    () => fetchText('https://example.com/page', { allowedHosts: HOSTS, useCache: false }),
    /Host not allowed/,
  );
  await assert.rejects(
    () => fetchText('http://dmdwarrior.com/page', { allowedHosts: HOSTS, useCache: false }),
    /must use https/,
  );
});
