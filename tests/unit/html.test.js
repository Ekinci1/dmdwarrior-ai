import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeHtmlEntities,
  extractAlternates,
  extractCanonical,
  extractJsonLdNodes,
  extractMainText,
  extractMetadata,
  summarizeText,
} from '../../src/indexer/normalize/html.js';
import { chunkText } from '../../src/indexer/normalize/chunk.js';

const WP_HTML = `<!doctype html><html lang="tr"><head>
<title>Başlık | DMD Warrior</title>
<meta property="og:title" content="Viltolarsen Faz 3 Sonuçları" />
<meta name="description" content="Kısa Türkçe açıklama." />
<meta property="article:published_time" content="2026-12-29T21:09:42+03:00" />
<meta property="article:modified_time" content="2026-12-29T21:56:40+03:00" />
<link rel="canonical" href="https://dmdwarrior.com/tr/example/" />
<link rel="alternate" hreflang="en-US" href="https://dmdwarrior.com/example/" />
<link rel="alternate" hreflang="tr-TR" href="https://dmdwarrior.com/tr/example/" />
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"NewsArticle","headline":"Headline","datePublished":"2026-12-29T21:09:42+03:00","dateModified":"2026-12-29T21:56:40+03:00"}]}</script>
</head><body>
<div class="wrapper"><nav><a href="/">Home</a></nav>
<div class="td-post-content tagdiv-type"><h2>Bölüm</h2><p>Makale metni burada.</p><script>alert('x')</script><p>İkinci paragraf NCT04906460.</p></div>
<footer>Footer noise</footer></div>
</body></html>`;

const APP_HTML = `<!doctype html><html><head>
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"DefinedTerm","name":"Exon Skipping","description":"Tanım burada.","url":"https://dmdwarrior.com/duchenne-dictionary/exon-skipping"},{"@type":"BreadcrumbList"}]}</script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"MedicalStudy","identifier":"NCT04906460","name":"Study name"}</script>
</head><body><header>Header noise</header><main><h1>Exon Skipping</h1><p>Tanım metni burada ve yeterince uzun bir paragraf.</p><ul><li>Madde bir</li><li>Madde iki</li></ul></main><footer>Footer noise</footer></body></html>`;

test('decodeHtmlEntities decodes numeric and named entities', () => {
  assert.equal(decodeHtmlEntities('Exon&#8217;s &amp; &quot;trial&quot; &ndash; ok'), 'Exon’s & "trial" – ok');
  assert.equal(decodeHtmlEntities('&#x4E2D;&#x6587;'), '中文');
});

test('extractMetadata reads OG title/description and article dates', () => {
  const meta = extractMetadata(WP_HTML);
  assert.equal(meta.title, 'Viltolarsen Faz 3 Sonuçları');
  assert.equal(meta.description, 'Kısa Türkçe açıklama.');
  assert.equal(meta.publishedAt, '2026-12-29T18:09:42.000Z');
  assert.equal(meta.modifiedAt, '2026-12-29T18:56:40.000Z');
});

test('extractMetadata prefers DefinedTerm name when no OG title exists', () => {
  const meta = extractMetadata(APP_HTML);
  assert.equal(meta.title, 'Exon Skipping');
  assert.equal(meta.description, 'Tanım burada.');
  assert.deepEqual(meta.nctIds, ['NCT04906460']);
});

test('extractJsonLdNodes flattens @graph and ignores invalid JSON', () => {
  const html = '<script type="application/ld+json">{bad json</script><script type="application/ld+json">{"@graph":[{"@type":"Thing"},{"@type":"Other"}]}</script>';
  const nodes = extractJsonLdNodes(html);
  assert.deepEqual(nodes.map((n) => n['@type']), ['Thing', 'Other']);
});

test('extractMainText uses td-post-content and removes scripts/nav/footer', () => {
  const text = extractMainText(WP_HTML);
  assert.match(text, /Makale metni burada/);
  assert.match(text, /İkinci paragraf NCT04906460/);
  assert.doesNotMatch(text, /alert/);
  assert.doesNotMatch(text, /Footer noise/);
  assert.doesNotMatch(text, /Home/);
});

test('extractMainText falls back to main element for app pages', () => {
  const text = extractMainText(APP_HTML);
  assert.match(text, /Tanım metni burada/);
  assert.match(text, /Madde iki/);
  assert.doesNotMatch(text, /Header noise/);
  assert.doesNotMatch(text, /Footer noise/);
});

test('extractCanonical and extractAlternates parse link tags', () => {
  assert.equal(extractCanonical(WP_HTML), 'https://dmdwarrior.com/tr/example/');
  const alts = extractAlternates(WP_HTML);
  assert.equal(alts.length, 2);
  assert.deepEqual(alts[0], { hreflang: 'en-US', href: 'https://dmdwarrior.com/example/' });
});

test('summarizeText returns a short source-derived excerpt', () => {
  const text = 'Short.\n' + 'This is a long paragraph that should be shortened for the description field. '.repeat(6);
  const s = summarizeText(text, 120);
  assert.ok(s.length <= 121);
  assert.ok(s.endsWith('…'));
});

test('chunkText respects maxChars and maxChunks', () => {
  const para = 'This is a sentence. '.repeat(80);
  const chunks = chunkText(para, { maxChars: 200, maxChunks: 3 });
  assert.ok(chunks.length > 0 && chunks.length <= 3);
  for (const c of chunks) assert.ok(c.length <= 200, `chunk length ${c.length}`);
  assert.deepEqual(chunkText('   '), []);
});

test('chunkText hard-slices a single overlong token sequence', () => {
  const chunks = chunkText('a'.repeat(1000), { maxChars: 300, maxChunks: 10 });
  assert.equal(chunks.length, 4);
  assert.equal(chunks[0].length, 300);
});
