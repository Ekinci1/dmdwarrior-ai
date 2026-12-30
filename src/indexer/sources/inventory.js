/**
 * Deterministic source inventory: maps discovered DMDWarrior URLs (sitemaps) to
 * indexable content records with type, locale, stable source_id, translation group
 * and document_id. Never invents URLs; anything not classified as permitted
 * published content is excluded with an explicit reason.
 */
import { SUPPORTED_LOCALES } from '../../search/text.js';
import { parseAllowedUrl } from '../../security/url.js';

const LOCALES = new Set(SUPPORTED_LOCALES);
const CT_HUB_SLUGS = new Set([
  'active-studies', 'statistics', 'map', 'pipeline', 'recruiting-trials',
  'anti-inflammatory-trials', 'early-phase-1-trials', 'exon-skipping-trials',
  'gene-therapy-trials', 'muscle-protection-trials', 'other-therapy-trials',
  'phase-1-2-trials', 'phase-1-trials', 'phase-2-3-trials', 'phase-2-trials',
  'phase-3-trials', 'phase-4-trials',
]);
const WP_EXCLUDED_PREFIXES = new Set([
  'wp-admin', 'wp-login.php', 'wp-json', 'wp-content', 'wp-includes', 'wp-cron.php',
  'xmlrpc.php', 'feed', 'comments', 'search', 'author', 'tag', 'category', 'page',
]);
const WP_ARCHIVE_PREFIXES = new Set(['category', 'tag', 'author', 'page', 'search', 'feed', 'comments']);

function safeDecode(segment) {
  try { return decodeURIComponent(segment); } catch { return segment; }
}

function contentRecord({ source_type, source_id, locale, url }) {
  const slug = source_id;
  return {
    document_id: `${source_type}:${locale}:${slug}`,
    source_type,
    source_id: slug,
    locale,
    translation_group_id: `${source_type}:${slug}`,
    url,
  };
}

/**
 * Classify one discovered URL.
 * @param {string} rawUrl
 * @param {{allowedHosts?: string[], sourceTypeHint?: 'article'|'page'|null}} [options]
 * @returns {{included:true, record:object} | {included:false, reason:string, detail?:string}}
 */
export function classifyContentUrl(rawUrl, { allowedHosts = ['dmdwarrior.com'], sourceTypeHint = null } = {}) {
  let url;
  try {
    url = parseAllowedUrl(rawUrl, allowedHosts);
  } catch (err) {
    return { included: false, reason: 'invalid_or_external_url', detail: String(err.message || err) };
  }
  if (url.search) return { included: false, reason: 'query_string_url' };
  const segments = url.pathname.split('/').filter(Boolean).map(safeDecode);
  const first = segments[0] ?? '';

  // ---- Clinical Trials Hub ----
  if (first === 'clinical-trials') {
    const after = segments.slice(1);
    let locale = 'en';
    let rest = after;
    if (after.length > 0 && LOCALES.has(after[0])) {
      locale = after[0];
      rest = after.slice(1);
    }
    if (rest.length === 0) return { included: false, reason: 'hub_page', detail: 'clinical-trials hub' };
    if (rest.length === 1) {
      const s = rest[0];
      if (CT_HUB_SLUGS.has(s) || s.startsWith('trials-in-')) {
        return { included: false, reason: 'hub_page', detail: `clinical-trials listing: ${s}` };
      }
    }
    const source_id = rest.join('/');
    return { included: true, record: contentRecord({ source_type: 'clinical_trial', source_id, locale, url: url.href }) };
  }

  // ---- Duchenne Dictionary ----
  if (first === 'duchenne-dictionary') {
    const after = segments.slice(1);
    if (after.length === 0) return { included: false, reason: 'hub_page', detail: 'dictionary root' };
    if (after[0] === 'sitemaps') return { included: false, reason: 'sitemap_file' };
    if (after.length === 1 && LOCALES.has(after[0])) return { included: false, reason: 'hub_page', detail: 'dictionary language root' };
    let locale = 'en';
    let rest = after;
    if (LOCALES.has(after[0])) {
      locale = after[0];
      rest = after.slice(1);
    }
    if (rest.length === 0) return { included: false, reason: 'hub_page', detail: 'dictionary root' };
    if (rest[0] === 'categories') return { included: false, reason: 'dictionary_category_page', detail: 'dictionary category hub (not a term)' };
    const source_id = rest.join('/');
    return { included: true, record: contentRecord({ source_type: 'dictionary', source_id, locale, url: url.href }) };
  }

  // ---- Exon Deletion Tool ----
  if (first === 'duchenne-exon-deletion-tool') {
    const after = segments.slice(1);
    let locale = 'en';
    let rest = after;
    if (after.length > 0 && LOCALES.has(after[0])) {
      locale = after[0];
      rest = after.slice(1);
    }
    const source_id = rest.length === 0 ? 'root' : rest.join('/');
    return { included: true, record: contentRecord({ source_type: 'tool', source_id, locale, url: url.href }) };
  }

  // ---- WordPress content (posts, archives; WP pages excluded by product-owner decision) ----
  if (sourceTypeHint === 'page') {
    return { included: false, reason: 'wp_page_excluded_by_owner', detail: 'WordPress page (Home/Contact/Privacy/... not needed in the AI index)' };
  }
  if (WP_EXCLUDED_PREFIXES.has(first) && WP_ARCHIVE_PREFIXES.has(first)) {
    return { included: false, reason: 'archive', detail: first };
  }
  if (WP_EXCLUDED_PREFIXES.has(first)) {
    return { included: false, reason: 'non_content_wp_path', detail: first };
  }
  let wpLocale = 'en';
  let slugSegments = segments;
  if (segments.length > 1 && LOCALES.has(first)) {
    wpLocale = first;
    slugSegments = segments.slice(1);
  }
  if (slugSegments.length === 1 && (slugSegments[0] === 'feed' || slugSegments[0] === 'comments')) {
    return { included: false, reason: 'feed_or_comments' };
  }
  // Translated WordPress archives look like /{locale}/category/{slug}/ or /{locale}/tag/...
  if (slugSegments.length > 0 && WP_ARCHIVE_PREFIXES.has(slugSegments[0])) {
    return { included: false, reason: 'archive', detail: slugSegments[0] };
  }
  if (slugSegments.length === 0) return { included: false, reason: 'hub_page', detail: 'WordPress root/home' };
  const slug = slugSegments.join('/');
  return { included: true, record: contentRecord({ source_type: 'article', source_id: slug, locale: wpLocale, url: url.href }) };
}

