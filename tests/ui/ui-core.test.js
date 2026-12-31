import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizeLocale, detectBrowserLocale, localeDirection, validateQuery, interpolate, message,
  typeLabel, trialStatusLabel, isSafeResultUrl, formatDate, mapResults, classifyHttpError,
  errorMessageKey, parseRetryAfterMs, preparingRetryDelayMs, SUPPORTED_LOCALES, LOCALE_ROUTES, mainSiteNavUrls, mainSiteFooterUrls, headerNavItems,
  WHATSAPP_CHANNEL_URL, languageLinkLabel,
} from '../../web/ui/ui-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const en = JSON.parse(await readFile(path.join(ROOT, 'web', 'ui', 'locales', 'en.json'), 'utf8'));

test('normalizeLocale accepts base tags, region variants and falls back to en', () => {
  assert.equal(normalizeLocale('tr-TR'), 'tr');
  assert.equal(normalizeLocale('zh-CN'), 'zh');
  assert.equal(normalizeLocale('pt_BR'), 'pt');
  assert.equal(normalizeLocale('ar'), 'ar');
  assert.equal(normalizeLocale('xx'), 'en');
  assert.equal(normalizeLocale(''), 'en');
  assert.deepEqual(SUPPORTED_LOCALES.length, 10);
  assert.equal(localeDirection('ar'), 'rtl');
  assert.equal(localeDirection('tr'), 'ltr');
});

test('detectBrowserLocale picks the first supported browser language', () => {
  assert.equal(detectBrowserLocale({ languages: ['fr-CA', 'en-US'] }), 'fr');
  assert.equal(detectBrowserLocale({ languages: ['xx-YY'], language: 'de-DE' }), 'de');
  assert.equal(detectBrowserLocale({ language: 'ar-EG' }), 'ar');
  assert.equal(detectBrowserLocale({ languages: ['xx'] }), 'en');
  assert.equal(detectBrowserLocale(null), 'en');
});

test('validateQuery trims, rejects empty input and enforces 250 code points', () => {
  assert.deepEqual(validateQuery('  exon 44  '), { ok: true, query: 'exon 44' });
  assert.deepEqual(validateQuery('   '), { ok: false, error: 'empty' });
  assert.deepEqual(validateQuery(''), { ok: false, error: 'empty' });
  assert.deepEqual(validateQuery(null), { ok: false, error: 'empty' });
  assert.equal(validateQuery('a'.repeat(250)).ok, true);
  assert.deepEqual(validateQuery('a'.repeat(251)), { ok: false, error: 'too_long' });
  assert.equal(validateQuery('🧬'.repeat(250)).ok, true, 'emoji count as one code point each');
  assert.deepEqual(validateQuery('🧬'.repeat(251)), { ok: false, error: 'too_long' });
});

test('message interpolation replaces only known placeholders', () => {
  assert.equal(interpolate('{count} results for {query}', { count: 3, query: 'NCT04906460' }), '3 results for NCT04906460');
  assert.equal(interpolate('Hello {unknown}', {}), 'Hello {unknown}');
  assert.equal(interpolate('No vars', { a: 'b' }), 'No vars');
  assert.equal(message(en, 'resultCount', { count: 5 }), 'Results: 5');
  assert.equal(message(en, 'missing_key'), '');
  assert.equal(typeLabel(en, 'clinical_trial'), 'Clinical Trials');
  assert.equal(typeLabel(en, 'article'), 'Articles & News');
  assert.equal(typeLabel(en, 'dictionary'), 'Duchenne Dictionary');
  assert.equal(typeLabel(en, 'tool'), 'Exon Deletion Tool');
  assert.equal(typeLabel(en, 'unknown'), 'unknown');
  assert.equal(trialStatusLabel(en, 'Recruiting'), 'Recruiting');
  assert.equal(trialStatusLabel(en, 'FutureStatus'), 'FutureStatus');
});

test('safe result URLs reject external hosts, HTTP, userinfo and non-default ports', () => {
  assert.equal(isSafeResultUrl('https://dmdwarrior.com/clinical-trials/wve-n531'), true);
  assert.equal(isSafeResultUrl('https://dmdwarrior.com/'), true);
  assert.equal(isSafeResultUrl('http://dmdwarrior.com/x'), false);
  assert.equal(isSafeResultUrl('https://dmdwarrior.com.evil.example/x'), false);
  assert.equal(isSafeResultUrl('https://sub.dmdwarrior.com/x'), false);
  assert.equal(isSafeResultUrl('https://user:pass@dmdwarrior.com/x'), false);
  assert.equal(isSafeResultUrl('https://dmdwarrior.com:8443/x'), false);
  assert.equal(isSafeResultUrl('javascript:alert(1)'), false);
  assert.equal(isSafeResultUrl(null), false);
});

