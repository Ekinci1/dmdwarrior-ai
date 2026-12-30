/**
 * Lightweight HTML metadata/text extraction for public DMDWarrior pages.
 * Source HTML is treated strictly as data. No scripts are executed and no
 * remote resources are loaded from fetched markup.
 */

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ',
  hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”',
  laquo: '«', raquo: '»', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•', times: '×',
  divide: '÷', deg: '°', plusmn: '±', micro: 'µ', para: '¶', sect: '§', euro: '€', pound: '£',
  yen: '¥', cent: '¢', frac12: '½', frac14: '¼', frac34: '¾', sup2: '²', sup3: '³',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', agrave: 'à', egrave: 'è',
  ograve: 'ò', auml: 'ä', euml: 'ë', iuml: 'ï', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö',
  Uuml: 'Ü', szlig: 'ß', ccedil: 'ç', Ccedil: 'Ç', ntilde: 'ñ', Ntilde: 'Ñ', otilde: 'õ',
  acirc: 'â', ecirc: 'ê', ocirc: 'ô', ucirc: 'û',
  aring: 'å', oslash: 'ø', aelig: 'æ', Agrave: 'À', Aacute: 'Á', Eacute: 'É', Oacute: 'Ó',
};

export function decodeHtmlEntities(input) {
  if (!input) return '';
  return String(input).replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code); } catch { return match; }
      }
      return match;
    }
    return NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

function stripNoiseElements(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|canvas|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(script|style|noscript|template|svg|canvas|iframe|object|embed)\b[^>]*\/>/gi, ' ');
}

function metaContent(html, attr, key) {
  const re = new RegExp(`<meta\\b[^>]*${attr}=["']${key}["'][^>]*>`, 'i');
  const tag = html.match(re)?.[0];
  if (!tag) return null;
  return tag.match(/content=["']([\s\S]*?)["']/i)?.[1] ?? null;
}

/** Extract all JSON-LD nodes (flattened @graph arrays). Invalid blocks are ignored. */
export function extractJsonLdNodes(html) {
  const nodes = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    let parsed;
    try { parsed = JSON.parse(m[1].trim()); } catch { continue; }
    const visit = (node) => {
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node['@graph'])) {
        node['@graph'].forEach(visit);
        if (node['@type']) nodes.push(node);
        return;
      }
      nodes.push(node);
    };
    visit(parsed);
  }
  return nodes;
}

function firstNode(nodes, types) {
  return nodes.find((n) => {
    const t = n['@type'];
    const arr = Array.isArray(t) ? t : [t];
    return arr.some((x) => types.includes(x));
  }) ?? null;
}

function cleanDate(value) {
  if (!value || typeof value !== 'string') return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const year = d.getUTCFullYear();
  if (year < 2000 || year > 2100) return null;
  return d.toISOString();
}

/** Extract page-level metadata from meta tags + JSON-LD. */
export function extractMetadata(html) {
  const nodes = extractJsonLdNodes(html);
  const ogTitle = decodeHtmlEntities(metaContent(html, 'property', 'og:title') ?? '').trim();
  const metaDesc = decodeHtmlEntities(metaContent(html, 'name', 'description') ?? '').trim();
  const ogDesc = decodeHtmlEntities(metaContent(html, 'property', 'og:description') ?? '').trim();
  const titleTag = decodeHtmlEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').trim();
  const webpage = firstNode(nodes, ['WebPage', 'MedicalWebPage']);
  const article = firstNode(nodes, ['NewsArticle', 'Article', 'BlogPosting']);
  const defined = firstNode(nodes, ['DefinedTerm']);
  const study = firstNode(nodes, ['MedicalStudy']);
  const app = firstNode(nodes, ['WebApplication']);

  let title = ogTitle || webpage?.name || article?.headline || titleTag || '';
  if (!title && defined?.name) title = `${defined.name}`;
  if (!title && app?.name) title = app.name;
  if (titleTag && !ogTitle && !webpage?.name && titleTag.includes(' | DMD Warrior')) {
    title = titleTag.replace(/\s*\|\s*DMD Warrior\s*$/i, '').trim();
  }

  const description = [metaDesc, ogDesc, article?.description, webpage?.description, defined?.description, app?.description, study?.description]
    .map((x) => (typeof x === 'string' ? decodeHtmlEntities(x).trim() : ''))
    .find((x) => x.length > 0) ?? '';

  const published = cleanDate(article?.datePublished ?? webpage?.datePublished ?? metaContent(html, 'property', 'article:published_time'));
  const modified = cleanDate(
    article?.dateModified ?? webpage?.dateModified ?? metaContent(html, 'property', 'article:modified_time'),
  );

  const nctSet = new Set();
  for (const node of nodes) {
    const ident = node.identifier;
    const values = Array.isArray(ident) ? ident : [ident];
    for (const v of values) {
      const s = typeof v === 'string' ? v : v?.value;
      if (typeof s === 'string' && /^NCT\d{8}$/.test(s.trim())) nctSet.add(s.trim());
    }
  }

  return {
    title: title.replace(/\s+/g, ' ').trim(),
    description: description.replace(/\s+/g, ' ').trim(),
    publishedAt: published,
    modifiedAt: modified,
    nctIds: [...nctSet],
    jsonLdTypes: nodes.map((n) => n['@type']).filter(Boolean).flat(),
    definedTerm: defined ? { name: defined.name ?? null, url: defined.url ?? null } : null,
    study: study ? { name: study.name ?? null, identifier: study.identifier ?? null, status: study.status ?? null, sponsor: study.sponsor?.name ?? null } : null,
  };
}

