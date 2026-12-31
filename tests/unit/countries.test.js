import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COUNTRY_LOCALES,
  detectCountries,
  getLocalizedCountryName,
  isValidCountryId,
  listCountryIds,
  normalizeCountryName,
} from '../../src/search/countries.js';

const VERIFIED_COUNTRIES = {
  Australia: 'AU', Belarus: 'BY', Belgium: 'BE', Canada: 'CA', China: 'CN', Denmark: 'DK',
  France: 'FR', Georgia: 'GE', Germany: 'DE', 'Hong Kong': 'HK', Ireland: 'IE', Israel: 'IL',
  Italy: 'IT', Japan: 'JP', Jordan: 'JO', Netherlands: 'NL', 'New Zealand': 'NZ', Poland: 'PL',
  'Puerto Rico': 'PR', Russia: 'RU', Serbia: 'RS', 'South Korea': 'KR', Spain: 'ES', Sweden: 'SE',
  Taiwan: 'TW', Turkiye: 'TR', Ukraine: 'UA', 'United Kingdom': 'GB', 'United States': 'US',
};

test('country catalog covers verified Clinical Trials Hub countries and ISO ids', () => {
  assert.equal(COUNTRY_LOCALES.length, 10);
  assert.equal(listCountryIds().length, 249);
  assert.equal(isValidCountryId('TR'), true);
  assert.equal(isValidCountryId('XX'), false);
  for (const [name, iso] of Object.entries(VERIFIED_COUNTRIES)) {
    assert.equal(normalizeCountryName(name), iso, `verified country name ${name}`);
    assert.equal(isValidCountryId(iso), true);
  }
  assert.equal(getLocalizedCountryName('TR', 'tr'), 'Türkiye');
});

const DETECTION_CASES = [
  ['en', 'Duchenne clinical trials in Turkey', ['TR']],
  ['en', 'Duchenne clinical trials in Turkiye', ['TR']],
  ['en', 'DMD clinical trials in the United States', ['US']],
  ['en', 'DMD clinical trials in the UK', ['GB']],
  ['tr', "ABD'deki DMD klinik denemeleri", ['US']],
  ['de', 'Klinische Studien in den Vereinigten Staaten', ['US']],
  ['de', 'Klinische Studien in den Niederlanden', ['NL']],
  ['en', 'DMD clinical trials in Hong Kong', ['HK']],
  ['en', 'DMD clinical trials in South Korea', ['KR']],
  ['en', 'DMD clinical trials in New Zealand', ['NZ']],
  ['tr', "Türkiye'deki DMD klinik denemeleri", ['TR']],
  ['tr', "Turkiye'deki DMD klinik denemeleri", ['TR']],
  ['tr', "İspanya'daki DMD klinik araştırmalar", ['ES']],
  ['tr', "İtalya'daki DMD klinik araştırmalar", ['IT']],
  ['tr', "Almanya'daki Duchenne klinik çalışmaları", ['DE']],
  ['zh', '土耳其的杜氏肌营养不良症临床试验', ['TR']],
  ['zh', '美国的DMD临床试验', ['US']],
  ['zh', '德国和法国的DMD临床试验', ['DE', 'FR']],
  ['zh', '中国香港特别行政区有哪些DMD临床试验？', ['HK']],
  ['hi', 'तुर्की में ड्यूशेन नैदानिक परीक्षण', ['TR']],
  ['hi', 'दक्षिण कोरिया में DMD परीक्षण', ['KR']],
  ['es', 'Ensayos clínicos de Duchenne en Turquía', ['TR']],
  ['es', 'Ensayos clínicos de Duchenne en Turquia', ['TR']],
  ['es', 'Ensayos clínicos en Estados Unidos', ['US']],
  ['es', 'Ensayos clínicos en Puerto Rico', ['PR']],
  ['fr', 'Essais cliniques en Turquie', ['TR']],
  ['fr', 'Essais cliniques aux États-Unis', ['US']],
  ['fr', 'Essais cliniques aux Etats-Unis', ['US']],
  ['de', 'Klinische Studien in der Türkei', ['TR']],
  ['de', 'Klinische Studien in der Turkei', ['TR']],
  ['de', 'Klinische Studien in der Schweiz', ['CH']],
  ['de', 'Klinische Studien in Dänemark', ['DK']],
  ['pt', 'Ensaios clínicos na Turquia', ['TR']],
  ['pt', 'Ensaios clínicos na Nova Zelândia', ['NZ']],
  ['pt', 'Ensaios clínicos na Nova Zelandia', ['NZ']],
  ['pt', 'Ensaios clínicos no Brasil', ['BR']],
  ['ru', 'Клинические исследования в Турции', ['TR']],
  ['ru', 'Клинические исследования в США', ['US']],
  ['ru', 'Клинические исследования в Беларуси', ['BY']],
  ['ru', 'Клинические исследования в Грузии', ['GE']],
  ['ru', 'Клинические исследования на Тайване', ['TW']],
  ['ar', 'التجارب السريرية في تركيا', ['TR']],
  ['ar', 'التجارب السريرية في الأردن', ['JO']],
  ['ar', 'التجارب السريرية في السويد', ['SE']],
  ['ar', 'التجارب السريرية في المملكة العربية السعودية', ['SA']],
];

test('country detection generalizes across all 10 locales, inflections and missing accents', () => {
  for (const [locale, query, expected] of DETECTION_CASES) {
    assert.deepEqual(detectCountries(query), expected, `${locale}: ${query}`);
  }
});

test('country detection ignores nested names and plain non-country queries', () => {
  assert.deepEqual(detectCountries('Duchenne clinical trials in Brazil'), ['BR']);
  assert.deepEqual(detectCountries('what is exon skipping'), []);
  assert.deepEqual(detectCountries('weather forecast tomorrow London'), []);
  // "China" inside "Hong Kong SAR China" must not add CN.
  assert.deepEqual(detectCountries('Hong Kong SAR China'), ['HK']);
});