test('formatDate renders localized dates without timezone shifts', () => {
  const enDate = formatDate('2026-12-17', 'en');
  assert.match(enDate, /2026/);
  assert.match(enDate, /17/);
  assert.match(formatDate('2026-12-17T23:30:00.000Z', 'tr'), /2026/);
  assert.notEqual(formatDate('2026-12-17', 'en'), formatDate('2026-12-17', 'ar'));
  assert.equal(formatDate('not-a-date', 'en'), 'not-a-date');
  assert.equal(formatDate('', 'en'), '');
});

test('mapResults filters unsafe data and builds localized result models', () => {
  const raw = [
    {
      id: 'clinical_trial:en:wve-n531', type: 'clinical_trial', locale: 'en',
      title: 'WVE-N531 Trial', description: 'Trial description.', url: 'https://dmdwarrior.com/clinical-trials/wve-n531',
      isLanguageFallback: false, updatedAt: '2026-12-17', nctIds: ['NCT04906460', 'INVALID'],
      trial: { studyTitle: 'Study', sponsor: 'Wave Life Sciences', status: 'ActiveNotRecruiting', statusUrl: 'https://schema.org/ActiveNotRecruiting' },
    },
    {
      id: 'dictionary:en:exon-skipping', type: 'dictionary', locale: 'en',
      title: 'Exon skipping', description: 'Definition.', url: 'https://dmdwarrior.com/duchenne-dictionary/exon-skipping',
      termName: 'Exon Skipping',
    },
    {
      id: 'tool:en:exon-44', type: 'tool', locale: 'en', title: 'Exon 44 tool', description: 'Tool.', url: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/exon-44-deletion',
      relatedLinks: [
        { title: 'Verified 1', url: 'https://dmdwarrior.com/a', type: 'article' },
        { title: 'External', url: 'https://evil.example/b', type: 'article' },
        { title: 'Verified 1 duplicate', url: 'https://dmdwarrior.com/a', type: 'article' },
        { title: 'Verified 2', url: 'https://dmdwarrior.com/b', type: 'dictionary' },
        { title: 'Verified 3', url: 'https://dmdwarrior.com/c', type: 'tool' },
        { title: 'Verified 4', url: 'https://dmdwarrior.com/d', type: 'clinical_trial' },
      ],
    },
    { id: 'bad:url', type: 'article', title: 'Bad URL', url: 'https://evil.example/x' },
    { id: 'bad:title', type: 'article', title: '   ', url: 'https://dmdwarrior.com/x' },
    null,
  ];
  const models = mapResults(raw, 'en', en);
  assert.equal(models.length, 3);
  assert.equal(models[0].typeLabel, 'Clinical Trials');
  assert.deepEqual(models[0].nctIds, ['NCT04906460']);
  assert.equal(models[0].trial.statusLabel, 'Active, not recruiting');
  assert.equal(models[0].trial.sponsor, 'Wave Life Sciences');
  assert.match(models[0].updatedAt, /2026/);
  assert.equal(models[1].termName, 'Exon Skipping');
  assert.equal(models[2].relatedLinks.length, 3, 'related links capped at 3 and deduped');
  assert.deepEqual(models[2].relatedLinks.map((l) => l.url), ['https://dmdwarrior.com/a', 'https://dmdwarrior.com/b', 'https://dmdwarrior.com/c']);
  assert.equal(models[2].relatedLinks[1].type, 'dictionary');
  assert.equal(mapResults('not-an-array', 'en', en).length, 0);
  assert.ok(mapResults(Array(8).fill(raw[0]), 'en', en).length <= 5);
});

test('Arabic result labels use RTL locale strings', async () => {
  const ar = JSON.parse(await readFile(path.join(ROOT, 'web', 'ui', 'locales', 'ar.json'), 'utf8'));
  const models = mapResults([{
    id: 'dictionary:ar:exon-skipping', type: 'dictionary', locale: 'ar',
    title: 'تخطي الإكسونات', description: 'وصف', url: 'https://dmdwarrior.com/duchenne-dictionary/ar/exon-skipping',
    termName: 'تخطي الإكسونات',
  }], 'ar', ar);
  assert.equal(models[0].typeLabel, ar.typeLabels.dictionary);
  assert.equal(models[0].termName, 'تخطي الإكسونات');
});

test('header navigation uses verified localized DMDWarrior links in fixed order', () => {
  for (const locale of SUPPORTED_LOCALES) {
    const urls = mainSiteNavUrls(locale);
    for (const key of ['home', 'clinicalTrials', 'dictionary', 'exonTool']) {
      assert.ok(urls[key].startsWith('https://dmdwarrior.com/'), `${locale}.${key}`);
    }
    if (locale === 'en') {
      assert.equal(urls.clinicalTrials, 'https://dmdwarrior.com/clinical-trials/');
      assert.equal(urls.dictionary, 'https://dmdwarrior.com/duchenne-dictionary/');
      assert.equal(urls.exonTool, 'https://dmdwarrior.com/duchenne-exon-deletion-tool/');
    } else {
      assert.ok(urls.clinicalTrials.endsWith(`/clinical-trials/${locale}`), locale);
      assert.ok(urls.dictionary.endsWith(`/duchenne-dictionary/${locale}`), locale);
      assert.ok(urls.exonTool.endsWith(`/duchenne-exon-deletion-tool/${locale}`), locale);
    }
  }
  const items = headerNavItems('tr', en);
  assert.deepEqual(items.map((item) => item.key), ['home', 'clinicalTrials', 'dictionary', 'exonTool', 'whatsapp']);
  assert.deepEqual(items.map((item) => item.label), ['Home', 'Clinical Trials', 'Duchenne Dictionary', 'Exon Deletion Tool', 'WhatsApp Channel']);
  assert.equal(items[0].href, '/tr');
  assert.equal(items[0].external, false);
  assert.equal(items[4].href, WHATSAPP_CHANNEL_URL);
  assert.equal(items[4].external, true);
  assert.equal(languageLinkLabel('en'), 'EN');
  assert.equal(languageLinkLabel('zh'), 'ZH');
  assert.equal(languageLinkLabel('ar'), 'AR');
  assert.deepEqual(Object.keys(LOCALE_ROUTES), SUPPORTED_LOCALES);
});

