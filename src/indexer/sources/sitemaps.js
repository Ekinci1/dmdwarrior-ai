/**
 * Public sitemap reader for the DMDWarrior source inventory.
 * Read-only, allowlisted, low-rate. Sitemap URLs are treated strictly as data.
 */
import { fetchText, createRateLimiter, DEFAULT_ALLOWED_HOSTS } from './http.js';

const ORIGIN = 'https://dmdwarrior.com';

/** Parse <url><loc>…</loc><lastmod>…</lastmod></url> blocks (no external XML parser needed). */
export function parseSitemapXml(xml, sitemapName) {
  const entries = [];
  for (const block of String(xml).match(/<url>[\s\S]*?<\/url>/g) || []) {
    const loc = block.match(/<loc>(.*?)<\/loc>/)?.[1];
    if (!loc) continue;
    const lastmod = block.match(/<lastmod>(.*?)<\/lastmod>/)?.[1] ?? null;
    entries.push({ sitemap: sitemapName, loc: loc.trim(), lastmod });
  }
  return entries;
}

function locsOf(xml) {
  return [...String(xml).matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1].trim());
}

/**
 * Fetch all sitemap entries currently published by DMDWarrior.
 * @returns {Promise<{entries:Array, sitemaps:Array<{name:string,url:string,count:number,error?:string}>}>}
 */
export async function collectSitemapEntries({
  cacheDir = null,
  useCache = true,
  saveCache = Boolean(cacheDir),
  minIntervalMs = 300,
  timeoutMs = 30_000,
  onProgress = null,
} = {}) {
  const limiter = createRateLimiter({ minIntervalMs });
  const get = (url) => fetchText(url, {
    allowedHosts: DEFAULT_ALLOWED_HOSTS,
    cacheDir,
    useCache,
    saveCache: Boolean(saveCache && cacheDir),
    limiter,
    timeoutMs,
    maxBytes: 6_000_000,
  });
  const entries = [];
  const sitemaps = [];
  const add = async (name, url) => {
    const res = await get(url);
    if (res.status !== 200) throw new Error(`Sitemap ${url} returned HTTP ${res.status}`);
    const list = parseSitemapXml(res.text, name);
    entries.push(...list);
    sitemaps.push({ name, url, count: list.length });
    if (onProgress) onProgress({ name, url, count: list.length });
    return res.text;
  };

  const indexResponse = await get(`${ORIGIN}/sitemap_index.xml`);
  const indexSitemaps = locsOf(indexResponse.text).filter((u) => !/news-sitemap/.test(u));
  for (const smUrl of indexSitemaps) {
    const name = new URL(smUrl).pathname.replace(/^\//, '');
    await add(name, smUrl);
  }
  await add('clinical-trials/sitemap.xml', `${ORIGIN}/clinical-trials/sitemap.xml`);
  const dictIndex = await add('duchenne-dictionary/sitemap.xml', `${ORIGIN}/duchenne-dictionary/sitemap.xml`);
  for (const langUrl of locsOf(dictIndex)) {
    const name = new URL(langUrl).pathname.replace(/^\//, '');
    await add(name, langUrl);
  }
  await add('duchenne-exon-deletion-tool/sitemap.xml', `${ORIGIN}/duchenne-exon-deletion-tool/sitemap.xml`);

  return { entries, sitemaps };
}
