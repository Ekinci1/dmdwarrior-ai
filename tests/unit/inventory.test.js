import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInventory, classifyContentUrl, summarizeInventory } from '../../src/indexer/sources/inventory.js';

function ok(loc, opts) {
  const r = classifyContentUrl(loc, opts);
  assert.equal(r.included, true, `${loc} should be included: ${JSON.stringify(r)}`);
  return r.record;
}
function excluded(loc, reason, opts) {
  const r = classifyContentUrl(loc, opts);
  assert.equal(r.included, false, `${loc} should be excluded`);
  if (reason) assert.equal(r.reason, reason, `${loc} -> ${r.reason}`);
}

test('classifies WordPress posts and translations with stable ids and groups', () => {
  const en = ok('https://dmdwarrior.com/viltolarsen-phase-3-results-racer53-x/', { sourceTypeHint: 'article' });
  assert.deepEqual(en, {
    document_id: 'article:en:viltolarsen-phase-3-results-racer53-x',
    source_type: 'article',
    source_id: 'viltolarsen-phase-3-results-racer53-x',
    locale: 'en',
    translation_group_id: 'article:viltolarsen-phase-3-results-racer53-x',
    url: 'https://dmdwarrior.com/viltolarsen-phase-3-results-racer53-x/',
  });
  const tr = ok('https://dmdwarrior.com/tr/viltolarsen-phase-3-results-racer53-x/', { sourceTypeHint: 'article' });
  assert.equal(tr.locale, 'tr');
  assert.equal(tr.translation_group_id, en.translation_group_id);
  assert.equal(tr.document_id, 'article:tr:viltolarsen-phase-3-results-racer53-x');
});

test('WordPress pages (Home/Contact/Privacy/etc.) are excluded by product-owner decision', () => {
  for (const [u, hint] of [
    ['https://dmdwarrior.com/tr/about-us/', 'page'],
    ['https://dmdwarrior.com/', 'page'],
    ['https://dmdwarrior.com/tr/', 'page'],
    ['https://dmdwarrior.com/privacy-policy/', 'page'],
  ]) {
    excluded(u, 'wp_page_excluded_by_owner', { sourceTypeHint: hint });
  }
  excluded('https://dmdwarrior.com/', undefined);
});

test('excludes WordPress archives (including translated), admin paths, query URLs and external hosts', () => {
  excluded('https://dmdwarrior.com/category/research/', 'archive');
  excluded('https://dmdwarrior.com/tr/category/research/', 'archive');
  excluded('https://dmdwarrior.com/tr/tag/dmd/', 'archive');
  excluded('https://dmdwarrior.com/author/admin/', 'archive');
  excluded('https://dmdwarrior.com/wp-admin/admin-ajax.php', 'non_content_wp_path');
  excluded('https://dmdwarrior.com/wp-json/wp/v2/posts', 'non_content_wp_path');
  excluded('https://dmdwarrior.com/?s=exon', 'query_string_url');
  excluded('http://dmdwarrior.com/exon/', 'invalid_or_external_url');
  excluded('https://example.com/exon/', 'invalid_or_external_url');
});

test('dictionary category hub pages are excluded (not dictionary terms)', () => {
  excluded('https://dmdwarrior.com/duchenne-dictionary/categories/treatment-approaches', 'dictionary_category_page');
  excluded('https://dmdwarrior.com/duchenne-dictionary/tr/categories/treatment-approaches', 'dictionary_category_page');
  excluded('https://dmdwarrior.com/duchenne-dictionary/', 'hub_page');
});