test('footer links use verified localized DMDWarrior URLs and fall back to English canonical URLs', () => {
  const en = mainSiteFooterUrls('en');
  assert.deepEqual(en, {
    home: 'https://dmdwarrior.com/',
    aboutUs: 'https://dmdwarrior.com/about-us/',
    contact: 'https://dmdwarrior.com/contact/',
  });
  for (const locale of SUPPORTED_LOCALES) {
    const urls = mainSiteFooterUrls(locale);
    if (locale === 'en') continue;
    assert.equal(urls.home, `https://dmdwarrior.com/${locale}/`, `${locale} home`);
    assert.equal(urls.aboutUs, `https://dmdwarrior.com/${locale}/about-us/`, `${locale} about`);
    assert.equal(urls.contact, `https://dmdwarrior.com/${locale}/contact/`, `${locale} contact`);
  }
  assert.deepEqual(mainSiteFooterUrls('xx-YY'), en, 'unknown locale falls back to English canonical URLs');
});

test('HTTP error classification maps validation, rate limit and server errors', () => {
  assert.equal(classifyHttpError(400, 'empty_query'), 'invalid_query');
  assert.equal(classifyHttpError(400, 'too_long'), 'too_long');
  assert.equal(classifyHttpError(400, 'invalid_body'), 'invalid_query');
  assert.equal(classifyHttpError(429, 'rate_limited'), 'rate_limited');
  assert.equal(classifyHttpError(500, null), 'server');
  assert.equal(classifyHttpError(503, 'service_unavailable'), 'server');
  assert.equal(classifyHttpError(503, 'service_initializing'), 'initializing');
  assert.equal(errorMessageKey('network'), 'errorNetwork');
  assert.equal(errorMessageKey('rate_limited'), 'errorRateLimited');
  assert.equal(errorMessageKey('too_long'), 'errorTooLong');
  assert.equal(errorMessageKey('invalid_query'), 'errorInvalidQuery');
  assert.equal(errorMessageKey('server'), 'errorServer');
  assert.equal(errorMessageKey('starting'), 'errorStarting');
  for (const kind of ['network', 'rate_limited', 'invalid_query', 'too_long', 'server', 'starting']) {
    assert.ok(en[errorMessageKey(kind)].length > 0);
  }
});

test('parseRetryAfterMs bounds server retry hints and falls back safely', () => {
  assert.equal(parseRetryAfterMs('5'), 5000);
  assert.equal(parseRetryAfterMs('0'), 0);
  assert.equal(parseRetryAfterMs('60', { maxMs: 5000 }), 5000);
  assert.equal(parseRetryAfterMs('0.5', { fallbackMs: 1000, maxMs: 5000 }), 500);
  assert.equal(parseRetryAfterMs(null, { fallbackMs: 1200 }), 1200);
  assert.equal(parseRetryAfterMs('not-a-date', { fallbackMs: 700 }), 700);
});

test('preparing retry policy is bounded and only applies to transient initialization', () => {
  assert.equal(preparingRetryDelayMs({ httpStatus: 503, errorCode: 'service_initializing', retryAfter: '5', attemptIndex: 0 }), 5000);
  assert.equal(preparingRetryDelayMs({ httpStatus: 503, errorCode: 'service_initializing', retryAfter: '1', attemptIndex: 1 }), 1000);
  assert.equal(preparingRetryDelayMs({ httpStatus: 503, errorCode: 'service_initializing', retryAfter: '5', attemptIndex: 2 }), null, 'no infinite retries');
  assert.equal(preparingRetryDelayMs({ httpStatus: 503, errorCode: 'service_unavailable', retryAfter: '5', attemptIndex: 0 }), null, 'real failure is not auto-retried');
  assert.equal(preparingRetryDelayMs({ httpStatus: 429, errorCode: 'rate_limited', retryAfter: '5', attemptIndex: 0 }), null);
  assert.equal(preparingRetryDelayMs({ httpStatus: 503, errorCode: 'service_initializing', retryAfter: '60', attemptIndex: 0 }), 5000, 'server retry hint capped');
});
