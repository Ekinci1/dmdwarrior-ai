/**
 * Page fetch with retry/backoff and non-destructive outcome classification.
 * Outcomes:
 *   ok         -> HTTP 200 and same URL (after trailing-slash normalization)
 *   removed    -> HTTP 404/410 (verified missing)
 *   redirected -> HTTP 200 but redirected to a different page
 *   blocked    -> HTTP 401/403/other 4xx (never treated as deletion)
 *   transient  -> network error/timeout/HTTP 429/5xx after retries (never treated as deletion)
 */
import { fetchText } from './http.js';

export function normalizeUrlForCompare(input) {
  try {
    const u = new URL(input);
    const p = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.origin}${p}`.toLowerCase();
  } catch {
    return String(input).toLowerCase();
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function fetchPageOutcome(url, {
  cacheDir = null,
  useCache = true,
  saveCache = true,
  limiter = null,
  timeoutMs = 25_000,
  maxBytes = 4_000_000,
  retries = 2,
  baseDelayMs = 1_000,
  fetchImpl = fetchText,
  sleep = defaultSleep,
} = {}) {
  let lastStatus = null;
  let lastError = null;
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    try {
      const res = await fetchImpl(url, { cacheDir, useCache, saveCache, limiter, timeoutMs, maxBytes });
      lastStatus = res.status;
      if (res.status === 200) {
        if (normalizeUrlForCompare(res.url) !== normalizeUrlForCompare(url)) {
          const lastRedirect = Array.isArray(res.redirects) && res.redirects.length > 0 ? res.redirects[res.redirects.length - 1] : null;
          const redirectStatus = lastRedirect?.status ?? res.redirectStatus ?? null;
          const permanent = (redirectStatus === 301 || redirectStatus === 308) || res.permanent === true;
          return { outcome: 'redirected', status: 200, finalUrl: res.url, redirectStatus, permanent };
        }
        return { outcome: 'ok', status: 200, finalUrl: res.url, html: res.text };
      }
      if (res.status === 404 || res.status === 410) {
        return { outcome: 'removed', status: res.status, finalUrl: res.url };
      }
      if (res.status === 429 || res.status >= 500) {
        lastError = `HTTP ${res.status}`;
      } else {
        // 401/403 and other non-404 4xx are treated as access/other blocks: never delete on these.
        return { outcome: 'blocked', status: res.status, finalUrl: res.url, error: `HTTP ${res.status}` };
      }
    } catch (err) {
      lastError = String(err?.message || err);
    }
    if (attempt <= retries) await sleep(baseDelayMs * 2 ** (attempt - 1));
  }
  return { outcome: 'transient', status: lastStatus, error: lastError || 'transient failure' };
}