function hintForSitemap(sitemapName = '') {
  const n = String(sitemapName).toLowerCase();
  if (n.includes('page-sitemap')) return 'page';
  if (n.includes('post-sitemap')) return 'article';
  return null;
}

/**
 * Build a deduplicated content inventory from raw sitemap entries.
 * @param {Array<{sitemap:string, loc:string, lastmod?:string|null}>} sitemapEntries
 * @param {{allowedHosts?: string[]}} [options]
 */
export function buildInventory(sitemapEntries, { allowedHosts = ['dmdwarrior.com'] } = {}) {
  const byDocumentId = new Map();
  const excludedByReason = {};
  const excludedSamples = {};
  const duplicateUrls = new Set();
  const conflictingIds = [];

  const exclude = (reason, sample) => {
    excludedByReason[reason] = (excludedByReason[reason] || 0) + 1;
    const list = (excludedSamples[reason] ??= []);
    if (list.length < 3) list.push(sample);
  };

  for (const entry of sitemapEntries) {
    if (!entry || typeof entry.loc !== 'string') continue;
    const hint = hintForSitemap(entry.sitemap);
    const classified = classifyContentUrl(entry.loc, { allowedHosts, sourceTypeHint: hint });
    if (!classified.included) {
      exclude(classified.reason, { url: entry.loc, detail: classified.detail });
      continue;
    }
    const rec = classified.record;
    const full = {
      ...rec,
      lastmod: entry.lastmod ?? null,
      sitemap: entry.sitemap ?? null,
    };
    if (byDocumentId.has(rec.document_id)) {
      const prev = byDocumentId.get(rec.document_id);
      if (prev.url !== full.url) {
        conflictingIds.push({ document_id: rec.document_id, kept: prev.url, ignored: full.url });
        continue;
      }
      duplicateUrls.add(full.url);
      if (!prev.lastmod && full.lastmod) prev.lastmod = full.lastmod;
      continue;
    }
    byDocumentId.set(rec.document_id, full);
  }

  const entries = [...byDocumentId.values()].sort((a, b) => (a.document_id < b.document_id ? -1 : a.document_id > b.document_id ? 1 : 0));

  // Translation coverage per group (expected: all 10 locales).
  const groups = new Map();
  for (const e of entries) {
    if (!groups.has(e.translation_group_id)) groups.set(e.translation_group_id, new Set());
    groups.get(e.translation_group_id).add(e.locale);
  }
  const incompleteGroups = [];
  for (const [group, locales] of groups) {
    if (locales.size < SUPPORTED_LOCALES.length) {
      incompleteGroups.push({ group, missing: SUPPORTED_LOCALES.filter((l) => !locales.has(l)), urlLocales: [...locales] });
    }
  }

  return {
    entries,
    excluded: { byReason: excludedByReason, samples: excludedSamples },
    duplicates: { duplicateUrlCount: duplicateUrls.size, conflictingIds },
    translationGroups: { total: groups.size, complete: groups.size - incompleteGroups.length, incomplete: incompleteGroups },
  };
}

export function summarizeInventory(inventory) {
  const byType = {};
  const byLocale = {};
  const byTypeLocale = {};
  for (const e of inventory.entries) {
    byType[e.source_type] = (byType[e.source_type] || 0) + 1;
    byLocale[e.locale] = (byLocale[e.locale] || 0) + 1;
    byTypeLocale[e.source_type] ??= Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, 0]));
    byTypeLocale[e.source_type][e.locale]++;
  }
  return {
    totalContentUrls: inventory.entries.length,
    byType,
    byLocale,
    byTypeLocale,
    excludedByReason: inventory.excluded.byReason,
    duplicateUrls: inventory.duplicates.duplicateUrlCount,
    conflictingIds: inventory.duplicates.conflictingIds.length,
    translationGroups: {
      total: inventory.translationGroups.total,
      complete: inventory.translationGroups.complete,
      incomplete: inventory.translationGroups.incomplete.length,
      incompleteSample: inventory.translationGroups.incomplete.slice(0, 20),
    },
  };
}
