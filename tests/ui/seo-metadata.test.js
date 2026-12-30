import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_LOCALES } from '../../web/ui/ui-core.js';
import {
  HREFLANG_BY_LOCALE,
  SITE_ORIGIN,
  canonicalUrl,
  escapeHtml,
  getLocaleMessages,
  renderLandingHtml,
} from '../../src/server/seo.js';
import { APPROVED_SEO_METADATA } from '../helpers/seo-metadata.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOCALES_DIR = path.join(ROOT, 'web', 'ui', 'locales');

function countMatches(text, re) {
  return (text.match(re) || []).length;
}
function metaContent(html, attrName, attrValue) {
  const re = new RegExp(`<meta ${attrName}="${attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" content="([^"]*)">`, 'g');
  return [...html.matchAll(re)].map((m) => m[1]);
}
function extractJsonLd(html) {
  const raw = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(raw, 'JSON-LD present');
  return JSON.parse(raw);
}

test('approved multilingual SEO metadata is exact in all 10 locale files with length and brand constraints', async () => {
  const titles = new Set();
  const descriptions = new Set();
  for (const locale of SUPPORTED_LOCALES) {
    const expected = APPROVED_SEO_METADATA[locale];
    assert.ok(expected, `approved metadata exists for ${locale}`);
    const data = JSON.parse(await readFile(path.join(LOCALES_DIR, `${locale}.json`), 'utf8'));
    assert.equal(data.seoTitle, expected.title, `${locale} seoTitle exact`);
    assert.equal(data.seoDescription, expected.description, `${locale} seoDescription exact`);
    // Mirrored legacy metadata fields stay in sync with the same approved source.
    assert.equal(data.pageTitle, expected.title, `${locale} pageTitle mirror`);
    assert.equal(data.metaDescription, expected.description, `${locale} metaDescription mirror`);
    assert.ok(!/\uFFFD/.test(data.seoTitle) && !/\uFFFD/.test(data.seoDescription), `${locale} Unicode not corrupted`);
    assert.equal(Array.from(data.seoDescription).length <= 160, true, `${locale} description code points <= 160`);
    assert.equal(data.seoDescription.length <= 160, true, `${locale} description length <= 160`);
    assert.equal((data.seoTitle.match(/DMDWarrior/gi) || []).length, 1, `${locale} brand appears once in title`);
    assert.ok(data.seoTitle.trim().length > 0 && data.seoDescription.trim().length > 0, `${locale} non-empty metadata`);
    titles.add(data.seoTitle);
    descriptions.add(data.seoDescription);
  }
  assert.equal(titles.size, 10, '10 unique approved SEO titles');
  assert.equal(descriptions.size, 10, '10 unique approved meta descriptions');
});

test('SSR HTML renders one title/description per locale with consistent OG/Twitter, canonical, hreflang, RTL and unchanged schema/images', async () => {
  for (const locale of SUPPORTED_LOCALES) {
    const expected = APPROVED_SEO_METADATA[locale];
    const escapedTitle = escapeHtml(expected.title);
    const escapedDescription = escapeHtml(expected.description);
    const messages = await getLocaleMessages(locale);
    const html = renderLandingHtml(locale, messages);

    const titleTags = [...html.matchAll(/<title>([\s\S]*?)<\/title>/g)].map((m) => m[1]);
    assert.deepEqual(titleTags, [escapedTitle], `${locale} exactly one title with approved text`);
    const descValues = metaContent(html, 'name', 'description');
    assert.deepEqual(descValues, [escapedDescription], `${locale} exactly one meta description with approved text`);

    assert.deepEqual(metaContent(html, 'property', 'og:title'), [escapedTitle], `${locale} og:title matches SEO title`);
    assert.deepEqual(metaContent(html, 'property', 'og:description'), [escapedDescription], `${locale} og:description matches meta description`);
    assert.deepEqual(metaContent(html, 'name', 'twitter:title'), [escapedTitle], `${locale} twitter:title matches SEO title`);
    assert.deepEqual(metaContent(html, 'name', 'twitter:description'), [escapedDescription], `${locale} twitter:description matches meta description`);
    assert.deepEqual(metaContent(html, 'property', 'og:image'), [`${SITE_ORIGIN}/ui/brand/favicon-512.png`], `${locale} og:image unchanged`);
    assert.deepEqual(metaContent(html, 'name', 'twitter:image'), [`${SITE_ORIGIN}/ui/brand/favicon-512.png`], `${locale} twitter:image unchanged`);
    assert.equal(countMatches(html, /<meta[^>]+name=["']keywords["']/gi), 0, `${locale} no meta keywords`);

    assert.ok(html.includes(`<link rel="canonical" href="${canonicalUrl(locale)}">`), `${locale} canonical unchanged`);
    const hreflangs = Object.fromEntries([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map((m) => [m[1], m[2]]));
    assert.equal(Object.keys(hreflangs).length, 11, `${locale} 11 hreflang links`);
    for (const code of SUPPORTED_LOCALES) {
      assert.equal(hreflangs[HREFLANG_BY_LOCALE[code]], canonicalUrl(code), `${locale} hreflang ${code}`);
    }
    assert.equal(hreflangs['x-default'], `${SITE_ORIGIN}/`, `${locale} x-default`);
    assert.ok(html.includes(`<html lang="${messages.htmlLang}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"`), `${locale} lang/dir/RTL`);
    assert.ok(html.includes(`<h1 class="ddw-header__title">${escapeHtml(messages.headerHeadline)}</h1>`), `${locale} H1 preserved`);
    assert.equal(countMatches(html, /<h1\b/g), 1, `${locale} single H1`);

    const ld = extractJsonLd(html);
    assert.equal(ld['@context'], 'https://schema.org');
    assert.deepEqual(ld['@graph'].map((n) => n['@type']), ['WebApplication', 'Organization'], `${locale} schema graph structure unchanged`);
    const webapp = ld['@graph'][0];
    assert.deepEqual(Object.keys(webapp), ['@type', '@id', 'name', 'url', 'description', 'inLanguage', 'availableLanguage', 'isAccessibleForFree', 'publisher'], `${locale} WebApplication structure unchanged`);
    assert.equal(webapp.name, 'DMDWarrior AI', `${locale} schema name unchanged`);
    assert.equal(webapp.url, canonicalUrl(locale), `${locale} schema url unchanged`);
    assert.equal(webapp.description, expected.description, `${locale} schema description uses approved metadata`);
    const org = ld['@graph'][1];
    assert.deepEqual(org, {
      '@type': 'Organization',
      '@id': `${SITE_ORIGIN}/#organization`,
      name: 'DMDWarrior',
      url: 'https://dmdwarrior.com',
      logo: `${SITE_ORIGIN}/ui/brand/favicon-512.png`,
    }, `${locale} Organization schema unchanged`);
  }
});
