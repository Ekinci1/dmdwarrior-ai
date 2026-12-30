#!/usr/bin/env node
/**
 * Builds the Phase 1 representative sample corpus:
 *   - 100 published DMDWarrior pages: 10 balanced locales x 10 documents
 *     (4 dictionary terms, 3 clinical trial pages, 2 news/articles, 1 exon tool page).
 *   - URLs come only from the discovered sitemap inventory (never invented).
 *   - Low-volume fetching (~2 requests/sec, single worker), local raw cache.
 *   - Output: local-data/sample-corpus.jsonl (local only, gitignored).
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchText, createRateLimiter } from '../../src/indexer/sources/http.js';
import {
  extractMetadata,
  extractMainText,
  extractAlternates,
  extractCanonical,
  summarizeText,
} from '../../src/indexer/normalize/html.js';
import { chunkText } from '../../src/indexer/normalize/chunk.js';
import { parseAllowedUrl } from '../../src/security/url.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DISCOVERY = path.join(ROOT, 'local-data', 'discovery', 'all-sitemap-urls.jsonl');
const RAW_CACHE = path.join(ROOT, 'local-data', 'raw', 'pages');
const OUT_DIR = path.join(ROOT, 'local-data');
const INDEX_VERSION = 'phase1-sample-v1';

export const LOCALES = ['en', 'tr', 'zh', 'hi', 'es', 'fr', 'de', 'pt', 'ru', 'ar'];
export const SELECTION = {
  dictionary: ['exon-skipping', 'reading-frame', 'dystrophin', 'nonsense-mutation'],
  clinical_trial: [
    'wve-n531-forward-53-phase-1b-2',
    'avidity-biosciences-exon-44-skipping-safari44-phase-3-clinical-trial',
    'elevidys-envision-phase-3-clinical-trial',
  ],
  article: ['viltolarsen-phase-3-results-racer53-x', 'what-is-exon-skipping-and-how-does-it-work'],
  tool: ['exon-44-deletion'],
};

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

function buildSelection(inventory) {
  const selected = [];
  for (const locale of LOCALES) {
    const pool = inventory.filter((x) => x.locale === locale);
    for (const [type, slugs] of Object.entries(SELECTION)) {
      for (const slug of slugs) {
        const inventoryType = type === 'article' ? 'wp_content' : type;
        const candidates = pool.filter((x) => x.type === inventoryType && (x.slug === slug || x.loc.endsWith(`/${slug}`) || x.loc.endsWith(`/${slug}/`)));
        const exactSlug = candidates.find((x) => x.slug === slug);
        const hit = exactSlug || candidates[0];
        if (!hit) throw new Error(`Selection not found in sitemap inventory: ${type}/${locale}/${slug}`);
        selected.push({ type, locale, slug, url: hit.loc, sitemap: hit.sitemap, lastmod: hit.lastmod });
      }
    }
  }
  return selected;
}

function mapSourceType(type) {
  return type; // article | clinical_trial | dictionary | tool
}

async function main() {
  await mkdir(RAW_CACHE, { recursive: true });
  const inventory = (await readFile(DISCOVERY, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
  const selected = buildSelection(inventory);
  const limiter = createRateLimiter({ minIntervalMs: 400 });
  const docs = [];
  const failures = [];
  let fetchedNow = 0;

  for (let i = 0; i < selected.length; i++) {
    const item = selected[i];
    const docId = `${mapSourceType(item.type)}:${item.locale}:${item.slug}`;
    try {
      const res = await fetchText(item.url, {
        cacheDir: RAW_CACHE,
        limiter,
        timeoutMs: 30_000,
        maxBytes: 4_000_000,
      });
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      if (!res.fromCache) fetchedNow++;
      const html = res.text;
      const meta = extractMetadata(html);
      const canonical = extractCanonical(html);
      const alternates = extractAlternates(html);
      const mainText = extractMainText(html);
      const canonicalNorm = canonical ? new URL(canonical).href : null;
      const requestedNorm = new URL(item.url).href;
      const canonicalMatches = canonicalNorm === requestedNorm;

      let nctIds = [...meta.nctIds];
      if (item.type !== 'clinical_trial') {
        const found = [...mainText.matchAll(/NCT\d{8}/g)].map((m) => m[0]);
        nctIds = [...new Set([...nctIds, ...found])];
      }
      nctIds = nctIds.filter((n) => /^NCT\d{8}$/.test(n)).sort();

      const title = meta.title || item.slug.replace(/-/g, ' ');
      const description = meta.description || summarizeText(mainText, 240);
      const maxChars = item.locale === 'zh' ? 420 : 700;
      const chunks = chunkText(mainText, { maxChars, maxChunks: 5 }).map((text, idx) => ({
        chunk_id: `${docId}#${idx + 1}`,
        document_id: docId,
        section_title: null,
        position: idx,
        text,
        text_hash: sha256(text),
      }));
      const contentMaterial = JSON.stringify({ title, description, mainText });
      const doc = {
        document_id: docId,
        source_type: mapSourceType(item.type),
        source_id: item.slug,
        locale: item.locale,
        translation_group_id: `${mapSourceType(item.type)}:${item.slug}`,
        url: item.url,
        title,
        description,
        published_at: meta.publishedAt,
        modified_at: meta.modifiedAt,
        nct_ids: nctIds,
        tags: [],
        content_hash: sha256(contentMaterial),
        status: 'published',
        last_verified_at: new Date().toISOString(),
        index_version: INDEX_VERSION,
        extraction: {
          canonical,
          canonical_matches_url: canonicalMatches,
          hreflang_count: alternates.length,
          main_text_chars: mainText.length,
          chunk_count: chunks.length,
          jsonld_types: [...new Set(meta.jsonLdTypes)],
          from_cache: res.fromCache,
        },
        chunks,
      };
      parseAllowedUrl(doc.url, ['dmdwarrior.com']);
      docs.push(doc);
      if ((i + 1) % 10 === 0) console.log(`progress ${i + 1}/${selected.length} docs (fetched now: ${fetchedNow})`);
    } catch (err) {
      failures.push({ ...item, docId, error: String(err?.message || err) });
      console.error(`FAILED ${docId}: ${err?.message || err}`);
    }
  }

  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(path.join(OUT_DIR, 'sample-corpus.jsonl'), docs.map((d) => JSON.stringify(d)).join('\n') + '\n');
  const summary = {
    generatedAt: new Date().toISOString(),
    indexVersion: INDEX_VERSION,
    requested: selected.length,
    succeeded: docs.length,
    failed: failures.length,
    failures,
    fetchedNow,
    byLocale: docs.reduce((acc, d) => { acc[d.locale] = (acc[d.locale] || 0) + 1; return acc; }, {}),
    byType: docs.reduce((acc, d) => { acc[d.source_type] = (acc[d.source_type] || 0) + 1; return acc; }, {}),
    totalChunks: docs.reduce((n, d) => n + d.chunks.length, 0),
    chunkCounts: docs.reduce((acc, d) => { acc[d.chunks.length] = (acc[d.chunks.length] || 0) + 1; return acc; }, {}),
    emptyDescription: docs.filter((d) => !d.description).map((d) => d.document_id),
    canonicalMismatch: docs.filter((d) => !d.extraction.canonical_matches_url).map((d) => ({ id: d.document_id, url: d.url, canonical: d.extraction.canonical })),
    nctDocIds: docs.filter((d) => d.nct_ids.length > 0).length,
    withDates: {
      published: docs.filter((d) => d.published_at).length,
      modified: docs.filter((d) => d.modified_at).length,
    },
  };
  await writeFile(path.join(OUT_DIR, 'sample-corpus-summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
