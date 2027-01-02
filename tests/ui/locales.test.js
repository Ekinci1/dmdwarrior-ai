import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_LOCALES, RTL_LOCALES, localeDirection } from '../../web/ui/ui-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOCALES_DIR = path.join(ROOT, 'web', 'ui', 'locales');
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
  const loader = await readFile(path.join(ROOT, 'web', 'embed', 'loader.js'), 'utf8');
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

test('Phase 8 locale content covers welcome, topics, conversation, theme and SEO in all 10 languages', async () => {
  const locales = await loadLocales();
  const requiredStrings = [
    'productName', 'headerHeadline', 'seoTitle', 'seoDescription', 'htmlLang', 'hreflang', 'ogLocale',
    'welcomeTitle', 'welcomeDescription', 'composerPlaceholder', 'composerLabel',
    'sourceStatement', 'assistantIntro', 'assistantClarify', 'assistantNoResults',
    'assistantLoading', 'sendLabel', 'newConversation', 'themeLabel', 'themeLight',
    'themeDark', 'themeSystem', 'conversationLabel', 'sourcesHeading', 'userMessageLabel',
    'assistantMessageLabel', 'topicsLabel', 'noscriptNotice', 'medicalNotice', 'adviceNotice',
    'assistantPreparing', 'errorStarting', 'motionPause', 'motionResume',
  ];
  const en = locales.en;
  assert.equal(en.productName, 'DMDWarrior AI');
  assert.equal(en.headerHeadline, 'AI-Powered Duchenne Information Assistant');
  assert.equal(en.welcomeTitle, 'How can I help you?');
  assert.equal(en.welcomeDescription, 'Explore Duchenne research, treatments, clinical trials and everyday care with DMDWarrior AI.');
  assert.equal(en.composerPlaceholder, 'Ask me anything about Duchenne...');
  assert.equal(en.sourceStatement, 'Powered by DMDWarrior Knowledge');
  assert.equal(en.assistantIntro, "I found the following information in DMDWarrior's published content.");
  assert.equal(en.newConversation, 'New conversation');
  assert.equal(en.motionPause, 'Pause animations');
  assert.equal(en.motionResume, 'Resume animations');
  assert.deepEqual(en.typeLabels, {
    article: 'Articles & News',
    clinical_trial: 'Clinical Trials',
    dictionary: 'Duchenne Dictionary',
    tool: 'Exon Deletion Tool',
  });
  assert.deepEqual(en.topics.clinicalTrials, { title: 'Clinical Trials', description: 'Explore ongoing research.', query: en.topics.clinicalTrials.query });
  assert.deepEqual(en.topics.treatments, { title: 'Treatments & Genetics', description: 'Discover treatment approaches.', query: en.topics.treatments.query });
  assert.deepEqual(en.topics.understand, { title: 'Understand Duchenne', description: 'Explore medical terminology.', query: en.topics.understand.query });
  assert.deepEqual(en.topics.dailyCare, { title: 'Daily Care', description: 'Find practical information.', query: en.topics.dailyCare.query });

  const enTopicsKeys = Object.keys(en.topics).sort();
  const enLanguageKeys = Object.keys(en.languageNames).sort();
  const enNavKeys = Object.keys(en.nav).sort();
  const enFilterKeys = Object.keys(en.filters).sort();
  const enFollowUpKeys = Object.keys(en.followUpTemplates).sort();
  assert.deepEqual(enFilterKeys, ['all', 'article', 'clinical_trial', 'dictionary', 'tool']);
  assert.deepEqual(enFollowUpKeys, ['dailyCare', 'exonTherapies', 'exonTrials', 'exonVariant', 'trialRecruiting']);
  assert.equal(en.filters.all, 'All Sources');
  assert.equal(en.followUpTemplates.exonVariant, 'What is exon {exon} skipping?');
  assert.deepEqual(enNavKeys, ['ariaLabel', 'clinicalTrials', 'dictionary', 'exonTool', 'home', 'whatsapp']);
  assert.equal(en.nav.home, 'Home');
  assert.equal(en.nav.clinicalTrials, 'Clinical Trials');
  assert.equal(en.nav.dictionary, 'Duchenne Dictionary');
  assert.equal(en.nav.exonTool, 'Exon Deletion Tool');
  assert.equal(en.nav.whatsapp, 'WhatsApp Channel');
  for (const locale of SUPPORTED_LOCALES) {
    const data = locales[locale];
    for (const key of requiredStrings) {
      assert.equal(typeof data[key], 'string', `${locale}.${key}`);
      assert.ok(data[key].trim().length > 0, `${locale}.${key} non-empty`);
    }
    assert.deepEqual(Object.keys(data.topics).sort(), enTopicsKeys, `${locale} topic keys`);
    assert.deepEqual(Object.keys(data.languageNames).sort(), enLanguageKeys, `${locale} language names`);
    assert.deepEqual(Object.keys(data.nav).sort(), enNavKeys, `${locale} nav keys`);
    assert.deepEqual(Object.keys(data.filters).sort(), enFilterKeys, `${locale} filter keys`);
    assert.deepEqual(Object.keys(data.followUpTemplates).sort(), enFollowUpKeys, `${locale} follow-up template keys`);
    assert.ok(data.filterLabel.trim().length > 0 && data.followUpsLabel.trim().length > 0);
    for (const key of enFilterKeys) {
      assert.equal(typeof data.filters[key], 'string', `${locale}.filters.${key}`);
      assert.ok(data.filters[key].trim().length > 0, `${locale}.filters.${key} non-empty`);
      if (locale !== 'en') assert.notEqual(data.filters[key], en.filters[key], `${locale}.filters.${key} localized`);
    }
    for (const key of enFollowUpKeys) {
      assert.equal(typeof data.followUpTemplates[key], 'string', `${locale}.followUpTemplates.${key}`);
      assert.ok(data.followUpTemplates[key].trim().length > 0, `${locale}.followUpTemplates.${key} non-empty`);
      assert.deepEqual(placeholdersIn(data.followUpTemplates[key]), placeholdersIn(en.followUpTemplates[key]), `${locale}.followUpTemplates.${key} placeholders`);
      if (locale !== 'en') assert.notEqual(data.followUpTemplates[key], en.followUpTemplates[key], `${locale}.followUpTemplates.${key} localized`);
    }
    for (const key of enNavKeys) {
      assert.equal(typeof data.nav[key], 'string', `${locale}.nav.${key}`);
      assert.ok(data.nav[key].trim().length > 0, `${locale}.nav.${key} non-empty`);
    }
    for (const key of enTopicsKeys) {
      assert.deepEqual(Object.keys(data.topics[key]).sort(), ['description', 'query', 'title'], `${locale}.topics.${key}`);
      for (const field of ['title', 'description', 'query']) {
        assert.equal(typeof data.topics[key][field], 'string', `${locale}.topics.${key}.${field}`);
        assert.ok(data.topics[key][field].trim().length > 0);
      }
    }
    for (const key of enLanguageKeys) {
      assert.equal(typeof data.languageNames[key], 'string');
      assert.ok(data.languageNames[key].trim().length > 0);
    }
    if (locale !== 'en') {
      for (const key of ['headerHeadline', 'welcomeTitle', 'welcomeDescription', 'composerPlaceholder', 'sourceStatement', 'newConversation', 'assistantIntro', 'assistantNoResults', 'assistantPreparing', 'errorStarting', 'motionPause', 'motionResume']) {
        assert.notEqual(data[key], en[key], `${locale}.${key} should be localized`);
      }
      assert.notDeepEqual(data.typeLabels, en.typeLabels, `${locale} source type labels localized`);
      for (const key of enTopicsKeys) {
        assert.notDeepEqual(data.topics[key], en.topics[key], `${locale}.topics.${key} localized`);
      }
      for (const key of ['home', 'clinicalTrials', 'dictionary', 'exonTool', 'whatsapp']) {
        assert.notEqual(data.nav[key], en.nav[key], `${locale}.nav.${key} should be localized`);
      }
    }
  }
});

