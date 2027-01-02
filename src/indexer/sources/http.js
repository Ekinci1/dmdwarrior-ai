/**
 * Low-volume, allowlisted HTTP fetcher for public DMDWarrior sources.
 * - HTTPS + host allowlist on every hop (manual redirects, max 3).
 * - Timeout, response size limit, descriptive user agent.
 * - Optional on-disk response cache (raw public content only, never user queries).
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseAllowedUrl } from '../../security/url.js';

export const USER_AGENT = 'DMDWarrior-AI-feasibility/0.1 (+https://dmdwarrior.com; low-volume public content check)';
export const DEFAULT_ALLOWED_HOSTS = ['dmdwarrior.com'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Simple sequential rate limiter shared by a fetch batch. */
export function createRateLimiter({ minIntervalMs = 500 } = {}) {
  let last = 0;
  let chain = Promise.resolve();
  return (fn) => {
    const run = chain.then(async () => {
      const wait = last + minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      return fn();
    });
    chain = run.catch(() => {});
    return run;
  };
}

function cachePaths(cacheDir, url) {
  const key = createHash('sha256').update(url).digest('hex');
  return {
    meta: path.join(cacheDir, `${key}.meta.json`),
    body: path.join(cacheDir, `${key}.body`),
  };
}

async function readCache(cacheDir, url) {
  if (!cacheDir) return null;
  const p = cachePaths(cacheDir, url);
  try {
    const meta = JSON.parse(await readFile(p.meta, 'utf8'));
    const text = await readFile(p.body, 'utf8');
    return { ...meta, text, fromCache: true };
  } catch {
    return null;
  }
}

async function writeCache(cacheDir, url, result) {
  if (!cacheDir) return;
  const p = cachePaths(cacheDir, url);
  await mkdir(cacheDir, { recursive: true });
  const { text, ...meta } = result;
  await writeFile(p.body, text);
  await writeFile(p.meta, JSON.stringify({ url, ...meta }, null, 2));
}

async function readBodyLimited(response, maxBytes) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(`Response exceeds size limit (${maxBytes} bytes): ${response.url || ''}`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

/**
 * Fetch a public text resource with safety limits.
 * @returns {Promise<{url:string, status:number, contentType:string, text:string, bytes:number, fromCache:boolean}>}
 */
export async function fetchText(inputUrl, {
  allowedHosts = DEFAULT_ALLOWED_HOSTS,
  timeoutMs = 20_000,
  maxBytes = 3_000_000,
  maxRedirects = 3,
  cacheDir = null,
  useCache = true,
  saveCache = true,
  accept = 'text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.1',
  limiter = null,
} = {}) {
  let url = parseAllowedUrl(inputUrl, allowedHosts).href;
  if (useCache && cacheDir) {
    const cached = await readCache(cacheDir, url);
    if (cached) return cached;
  }

  const doFetch = async () => {
    let current = url;
    const redirects = [];
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'user-agent': USER_AGENT, accept },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) throw new Error(`Redirect without Location from ${current}`);
        const next = new URL(location, current).href;
        parseAllowedUrl(next, allowedHosts); // validates https + allowlist
        redirects.push({ status: res.status, from: current, to: next });
        current = next;
        continue;
      }
      const contentType = res.headers.get('content-type') || '';
      const headers = {};
      for (const key of ['x-wp-total', 'x-wp-totalpages', 'last-modified', 'content-type', 'retry-after']) {
        const v = res.headers.get(key);
        if (v) headers[key] = v;
      }
      const text = await readBodyLimited(res, maxBytes);
      const result = {
        url: current,
        status: res.status,
        contentType,
        headers,
        text,
        bytes: Buffer.byteLength(text, 'utf8'),
        fromCache: false,
        redirects,
      };
      if (saveCache && cacheDir && res.status === 200) await writeCache(cacheDir, url, result);
      return result;
    }
    throw new Error(`Too many redirects for ${url}`);
  };

  return limiter ? limiter(doFetch) : doFetch();
}
