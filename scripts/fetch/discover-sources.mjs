#!/usr/bin/env node
/**
 * Read-only source discovery for DMDWarrior public content.
 * Fetches public sitemaps + WordPress REST metadata at low rate, classifies URLs by
 * source type and locale, and writes an inventory to local-data/discovery/.
 * Never modifies the live site, never logs in, never bypasses access controls.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchText, createRateLimiter } from '../../src/indexer/sources/http.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CACHE = path.join(ROOT, 'local-data', 'raw', 'sitemaps');
const OUT = path.join(ROOT, 'local-data', 'discovery');
const ORIGIN = 'https://dmdwarrior.com';
const LOCALES = ['en', 'tr', 'zh', 'hi', 'es', 'fr', 'de', 'pt', 'ru', 'ar'];
const limiter = createRateLimiter({ minIntervalMs: 300 });

const CT_FUNCTIONAL = new Set([
  '', 'active-studies', 'statistics', 'map', 'pipeline',
  'anti-inflammatory-trials', 'early-phase-1-trials', 'exon-skipping-trials',
  'gene-therapy-trials', 'muscle-protection-trials', 'other-therapy-trials',
  'phase-1-2-trials', 'phase-1-trials', 'phase-2-3-trials', 'phase-2-trials',
  'phase-3-trials', 'phase-4-trials',
]);

async function get(url) {
  return fetchText(url, { cacheDir: CACHE, limiter, maxBytes: 6_000_000 });
}

function parseSitemap(xml) {
  const entries = [];
  for (const block of xml.match(/<url>[\s\S]*?<\/url>/g) || []) {
    const loc = block.match(/<loc>(.*?)<\/loc>/)?.[1];
    if (!loc) continue;
    const lastmod = block.match(/<lastmod>(.*?)<\/lastmod>/)?.[1] ?? null;
    const alternates = [...block.matchAll(/<xhtml:link[^>]*rel="alternate"[^>]*>/g)].map((m) => ({
      hreflang: m[0].match(/hreflang="([^"]+)"/)?.[1] ?? null,
      href: m[0].match(/href="([^"]+)"/)?.[1] ?? null,
    }));
    entries.push({ loc, lastmod, alternates });
  }
  return entries;
}

export function classifyUrl(loc) {
  const url = new URL(loc);
  const segments = url.pathname.split('/').filter(Boolean);
  const first = segments[0] ?? '';

  if (first === 'clinical-trials') {
    const after = segments.slice(1);
    let locale = 'en';
    let rest = after;
    if (after.length > 0 && LOCALES.includes(after[0])) {
      locale = after[0];
      rest = after.slice(1);
    }
    if (rest.length === 0) return { type: 'hub_page', source: 'clinical_trials_hub', locale };
    if (rest.length === 1 && (CT_FUNCTIONAL.has(rest[0]) || rest[0] === 'recruiting-trials' || rest[0].startsWith('trials-in-'))) {
      return { type: 'hub_page', source: 'clinical_trials_hub', locale };
    }
    return { type: 'clinical_trial', source: 'clinical_trials_hub', locale };
  }

  if (first === 'duchenne-dictionary') {
    const after = segments.slice(1);
    if (after.length === 0) return { type: 'hub_page', source: 'dictionary', locale: 'en' };
    if ((after[0] === 'sitemaps') || (after.length === 1 && LOCALES.includes(after[0]))) {
      return { type: 'hub_page', source: 'dictionary', locale: LOCALES.includes(after[0]) ? after[0] : 'en' };
    }
    let locale = 'en';
    let rest = after;
    if (LOCALES.includes(after[0]) && after.length > 1) {
      locale = after[0];
      rest = after.slice(1);
    }
    return { type: 'dictionary', source: 'dictionary', locale, slug: rest.join('/') };
  }

  if (first === 'duchenne-exon-deletion-tool') {
    const after = segments.slice(1);
    const locale = after.length > 0 && LOCALES.includes(after[0]) ? after[0] : 'en';
    return { type: 'tool', source: 'exon_tool', locale, slug: after.join('/') };
  }

  // WordPress: translated pages are prefixed with /{locale}/...
  if (segments.length > 1 && LOCALES.includes(first)) {
    return { type: 'wp_content', source: 'wordpress', locale: first, slug: segments.slice(1).join('/') };
  }
  if (first === 'category' || first === 'tag' || first === 'author') {
    return { type: 'archive', source: 'wordpress', locale: 'en' };
  }
  return { type: 'wp_content', source: 'wordpress', locale: 'en', slug: segments.join('/') };
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const started = Date.now();
  const requests = [];
  const wrap = async (url) => {
    const r = await get(url);
    requests.push({ url, status: r.status, bytes: r.bytes, fromCache: r.fromCache });
    return r;
  };

  const robots = await wrap(`${ORIGIN}/robots.txt`);
  const sitemaps = {};
  const indexXml = (await wrap(`${ORIGIN}/sitemap_index.xml`)).text;
  const indexSitemaps = [...indexXml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);

  const extraSitemaps = [
    `${ORIGIN}/clinical-trials/sitemap.xml`,
    `${ORIGIN}/duchenne-dictionary/sitemap.xml`,
    `${ORIGIN}/duchenne-exon-deletion-tool/sitemap.xml`,
  ];

  for (const sm of indexSitemaps.filter((u) => !/news-sitemap/.test(u))) {
    const xml = (await wrap(sm)).text;
    sitemaps[sm] = parseSitemap(xml);
  }
  for (const sm of extraSitemaps.slice(0, 2)) {
    const xml = (await wrap(sm)).text;
    if (sm.includes('dictionary/sitemap.xml')) {
      const langSitemaps = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
      const all = [];
      for (const ls of langSitemaps) {
        const lxml = (await wrap(ls)).text;
        all.push(...parseSitemap(lxml));
      }
      sitemaps[sm] = all;
      sitemaps.__dictionaryLanguageSitemaps = langSitemaps;
    } else {
      sitemaps[sm] = parseSitemap(xml);
    }
  }
  {
    const sm = extraSitemaps[2];
    sitemaps[sm] = parseSitemap((await wrap(sm)).text);
  }

  // WordPress REST metadata (public, read-only)
  const restPosts = await fetchText(
    `${ORIGIN}/wp-json/wp/v2/posts?per_page=1&_fields=id,link`,
    { cacheDir: path.join(ROOT, 'local-data', 'raw', 'rest'), limiter, useCache: false },
  );
  const restPages = await wrap(`${ORIGIN}/wp-json/wp/v2/pages?per_page=100&_fields=id,link,title,modified`);
  const restPagesJson = JSON.parse(restPages.text);
  const restRoot = await fetchText(`${ORIGIN}/wp-json/`, {
    cacheDir: path.join(ROOT, 'local-data', 'raw', 'rest'),
    maxBytes: 600_000,
    limiter,
  });
  const namespaces = JSON.parse(restRoot.text).namespaces || [];

  // Aggregate WP sitemap entries (dedupe by URL)
  const allEntries = new Map();
  for (const [sm, entries] of Object.entries(sitemaps)) {
    if (sm.startsWith('__') || sm.includes('category-sitemap')) continue;
    for (const e of entries) {
      if (!allEntries.has(e.loc)) allEntries.set(e.loc, { ...e, sitemap: sm });
    }
  }

  const counts = {};
  const byTypeLocale = {};
  for (const e of allEntries.values()) {
    const c = classifyUrl(e.loc);
    counts[c.type] = (counts[c.type] || 0) + 1;
    byTypeLocale[c.type] ??= Object.fromEntries(LOCALES.map((l) => [l, 0]));
    if (byTypeLocale[c.type][c.locale] !== undefined) byTypeLocale[c.type][c.locale]++;
    // WP sitemaps only list English URLs; record whether any translated WP URL appears there
    if (c.type === 'wp_content' && c.locale !== 'en') byTypeLocale.wp_translated_in_wp_sitemap = (byTypeLocale.wp_translated_in_wp_sitemap || 0) + 1;
  }

  // Clinical trial URL classification detail (study vs hub)
  const ctEntries = Object.entries(sitemaps).filter(([k]) => k.endsWith('clinical-trials/sitemap.xml'))
    .flatMap(([, v]) => v);
  const ctClassified = ctEntries.map((e) => ({ loc: e.loc, lastmod: e.lastmod, ...classifyUrl(e.loc) }));
  const ctHub = ctClassified.filter((c) => c.type === 'hub_page');
  const ctStudies = ctClassified.filter((c) => c.type === 'clinical_trial');

  const summary = {
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    requests: requests.map((r) => ({ ...r })),
    robots: { bytes: robots.bytes, sitemapLines: robots.text.split(/\r?\n/).filter((l) => /^sitemap:/i.test(l)) },
    sitemapFiles: {
      index: indexSitemaps,
      clinicalTrials: `${ORIGIN}/clinical-trials/sitemap.xml`,
      dictionaryLanguageSitemaps: sitemaps.__dictionaryLanguageSitemaps,
      exonTool: `${ORIGIN}/duchenne-exon-deletion-tool/sitemap.xml`,
    },
    uniqueSitemapUrls: allEntries.size,
    countsByType: counts,
    countsByTypeLocale: byTypeLocale,
    wordpress: {
      restPostsTotal: Number(restPosts.headers['x-wp-total'] || NaN),
      restPostsSample: JSON.parse(restPosts.text),
      restPagesCount: restPagesJson.length,
      restPages: restPagesJson.map((p) => ({ id: p.id, link: p.link, title: p.title?.rendered, modified: p.modified })),
      restNamespaces: namespaces,
      translatePressRestNamespacePresent: namespaces.some((n) => /translatepress|trp/i.test(n)),
      wpSitemaps: {
        posts: Object.entries(sitemaps).filter(([k]) => /post-sitemap/.test(k)).map(([k, v]) => ({ sitemap: k, urls: v.length })),
        pages: Object.entries(sitemaps).filter(([k]) => /page-sitemap/.test(k)).map(([k, v]) => ({ sitemap: k, urls: v.length })),
      },
    },
    clinicalTrials: {
      totalInSitemap: ctClassified.length,
      hubPages: ctHub.map((c) => c.loc),
      studyCount: ctStudies.length,
      byLocale: ctStudies.reduce((acc, c) => { acc[c.locale] = (acc[c.locale] || 0) + 1; return acc; }, {}),
      sampleStudies: ctStudies.slice(0, 5).map((c) => c.loc),
    },
  };
  await writeFile(path.join(OUT, 'source-summary.json'), JSON.stringify(summary, null, 2) + '\n');

  // Full classified URL list for later sampling (local only).
  const allList = [...allEntries.values()].map((e) => ({ ...e, ...classifyUrl(e.loc) }));
  await writeFile(path.join(OUT, 'all-sitemap-urls.jsonl'), allList.map((x) => JSON.stringify(x)).join('\n') + '\n');

  console.log(JSON.stringify({
    durationMs: summary.durationMs,
    requests: summary.requests.length,
    uniqueSitemapUrls: summary.uniqueSitemapUrls,
    countsByType: summary.countsByType,
    countsByTypeLocale: summary.countsByTypeLocale,
    wpRestPostsTotal: summary.wordpress.restPostsTotal,
    wpRestPagesCount: summary.wordpress.restPagesCount,
    translatePressRestNamespacePresent: summary.wordpress.translatePressRestNamespacePresent,
    clinicalTrialsStudyCount: summary.clinicalTrials.studyCount,
    clinicalTrialsByLocale: summary.clinicalTrials.byLocale,
  }, null, 2));
  console.log('hub pages (CT):', ctHub.map((c) => c.loc).join(', '));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