test('classifies clinical trials, dictionary terms and tool pages across locales', () => {
  const ctEn = ok('https://dmdwarrior.com/clinical-trials/wve-n531-forward-53-phase-1b-2');
  assert.equal(ctEn.source_type, 'clinical_trial');
  assert.equal(ctEn.locale, 'en');
  assert.equal(ctEn.source_id, 'wve-n531-forward-53-phase-1b-2');
  const ctTr = ok('https://dmdwarrior.com/clinical-trials/tr/wve-n531-forward-53-phase-1b-2');
  assert.equal(ctTr.locale, 'tr');
  assert.equal(ctTr.translation_group_id, ctEn.translation_group_id);
  assert.equal(ctTr.document_id, 'clinical_trial:tr:wve-n531-forward-53-phase-1b-2');

  const dictEn = ok('https://dmdwarrior.com/duchenne-dictionary/exon-skipping');
  assert.equal(dictEn.document_id, 'dictionary:en:exon-skipping');
  const dictAr = ok('https://dmdwarrior.com/duchenne-dictionary/ar/exon-skipping');
  assert.equal(dictAr.document_id, 'dictionary:ar:exon-skipping');
  assert.equal(dictAr.translation_group_id, dictEn.translation_group_id);

  const toolRoot = ok('https://dmdwarrior.com/duchenne-exon-deletion-tool/');
  assert.equal(toolRoot.document_id, 'tool:en:root');
  const toolTrRoot = ok('https://dmdwarrior.com/duchenne-exon-deletion-tool/tr');
  assert.equal(toolTrRoot.document_id, 'tool:tr:root');
  const toolTr = ok('https://dmdwarrior.com/duchenne-exon-deletion-tool/tr/exon-44-deletion');
  assert.equal(toolTr.document_id, 'tool:tr:exon-44-deletion');
  assert.equal(toolTr.url, 'https://dmdwarrior.com/duchenne-exon-deletion-tool/tr/exon-44-deletion');
});

test('excludes clinical trial and dictionary hub/listing/sitemap pages', () => {
  for (const u of [
    'https://dmdwarrior.com/clinical-trials/',
    'https://dmdwarrior.com/clinical-trials/tr',
    'https://dmdwarrior.com/clinical-trials/active-studies',
    'https://dmdwarrior.com/clinical-trials/exon-skipping-trials',
    'https://dmdwarrior.com/clinical-trials/tr/phase-3-trials',
    'https://dmdwarrior.com/clinical-trials/trials-in-usa',
    'https://dmdwarrior.com/clinical-trials/tr/recruiting-trials',
    'https://dmdwarrior.com/duchenne-dictionary/',
    'https://dmdwarrior.com/duchenne-dictionary/tr',
    'https://dmdwarrior.com/duchenne-dictionary/sitemaps/en',
  ]) {
    excluded(u, null);
  }
  excluded('https://dmdwarrior.com/clinical-trials/active-studies', 'hub_page');
  excluded('https://dmdwarrior.com/duchenne-dictionary/sitemaps/en', 'sitemap_file');
});

test('buildInventory deduplicates, flags conflicts and computes translation completeness', () => {
  const raw = [
    { sitemap: 'post-sitemap1.xml', loc: 'https://dmdwarrior.com/hello/', lastmod: '2026-12-01T00:00:00+00:00' },
    { sitemap: 'post-sitemap1.xml', loc: 'https://dmdwarrior.com/hello/', lastmod: '2026-12-02T00:00:00+00:00' },
    { sitemap: 'post-sitemap1.xml', loc: 'https://dmdwarrior.com/hello', lastmod: '2026-12-03T00:00:00+00:00' },
    { sitemap: 'post-sitemap1.xml', loc: 'https://dmdwarrior.com/tr/hello/', lastmod: '2026-12-02T00:00:00+00:00' },
    { sitemap: 'category-sitemap.xml', loc: 'https://dmdwarrior.com/category/research/' },
    { sitemap: 'clinical-trials/sitemap.xml', loc: 'https://dmdwarrior.com/clinical-trials/' },
    { sitemap: 'clinical-trials/sitemap.xml', loc: 'https://dmdwarrior.com/clinical-trials/demo-trial', lastmod: '2026-12-20T00:00:00.000Z' },
  ];
  const inv = buildInventory(raw);
  assert.equal(inv.entries.length, 3); // hello en, hello tr, demo trial
  const hello = inv.entries.find((e) => e.document_id === 'article:en:hello');
  assert.equal(hello.url, 'https://dmdwarrior.com/hello/');
  assert.equal(hello.lastmod, '2026-12-01T00:00:00+00:00');
  assert.equal(inv.duplicates.duplicateUrlCount, 1);
  assert.equal(inv.duplicates.conflictingIds.length, 1);
  assert.equal(inv.excluded.byReason.archive, 1);
  assert.equal(inv.excluded.byReason.hub_page, 1);
  assert.equal(inv.translationGroups.complete, 0); // neither group has all 10 locales
  assert.equal(inv.translationGroups.incomplete.length, 2);

  const summary = summarizeInventory(inv);
  assert.equal(summary.totalContentUrls, 3);
  assert.equal(summary.byType.article, 2);
  assert.equal(summary.byType.clinical_trial, 1);
  assert.equal(summary.byLocale.en, 2);
  assert.equal(summary.byLocale.tr, 1);
  assert.equal(summary.translationGroups.incomplete, 2);
});
