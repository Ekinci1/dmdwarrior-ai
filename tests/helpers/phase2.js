/** Shared deterministic fixtures for Phase 2 indexing tests (no network, no model). */
export function makeEntry(overrides = {}) {
  const locale = overrides.locale ?? 'en';
  const sourceType = overrides.source_type ?? 'article';
  const sourceId = overrides.source_id ?? 'demo';
  const url = overrides.url ?? `https://dmdwarrior.com/${locale === 'en' ? '' : locale + '/'}${sourceId}/`;
  return {
    document_id: `${sourceType}:${locale}:${sourceId}`,
    source_type: sourceType,
    source_id: sourceId,
    translation_group_id: `${sourceType}:${sourceId}`,
    locale,
    url,
    lastmod: '2026-12-01T00:00:00+00:00',
    sitemap: 'post-sitemap1.xml',
    ...overrides,
  };
}

export function makeInventory(entries) {
  return { entries, excluded: { byReason: {}, samples: {} }, duplicates: { duplicateUrlCount: 0, conflictingIds: [] }, translationGroups: { total: 0, complete: 0, incomplete: [] } };
}

export function makeHtml({
  title = 'Test page',
  description = 'Test description about exon skipping in Duchenne muscular dystrophy.',
  body = 'Exon skipping is a therapeutic strategy for Duchenne muscular dystrophy that aims to restore the reading frame. '.repeat(4),
  jsonLd = null,
  canonical = null,
} = {}) {
  const ld = jsonLd === null ? '' : `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`;
  const can = canonical ? `<link rel="canonical" href="${canonical}" />` : '';
  return `<!doctype html><html><head><title>${title}</title>
<meta property="og:title" content="${title}" />
<meta name="description" content="${description}" />
${can}${ld}
</head><body><nav>Navigation noise</nav><main><article><h1>${title}</h1><p>${body}</p></article></main><footer>Footer noise</footer></body></html>`;
}

export function makeFetcher(pages) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const page = pages[url];
    if (!page) return { outcome: 'removed', status: 404, finalUrl: url };
    if (typeof page === 'function') return page(url);
    if (page.outcome) return page;
    return { outcome: 'ok', status: 200, finalUrl: url, html: page.html };
  };
  fn.calls = calls;
  return fn;
}