test('SEO metadata is unique per locale and HTML/hreflang tags follow the exact mapping', async () => {
  const locales = await loadLocales();
  const expected = {
    en: ['en', 'en', '/'],
    tr: ['tr', 'tr', '/tr'],
    zh: ['zh-Hans', 'zh-Hans', '/zh'],
    hi: ['hi', 'hi', '/hi'],
    es: ['es', 'es', '/es'],
    fr: ['fr', 'fr', '/fr'],
    de: ['de', 'de', '/de'],
    pt: ['pt-BR', 'pt-BR', '/pt'],
    ru: ['ru', 'ru', '/ru'],
    ar: ['ar', 'ar', '/ar'],
  };
  const titles = new Set();
  const descriptions = new Set();
  for (const locale of SUPPORTED_LOCALES) {
    const data = locales[locale];
    const [htmlLang, hreflang] = expected[locale];
    assert.equal(data.htmlLang, htmlLang, `${locale} htmlLang`);
    assert.equal(data.hreflang, hreflang, `${locale} hreflang`);
    assert.ok(data.ogLocale.includes('_'), `${locale} ogLocale`);
    assert.ok(data.seoTitle.trim().length >= 20, `${locale} title not too short`);
    assert.ok(data.seoDescription.trim().length >= 50, `${locale} description not too short`);
    titles.add(data.seoTitle);
    descriptions.add(data.seoDescription);
  }
  assert.equal(titles.size, 10, '10 unique SEO titles');
  assert.equal(descriptions.size, 10, '10 unique meta descriptions');
});

