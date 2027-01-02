/**
 * Public sitemap reader for the DMDWarrior source inventory.
 * Read-only, allowlisted, low-rate. Sitemap URLs are treated strictly as data.
 * Transient network/timeout/HTTP 429/5xx/invalid-response failures are retried
 * with bounded exponential backoff inside the caller's absolute deadline.
 */
import { fetchText, createRateLimiter, DEFAULT_ALLOWED_HOSTS } from './http.js';

const ORIGIN = 'https://dmdwarrior.com';
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

function sitemapError(message, meta = {}) {
  const err = new Error(message);
  Object.assign(err, meta);
  return err;
}

function classifyFetchError(err) {
  if (!err) return 'network_error';
  const msg = String(err.message || err);
  const cause = err.cause;
  const code = String(cause?.code || err.code || '');
  if (err.name === 'TimeoutError' || /timeout|timed out|aborted due to timeout/i.test(msg)) return 'timeout';
  if (/size limit/i.test(msg)) return 'response_too_large';
  if (/too many redirects|redirect without location/i.test(msg)) return 'redirect_error';
  if (/certificate|self[- ]signed|\btls\b|\bssl\b/i.test(msg) || /CERT|SSL|TLS/i.test(code)) return 'tls_error';
  if (/ENOTFOUND|EAI_AGAIN/i.test(code) || /getaddrinfo|ENOTFOUND/i.test(msg)) return 'dns_error';
  if (/ECONNRESET|ECONNREFUSED|ETIMEDOUT|UND_ERR|EPIPE|EAI_AGAIN/i.test(code) || /fetch failed|socket|network/i.test(msg)) return 'network_error';
  return 'network_error';
}

function isRetryableFetchError(err) {
  if (!err) return false;
  const kind = classifyFetchError(err);
  return !['response_too_large', 'redirect_error'].includes(kind);
}

function isRetryableStatus(status) {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
}

function classifyHttpStatus(status) {
  if (status === 429) return 'http_429';
  if (status >= 500) return 'http_5xx';
  if (status === 408 || status === 425) return 'http_retryable';
  return `http_${status}`;
}

