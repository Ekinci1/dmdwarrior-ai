import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_LOCALES, RTL_LOCALES, localeDirection } from '../../public/ui/ui-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOCALES_DIR = path.join(ROOT, 'public', 'ui', 'locales');
const EXPECTED_STATUSES = ['ActiveNotRecruiting', 'Completed', 'EnrollingByInvitation', 'NotYetRecruiting', 'Recruiting', 'Terminated'];
const EXPECTED_TYPES = ['article', 'clinical_trial', 'dictionary', 'tool'];

async function loadLocales() {
  const out = {};
  for (const locale of SUPPORTED_LOCALES) {
    out[locale] = JSON.parse(await readFile(path.join(LOCALES_DIR, `${locale}.json`), 'utf8'));
  }
  return out;
}

function placeholdersIn(value) {
  return [...String(value).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

function walkStrings(obj, prefix = '') {
  const entries = [];
  for (const [key, value] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') entries.push([full, value]);
    else if (Array.isArray(value)) value.forEach((item, i) => entries.push([`${full}[${i}]`, String(item)]));
    else if (value && typeof value === 'object') entries.push(...walkStrings(value, full));
  }
  return entries;
}

test('all 10 locale files exist and match SUPPORTED_LOCALES', async () => {
  const files = (await readdir(LOCALES_DIR)).filter((f) => f.endsWith('.json')).sort();
  assert.deepEqual(files, [...SUPPORTED_LOCALES].sort().map((l) => `${l}.json`));
  const locales = await loadLocales();
  assert.equal(Object.keys(locales).length, 10);
});

test('locale files have identical complete key sets and no empty visible strings', async () => {
  const locales = await loadLocales();
  const en = locales.en;
  const enKeys = Object.keys(en).sort();
  for (const locale of SUPPORTED_LOCALES) {
    const data = locales[locale];
    assert.deepEqual(Object.keys(data).sort(), enKeys, `${locale} top-level keys`);
    assert.deepEqual(Object.keys(data.typeLabels).sort(), [...EXPECTED_TYPES].sort(), `${locale} typeLabels`);
    assert.deepEqual(Object.keys(data.statusLabels).sort(), [...EXPECTED_STATUSES].sort(), `${locale} statusLabels`);
    for (const [key, value] of walkStrings(data)) {
      assert.ok(value.trim().length > 0, `${locale}.${key} must not be empty`);
    }
    assert.ok(Array.isArray(data.examples), `${locale}.examples must be an array`);
    assert.equal(data.examples.length, 3, `${locale} has 3 example queries`);
    for (const example of data.examples) assert.ok(example.trim().length > 0);
    assert.equal(data.languageName.trim().length > 0, true);
  }
});

test('locale direction metadata is correct, including Arabic RTL', async () => {
  const locales = await loadLocales();
  for (const locale of SUPPORTED_LOCALES) {
    const expected = RTL_LOCALES.includes(locale) ? 'rtl' : 'ltr';
    assert.equal(locales[locale].dir, expected, `${locale}.dir`);
    assert.equal(localeDirection(locale), expected);
  }
  assert.equal(locales.ar.dir, 'rtl');
});

test('interpolation placeholders match across every locale', async () => {
  const locales = await loadLocales();
  const en = locales.en;
  const placeholderKeys = Object.keys(en).filter((key) => typeof en[key] === 'string' && placeholdersIn(en[key]).length > 0);
  assert.ok(placeholderKeys.length >= 5);
  for (const key of placeholderKeys) {
    const expected = placeholdersIn(en[key]);
    for (const locale of SUPPORTED_LOCALES) {
      assert.deepEqual(placeholdersIn(locales[locale][key]), expected, `${locale}.${key} placeholders`);
    }
  }
});

test('loader launcher labels match the launcherLabel in every locale file', async () => {
  const locales = await loadLocales();
  const loader = await readFile(path.join(ROOT, 'public', 'embed', 'loader.js'), 'utf8');
  const block = loader.match(/var LOCALE_LABELS = \{([\s\S]*?)\n {2}\};/);
  assert.ok(block, 'LOCALE_LABELS block present');
  const labels = {};
  for (const match of block[1].matchAll(/(\w+):\s*'([^']*)'/g)) labels[match[1]] = match[2];
  assert.deepEqual(Object.keys(labels).sort(), [...SUPPORTED_LOCALES].sort());
  for (const locale of SUPPORTED_LOCALES) {
    assert.equal(labels[locale], locales[locale].launcherLabel, `${locale} loader label == locale launcherLabel`);
  }
});

test('each locale has localized examples (not all identical to English)', async () => {
  const locales = await loadLocales();
  const enExamples = locales.en.examples;
  for (const locale of SUPPORTED_LOCALES) {
    if (locale === 'en') continue;
    assert.notDeepEqual(locales[locale].examples, enExamples, `${locale} examples should be localized`);
  }
});