test('Phase 9 footer content is translated in all 10 locales without legacy footer keys', async () => {
  const locales = await loadLocales();
  const en = locales.en;
  const footerKeys = [
    'footerDisclaimer', 'footerAbout', 'footerContact', 'footerCopyright',
    'footerInitiativeBefore', 'footerInitiativeAfter', 'footerLinksLabel', 'footerSiteName',
  ];
  assert.equal(en.footerDisclaimer, 'Educational tool only — not medical advice.');
  assert.equal(en.footerAbout, 'About Us');
  assert.equal(en.footerContact, 'Contact');
  assert.equal(en.footerCopyright, '© 2024–2026 DMDWarrior. All rights reserved.');
  assert.equal(en.footerInitiativeBefore, 'An initiative of ');
  assert.equal(en.footerInitiativeAfter, ' — Independent Global Duchenne Platform.');
  assert.equal(en.footerLinksLabel, 'DMD Warrior links');
  assert.equal(en.footerSiteName, 'DMDWarrior.com');
  const localizedKeys = footerKeys.filter((key) => key !== 'footerSiteName');
  for (const locale of SUPPORTED_LOCALES) {
    const data = locales[locale];
    for (const key of footerKeys) {
      assert.equal(typeof data[key], 'string', `${locale}.${key}`);
      assert.ok(data[key].trim().length > 0, `${locale}.${key} non-empty`);
      assert.equal(data[key].includes('<'), false, `${locale}.${key} has no raw HTML`);
    }
    assert.equal(data.footerSiteName, 'DMDWarrior.com', `${locale} brand name unchanged`);
    assert.equal(Object.hasOwn(data, 'footerDataNote'), false, `${locale} legacy footerDataNote removed`);
    if (locale !== 'en') {
      for (const key of localizedKeys) {
        // French "Contact" is the correct localized label and matches English.
        if (locale === 'fr' && key === 'footerContact') continue;
        assert.notEqual(data[key], en[key], `${locale}.${key} should be localized`);
      }
    }
  }
});

test('no_results wording is scoped to DMDWarrior sources in all 10 locales', async () => {
  const locales = await loadLocales();
  for (const locale of SUPPORTED_LOCALES) {
    const data = locales[locale];
    assert.match(data.noResultsTitle, /DMDWarrior/, `${locale}.noResultsTitle names DMDWarrior sources`);
    assert.match(data.assistantNoResults, /DMDWarrior/, `${locale}.assistantNoResults names DMDWarrior content`);
  }
});