function parseRetryAfterMs(value) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const dateMs = Date.parse(value);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
  return null;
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
  retries = 2,
  baseDelayMs = 1_000,
  maxDelayMs = 10_000,
  deadlineAt = null,
  sleep = defaultSleep,
  onProgress = null,
} = {}) {
  const limiter = createRateLimiter({ minIntervalMs });
  const retryLimit = Number.isFinite(retries) && retries >= 0 ? Math.trunc(retries) : 2;
  const remainingMs = () => (deadlineAt === null || deadlineAt === undefined ? Infinity : deadlineAt - Date.now());

  const get = (url) => {
    const remaining = remainingMs();
    if (remaining <= 0) {
      throw sitemapError('Sitemap fetch deadline exceeded', { kind: 'deadline_exceeded', attempts: 0, url });
    }
    const effectiveTimeout = Math.max(250, Math.min(timeoutMs, Number.isFinite(remaining) ? remaining : timeoutMs));
    return fetchText(url, {
      allowedHosts: DEFAULT_ALLOWED_HOSTS,
      cacheDir,
      useCache,
      saveCache: Boolean(saveCache && cacheDir),
      limiter,
      timeoutMs: effectiveTimeout,
      maxBytes: 6_000_000,
    });
  };

  async function fetchWithRetry(url, validate) {
    let lastErr = null;
    let attempts = 0;
    for (let attempt = 1; attempt <= retryLimit + 1; attempt++) {
      if (remainingMs() <= 0) {
        const err = sitemapError('Sitemap fetch deadline exceeded', { kind: 'deadline_exceeded', attempts, url });
        if (lastErr) {
          lastErr.kind = 'deadline_exceeded';
          lastErr.attempts = attempts;
          throw lastErr;
        }
        throw err;
      }
      attempts = attempt;
      let retryAfterMs = null;
      try {
        const res = await get(url);
        if (res.status !== 200) {
          const kind = classifyHttpStatus(res.status);
          const retryable = isRetryableStatus(res.status);
          const err = sitemapError(`Sitemap ${url} returned HTTP ${res.status}`, {
            kind,
            httpStatus: res.status,
            url,
            attempts: attempt,
            retryable,
          });
          if (!retryable || attempt > retryLimit) throw err;
          lastErr = err;
          retryAfterMs = parseRetryAfterMs(res.headers?.['retry-after']);
        } else {
          const outcome = validate(res);
          if (outcome && outcome.ok) return { ...outcome, res, attempts: attempt };
          const err = sitemapError(outcome?.message || `Invalid sitemap response from ${url}`, {
            kind: outcome?.kind || 'invalid_xml',
            httpStatus: res.status,
            url,
            attempts: attempt,
            retryable: true,
          });
          if (attempt > retryLimit) throw err;
          lastErr = err;
        }
      } catch (err) {
        if (attempt > retryLimit) {
          if (!err.kind) err.kind = classifyFetchError(err);
          err.attempts = attempt;
          throw err;
        }
        if (err.retryable === false) {
          err.attempts = attempt;
          throw err;
        }
        if (!err.kind) err.kind = classifyFetchError(err);
        if (err.retryable === undefined && !isRetryableFetchError(err)) {
          err.attempts = attempt;
          throw err;
        }
        lastErr = err;
      }
      const expDelay = Math.min(maxDelayMs, Math.max(0, baseDelayMs) * 2 ** (attempt - 1));
      const delay = Math.max(expDelay, retryAfterMs ?? 0);
      const remaining = remainingMs();
      if (remaining <= 0 || delay >= remaining) {
        if (lastErr) {
          lastErr.kind = 'deadline_exceeded';
          lastErr.attempts = attempts;
          throw lastErr;
        }
        throw sitemapError('Sitemap fetch deadline exceeded', { kind: 'deadline_exceeded', attempts, url });
      }
      if (delay > 0) await sleep(delay);
    }
    if (!lastErr) lastErr = sitemapError(`Sitemap fetch failed for ${url}`, { kind: 'network_error', url, attempts });
    lastErr.attempts = attempts;
    throw lastErr;
  }

  const entries = [];
  const sitemaps = [];

  const indexResult = await fetchWithRetry(`${ORIGIN}/sitemap_index.xml`, (res) => {
    const text = String(res.text ?? '');
    if (!/<(?:urlset|sitemapindex)\b/i.test(text)) {
      return { ok: false, kind: 'invalid_xml', message: 'Sitemap index is missing XML root element' };
    }
    const locs = locsOf(text);
    if (locs.length === 0) return { ok: false, kind: 'empty_sitemap', message: 'Sitemap index has no <loc> entries' };
    return { ok: true, locs };
  });
  const indexSitemaps = indexResult.locs.filter((u) => !/news-sitemap/.test(u));

  const add = async (name, url) => {
    const result = await fetchWithRetry(url, (res) => {
      const text = String(res.text ?? '');
      const hasUrlset = /<urlset\b/i.test(text);
      const hasSitemapIndex = /<sitemapindex\b/i.test(text);
      if (!hasUrlset && !hasSitemapIndex) {
        return { ok: false, kind: 'invalid_xml', message: `Sitemap ${url} is missing <urlset>/<sitemapindex> root` };
      }
      const list = parseSitemapXml(text, name);
      if (hasUrlset && list.length === 0) return { ok: false, kind: 'empty_sitemap', message: `Sitemap ${url} contains no <url> entries` };
      if (hasSitemapIndex && locsOf(text).length === 0) return { ok: false, kind: 'empty_sitemap', message: `Sitemap index ${url} contains no <loc> entries` };
      return { ok: true, list };
    });
    entries.push(...result.list);
    sitemaps.push({ name, url, count: result.list.length });
    if (onProgress) onProgress({ name, url, count: result.list.length });
    return result.res.text;
  };

  for (const smUrl of indexSitemaps) {
    const name = new URL(smUrl).pathname.replace(/^\//, '');
    await add(name, smUrl);
  }
  await add('clinical-trials/sitemap.xml', `${ORIGIN}/clinical-trials/sitemap.xml`);
  const dictIndex = await add('duchenne-dictionary/sitemap.xml', `${ORIGIN}/duchenne-dictionary/sitemap.xml`);
  const dictLocs = locsOf(dictIndex);
  if (dictLocs.length === 0) {
    const err = sitemapError('Dictionary sitemap index has no language sitemaps', { kind: 'empty_sitemap', attempts: 1 });
    throw err;
  }
  for (const langUrl of dictLocs) {
    const name = new URL(langUrl).pathname.replace(/^\//, '');
    await add(name, langUrl);
  }
  await add('duchenne-exon-deletion-tool/sitemap.xml', `${ORIGIN}/duchenne-exon-deletion-tool/sitemap.xml`);

  return { entries, sitemaps };
}
