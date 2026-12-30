#!/usr/bin/env node
/** Dev helper: fetch one public DMDWarrior page and print structural metadata. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchText } from '../../src/indexer/sources/http.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = process.argv[2];
if (!url) {
  console.error('usage: node scripts/fetch/probe-page.mjs <url>');
  process.exit(1);
}

const r = await fetchText(url, { cacheDir: path.join(ROOT, 'local-data', 'raw', 'pages') });
const html = r.text;
console.log('url:', r.url, 'status:', r.status, 'bytes:', r.bytes, 'fromCache:', r.fromCache);
const alts = [...html.matchAll(/<link\b[^>]*rel=["']alternate["'][^>]*>/gi)]
  .map((m) => {
    const tag = m[0];
    const hl = tag.match(/hreflang=["']([^"']+)["']/i)?.[1];
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
    return hl ? { hreflang: hl, href } : null;
  })
  .filter(Boolean);
console.log('hreflang alternates:', JSON.stringify(alts, null, 2));
console.log('canonical:', html.match(/<link\b[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']/i)?.[1] ?? null);
console.log('html lang:', html.match(/<html\b[^>]*lang=["']([^"']+)["']/i)?.[1] ?? null);
console.log('og:title:', html.match(/<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']*)["']/i)?.[1] ?? null);
console.log('meta description:', html.match(/<meta\b[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1]?.slice(0, 200) ?? null);
console.log('published_time:', html.match(/property=["']article:published_time["'][^>]*content=["']([^"']+)["']/i)?.[1] ?? null);
console.log('modified_time:', html.match(/property=["']article:modified_time["'][^>]*content=["']([^"']+)["']/i)?.[1] ?? null);
console.log('og:url:', html.match(/property=["']og:url["'][^>]*content=["']([^"']+)["']/i)?.[1] ?? null);
const nct = [...new Set([...html.matchAll(/NCT\d{8}/g)].map((m) => m[0]))];
console.log('NCT ids on page:', nct.slice(0, 5));
console.log('title tag:', html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim().slice(0, 160) ?? null);