/**
 * Extract inner HTML of every element whose class token list contains `marker`.
 * Nested same-name tags are balanced; returns the candidate with the most text
 * (the module/article body rather than a wrapper or duplicate mobile copy).
 */
function extractElementsByClassMarker(html, marker, tagNames = ['div', 'article', 'section', 'main']) {
  const results = [];
  const openRe = /<([a-z0-9]+)\b[^>]*>/gi;
  let m;
  while ((m = openRe.exec(html)) !== null) {
    const tagName = m[1].toLowerCase();
    if (!tagNames.includes(tagName)) continue;
    const cls = m[0].match(/class=["']([^"']*)["']/i)?.[1] || '';
    if (!cls.split(/\s+/).includes(marker)) continue;
    const closeRe = new RegExp(`<\\/?${tagName}\\b[^>]*>`, 'gi');
    closeRe.lastIndex = m.index;
    let depth = 0;
    let t;
    while ((t = closeRe.exec(html)) !== null) {
      if (t[0].startsWith('</')) depth--;
      else if (!t[0].endsWith('/>')) depth++;
      if (depth === 0) {
        results.push(html.slice(m.index + m[0].length, t.index));
        break;
      }
    }
  }
  return results;
}

function htmlFragmentToText(fragment) {
  let s = stripNoiseElements(fragment);
  // Remove common non-content structural elements.
  s = s
    .replace(/<(nav|header|footer|aside|form|button|select|textarea|label)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+aria-hidden=["']true["'][^>]*>[\s\S]*?<\/[a-z0-9]+>/gi, ' ');
  // Block-level boundaries → newlines.
  s = s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|main|li|ul|ol|h[1-6]|tr|table|blockquote|figure|figcaption|dd|dt)>/gi, '\n')
    .replace(/<(h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  s = decodeHtmlEntities(s);
  const lines = s
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line) => line.length > 0);
  return lines.join('\n');
}

/** Extract the main readable text of a DMDWarrior page from its HTML. */
export function extractMainText(html) {
  let fragment = null;
  if (/td-post-content/.test(html)) {
    const candidates = extractElementsByClassMarker(html, 'td-post-content', ['div'])
      .map((frag) => htmlFragmentToText(frag))
      .filter((text) => text.length > 0);
    if (candidates.length > 0) fragment = candidates.sort((a, b) => b.length - a.length)[0];
  }
  if (!fragment) {
    const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
    if (main) fragment = htmlFragmentToText(main[1]);
  }
  if (!fragment) {
    const body = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    fragment = htmlFragmentToText(body ? body[1] : html);
  }
  return fragment;
}

/** Extract hreflang alternates from the page head. */
export function extractAlternates(html) {
  const out = [];
  const re = /<link\b[^>]*rel=["']alternate["'][^>]*>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const tag = m[0];
    const hreflang = tag.match(/hreflang=["']([^"']+)["']/i)?.[1];
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
    if (hreflang && href) out.push({ hreflang, href: decodeHtmlEntities(href) });
  }
  return out;
}

export function extractCanonical(html) {
  const tag = html.match(/<link\b[^>]*rel=["']canonical["'][^>]*>/i)?.[0];
  return tag?.match(/href=["']([^"']+)["']/i)?.[1] ?? null;
}

/** Derive a short, source-based description when the page has no meta description. */
export function summarizeText(text, maxChars = 240) {
  const firstParagraph = text.split(/\n/).find((l) => l.length >= 60) ?? text.split(/\n/)[0] ?? '';
  if (firstParagraph.length <= maxChars) return firstParagraph;
  const cut = firstParagraph.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut).trim() + '…';
}
