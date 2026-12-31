/**
 * DMDWarrior AI HTTP API + UI (Phase 3–6).
 *   POST /api/search      -> validated hybrid/lexical search over the active snapshot
 *   GET  /health          -> safe public readiness summary
 *   GET  /, /tr, /zh, ... -> SSR localized landing pages (indexable, 10 locales)
 *   GET  /ui/*            -> UI assets + locale files (served by Express; CORS for allowed origins)
 *   GET  /embed/*         -> lightweight WordPress embed loader/widget + staging preview
 *   GET  /robots.txt      -> crawl policy (Allow: / + Sitemap; public noindex routes remain
 *                            crawlable so crawlers can read their X-Robots-Tag: noindex header)
 *   GET  /sitemap.xml     -> exactly the 10 canonical landing URLs
 *
 * Phase 6 security: exact-origin CORS allowlist (no wildcard), strict CSP/security
 * headers, kill switch, bounded search concurrency/queue backpressure, trusted-proxy
 * opt-in and no-store privacy behavior. Request bodies/queries are never logged.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { SUPPORTED_LOCALES, ALLOWED_SOURCE_TYPES, normalizeQueryInput } from '../search/text.js';
import { EXCERPT_MAX_CODE_POINTS } from '../search/excerpts.js';
import {
  LOCALE_ROUTES,
  ROUTE_LOCALES,
  ROBOTS_TXT,
  buildJsonLd,
  canonicalPath,
  cspWithScriptHash,
  getLocaleMessages,
  normalizeLegacyLocale,
  renderLandingHtml,
  renderNotFoundHtml,
  renderSitemapXml,
} from './seo.js';
import { buildAnalyticsConsentPayload } from './analytics.js';

export const SERVICE_NAME = 'dmdwarrior-ai';
const ALLOWED_BODY_KEYS = new Set(['query', 'locale', 'limit', 'sourceType']);
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_WEB_DIR = path.join(ROOT_DIR, 'web');
const ROBOTS_HEADER = 'noindex, nofollow, noarchive';
export const CSP_HEADER = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=()';

/**
 * Parse an exact-origin allowlist from a comma-separated env string or array.
 * Only https origins are accepted; wildcards, paths, credentials and trailing
 * slashes are rejected. Invalid entries are ignored (fail closed = no CORS).
 */
export function parseAllowedOrigins(input) {
  const rawList = Array.isArray(input) ? input : String(input ?? '').split(',');
  const origins = [];
  for (const raw of rawList) {
    const value = String(raw ?? '').trim();
    if (!value) continue;
    if (value === '*' || value.includes('*')) continue;
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:') continue;
      if (url.username || url.password || url.search || url.hash) continue;
      if (url.pathname !== '/' && url.pathname !== '') continue;
      if (url.port) continue;
      if (!origins.includes(url.origin)) origins.push(url.origin);
    } catch {
      // ignore malformed entry; do not enable wildcard fallback
    }
  }
  return origins;
}

/**
 * Validate a POST /api/search JSON body.
 * @returns {{ok:true, value:{query:string, locale:string, limit:number}} | {ok:false, error:string}}
 */
export function validateSearchBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'invalid_body' };
  for (const key of Object.keys(body)) {
    if (!ALLOWED_BODY_KEYS.has(key)) return { ok: false, error: 'invalid_body' };
  }
  const normalized = normalizeQueryInput(body.query);
  if (!normalized.ok) {
    if (normalized.error === 'invalid_type') return { ok: false, error: 'invalid_query' };
    return { ok: false, error: normalized.error };
  }
  let locale = 'en';
  if (body.locale !== undefined) {
    if (typeof body.locale !== 'string' || !SUPPORTED_LOCALES.includes(body.locale)) {
      return { ok: false, error: 'unsupported_locale' };
    }
    locale = body.locale;
  }
  let limit = 5;
  if (body.limit !== undefined) {
    if (typeof body.limit !== 'number' || !Number.isInteger(body.limit) || body.limit < 1 || body.limit > 5) {
      return { ok: false, error: 'invalid_limit' };
    }
    limit = body.limit;
  }
  let sourceType = 'all';
  if (body.sourceType !== undefined) {
    if (typeof body.sourceType !== 'string' || (body.sourceType !== 'all' && !ALLOWED_SOURCE_TYPES.includes(body.sourceType))) {
      return { ok: false, error: 'invalid_source_type' };
    }
    sourceType = body.sourceType;
  }
  return { ok: true, value: { query: normalized.query, locale, limit, sourceType } };
}

/**
 * Small in-memory fixed-window rate limiter keyed by client IP.
 * IPs are kept only in memory (never logged/persisted); expired entries are evicted.
 */
export function createMemoryRateLimiter({ windowMs = 60_000, max = 60, maxKeys = 10_000, now = () => Date.now() } = {}) {
  const hits = new Map();
  return function rateLimit(req, res, next) {
    if (!max || max <= 0) return next();
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const t = now();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= t) {
      entry = { count: 0, resetAt: t + windowMs };
      hits.set(key, entry);
    }
    entry.count++;
    if (hits.size > maxKeys) {
      for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);
      while (hits.size > maxKeys) hits.delete(hits.keys().next().value);
    }
    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - t) / 1000))));
      return res.status(429).json({ status: 'error', error: 'rate_limited' });
    }
    return next();
  };
}

/**
 * Bounded async concurrency gate with a waiting queue.
 * Requests beyond maxConcurrent wait up to queueTimeoutMs; if the queue is full
 * the caller rejects with code "busy"; if queued too long, "queue_timeout".
 */
export function createConcurrencyGate({ maxConcurrent = 4, maxQueue = 16, queueTimeoutMs = 10_000 } = {}) {
  const limit = Number.isInteger(maxConcurrent) && maxConcurrent > 0 ? maxConcurrent : 0;
  const maxWaiting = Number.isInteger(maxQueue) && maxQueue >= 0 ? maxQueue : 0;
  const timeoutMs = Number.isFinite(queueTimeoutMs) && queueTimeoutMs > 0 ? queueTimeoutMs : 10_000;
  let active = 0;
  const queue = [];

  function release() {
    active = Math.max(0, active - 1);
    while (queue.length > 0 && active < limit) {
      const job = queue.shift();
      clearTimeout(job.timer);
      active++;
      job.resolve(release);
    }
  }

  function acquire() {
    if (limit === 0) return Promise.resolve(() => {});
    if (active < limit) {
      active++;
      return Promise.resolve(release);
    }
    if (queue.length >= maxWaiting) {
      const err = new Error('server_busy');
      err.code = 'busy';
      return Promise.reject(err);
    }
    return new Promise((resolve, reject) => {
      const job = { resolve, reject, timer: null };
      job.timer = setTimeout(() => {
        const idx = queue.indexOf(job);
        if (idx >= 0) queue.splice(idx, 1);
        const err = new Error('service_timeout');
        err.code = 'queue_timeout';
        reject(err);
      }, timeoutMs);
      if (typeof job.timer.unref === 'function') job.timer.unref();
      queue.push(job);
    });
  }

  return {
    acquire,
    stats: () => ({ active, waiting: queue.length, maxConcurrent: limit, maxQueue: maxWaiting }),
  };
}

function sanitizeResult(r) {
  const out = {
    id: r.id,
    type: r.type,
    locale: r.locale,
    title: r.title,
    description: r.description,
    url: r.url,
    isLanguageFallback: r.isLanguageFallback === true,
  };
  if (r.updatedAt) out.updatedAt = r.updatedAt;
  if (Array.isArray(r.nctIds) && r.nctIds.length > 0) out.nctIds = r.nctIds;
  // Phase 4 app metadata: only published, allowlisted fields.
  if (r.trial && typeof r.trial === 'object') {
    const trial = {};
    for (const key of ['studyTitle', 'sponsor', 'status', 'statusUrl']) {
      if (typeof r.trial[key] === 'string' && r.trial[key]) trial[key] = r.trial[key];
    }
    if (Object.keys(trial).length > 0) out.trial = trial;
  }
  if (typeof r.termName === 'string' && r.termName) out.termName = r.termName;
  if (typeof r.excerpt === 'string' && r.excerpt.trim()) {
    out.excerpt = Array.from(r.excerpt.trim()).slice(0, EXCERPT_MAX_CODE_POINTS).join('');
  }
  if (Array.isArray(r.relatedLinks)) {
    const links = [];
    for (const link of r.relatedLinks) {
      if (!link || typeof link.url !== 'string' || typeof link.title !== 'string') continue;
      if (!link.url.startsWith('https://dmdwarrior.com/')) continue;
      if (!['article', 'clinical_trial', 'dictionary', 'tool'].includes(link.type)) continue;
      links.push({ title: link.title, url: link.url, type: link.type });
    }
    if (links.length > 0) out.relatedLinks = links;
  }
  return out;
}

/**
 * @param {object} params
 * @param {{search:(query:string, opts:object)=>Promise<object>}} params.engine
 * @param {() => object} [params.healthInfo] safe readiness fields provider
 * @param {object} [params.config]
 * @param {function} [params.limiter] optional custom rate limiter middleware
 */
export function createApp({ engine, healthInfo = null, config = {}, limiter = null } = {}) {
  if (!engine || typeof engine.search !== 'function') throw new Error('createApp requires a search engine');
  const cfg = {
    mode: config.mode ?? 'hybrid',
    maxBodyBytes: config.maxBodyBytes ?? 8192,
    rateLimit: config.rateLimit ?? {},
    allowedOrigins: parseAllowedOrigins(config.allowedOrigins),
    killSwitch: config.killSwitch === true,
    maxConcurrentSearches: Number.isInteger(config.maxConcurrentSearches) ? config.maxConcurrentSearches : 4,
    maxQueueSize: Number.isInteger(config.maxQueueSize) ? config.maxQueueSize : 16,
    queueTimeoutMs: Number.isFinite(config.queueTimeoutMs) ? config.queueTimeoutMs : 10_000,
    trustProxy: config.trustProxy ?? false,
    analytics: config.analytics && typeof config.analytics === 'object' ? config.analytics : null,
  };
  const rateLimit = limiter ?? createMemoryRateLimiter(cfg.rateLimit);
  const gate = createConcurrencyGate({
    maxConcurrent: cfg.maxConcurrentSearches,
    maxQueue: cfg.maxQueueSize,
    queueTimeoutMs: cfg.queueTimeoutMs,
  });
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', cfg.trustProxy);

  function runtimeStatus() {
    let h = { ready: true };
    try {
      if (healthInfo) h = healthInfo() || { ready: false };
    } catch {
      h = { ready: false, failed: true, phase: 'failed' };
    }
    return h;
  }
  function isStartupFailure(h) {
    return h?.failed === true || h?.phase === 'failed' || h?.status === 'unavailable';
  }

  // ---- Security headers + CORS allowlist + kill switch ----
  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', CSP_HEADER);
    res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
    res.setHeader('X-Robots-Tag', ROBOTS_HEADER);
    if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    next();
  });

  app.use((req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : null;
    const host = req.get ? req.get('host') : req.headers.host;
    const selfOrigin = host ? `${req.protocol}://${host}` : null;
    const originAllowed = Boolean(origin) && (cfg.allowedOrigins.includes(origin) || (selfOrigin !== null && origin === selfOrigin));
    if (origin) {
      res.vary('Origin');
      if (originAllowed) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Expose-Headers', 'Retry-After');
      }
    }
    if (cfg.killSwitch && req.path === '/api/search' && req.method !== 'OPTIONS') {
      res.setHeader('Retry-After', '60');
      return res.status(503).json({ status: 'error', error: 'service_disabled' });
    }
    if (req.method === 'OPTIONS' && req.path === '/api/search') {
      if (!origin) {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ status: 'error', error: 'method_not_allowed' });
      }
      if (!originAllowed) {
        return res.status(403).json({ status: 'error', error: 'origin_not_allowed' });
      }
      const requestedMethod = req.headers['access-control-request-method'];
      if (requestedMethod && String(requestedMethod).toUpperCase() !== 'POST') {
        return res.status(403).json({ status: 'error', error: 'cors_method_not_allowed' });
      }
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
      res.setHeader('Access-Control-Max-Age', '600');
      return res.status(204).end();
    }
    if (req.path === '/api/search' && origin && !originAllowed) {
      return res.status(403).json({ status: 'error', error: 'origin_not_allowed' });
    }
    return next();
  });

  const webDir = config.webDir ? path.resolve(config.webDir) : (config.publicDir ? path.resolve(config.publicDir) : DEFAULT_WEB_DIR);
  function staticHeaders(res, filePath) {
    res.setHeader('X-Robots-Tag', ROBOTS_HEADER);
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.css' || ext === '.js' || ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.svg' || ext === '.webp') {
      res.setHeader('Cache-Control', 'public, max-age=3600');
    } else if (ext === '.json') res.setHeader('Cache-Control', 'public, max-age=600');
    else res.setHeader('Cache-Control', 'no-store');
  }

  // ---- Phase 8 multilingual routing: canonical locale URLs + legacy redirects ----
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const pathname = req.path;
    const hasQuery = Object.keys(req.query || {}).length > 0;
    const localeFromQuery = hasQuery && Object.prototype.hasOwnProperty.call(req.query, 'locale')
      ? normalizeLegacyLocale(req.query.locale)
      : null;

    // Trailing slash variations for valid locale routes -> 301 canonical.
    if (pathname.length > 1 && pathname.endsWith('/')) {
      const trimmed = pathname.replace(/\/+$/, '');
      if (trimmed === '/en') return res.redirect(301, '/');
      if (ROUTE_LOCALES[trimmed]) return res.redirect(301, canonicalPath(ROUTE_LOCALES[trimmed]));
      return next();
    }
    if (pathname === '/en') return res.redirect(301, '/');
    if (ROUTE_LOCALES[pathname]) {
      const pathLocale = ROUTE_LOCALES[pathname];
      if (hasQuery) {
        // URL path language wins for explicit locale routes; strip query params.
        if (pathname === '/' && localeFromQuery) return res.redirect(301, canonicalPath(localeFromQuery));
        return res.redirect(301, canonicalPath(pathLocale));
      }
      return next();
    }
    if (pathname === '/' && hasQuery) {
      // Legacy ?locale=tr on the root -> 301 to the localized canonical URL.
      return res.redirect(301, canonicalPath(localeFromQuery || 'en'));
    }
    return next();
  });

  // ---- Phase 8 indexable localized landing pages (SSR, exactly 10 locales) ----
  for (const [locale, route] of Object.entries(LOCALE_ROUTES)) {
    app.get(route, async (req, res, next) => {
      try {
        const messages = await getLocaleMessages(locale);
        const html = renderLandingHtml(locale, messages);
        const ldJson = buildJsonLd(locale, messages);
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.setHeader('X-Robots-Tag', 'index, follow');
        res.setHeader('Content-Security-Policy', cspWithScriptHash(ldJson, {
          analyticsEnabled: cfg.analytics?.enabled === true,
        }));
        res.type('html').send(html);
      } catch (err) {
        next(err);
      }
    });
  }

  app.get('/robots.txt', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Robots-Tag', ROBOTS_HEADER);
    res.type('text/plain').send(ROBOTS_TXT);
  });
  app.get('/sitemap.xml', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Robots-Tag', ROBOTS_HEADER);
    res.type('application/xml').send(renderSitemapXml());
  });
  app.get('/preview/wordpress', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', ROBOTS_HEADER);
    res.sendFile(path.join(webDir, 'embed', 'preview-wordpress.html'), (err) => { if (err) next(err); });
  });
  app.use('/ui', express.static(path.join(webDir, 'ui'), {
    index: false, dotfiles: 'ignore', redirect: false, setHeaders: staticHeaders,
  }));
  app.use('/embed', express.static(path.join(webDir, 'embed'), {
    index: false, dotfiles: 'ignore', redirect: false, setHeaders: staticHeaders,
  }));

  const jsonBody = express.json({ limit: cfg.maxBodyBytes, strict: true, type: 'application/json' });

  app.post('/api/search', (req, res, next) => {
    const status = runtimeStatus();
    if (!status.ready) {
      const failed = isStartupFailure(status);
      res.setHeader('Retry-After', failed ? '30' : '5');
      return res.status(503).json({ status: 'error', error: failed ? 'service_unavailable' : 'service_initializing' });
    }
    return next();
  }, rateLimit, (req, res, next) => {
    if (!req.is('application/json')) {
      return res.status(400).json({ status: 'error', error: 'invalid_content_type' });
    }
    return jsonBody(req, res, (err) => {
      if (err) return next(err);
      return handleSearch(req, res);
    });
  });

  async function handleSearch(req, res) {
    let release = null;
    try {
      const parsed = validateSearchBody(req.body);
      if (!parsed.ok) return res.status(400).json({ status: 'error', error: parsed.error });
      try {
        release = await gate.acquire();
      } catch (gateErr) {
        res.setHeader('Retry-After', '1');
        const error = gateErr?.code === 'queue_timeout' ? 'service_timeout' : 'server_busy';
        return res.status(503).json({ status: 'error', error });
      }
      const response = await engine.search(parsed.value.query, {
        locale: parsed.value.locale,
        limit: parsed.value.limit,
        mode: cfg.mode,
        sourceType: parsed.value.sourceType,
      });
      if (response.status === 'invalid_request') {
        return res.status(400).json({ status: 'error', error: response.error || 'invalid_request' });
      }
      const payload = {
        status: response.status,
        locale: response.locale,
        mode: response.mode,
        results: Array.isArray(response.results) ? response.results.map(sanitizeResult) : [],
      };
      if (response.modelFallback) payload.modelFallback = true;
      if (Array.isArray(response.notices) && response.notices.length > 0) payload.notices = response.notices;
      return res.status(200).json(payload);
    } catch (err) {
      // Never log the query/body. Only a generic error class is emitted to stderr.
      console.error(`[api] search failed (${err?.name || 'Error'})`);
      res.setHeader('Retry-After', '5');
      if (err?.code === 'service_not_ready' || err?.code === 'service_initializing') {
        return res.status(503).json({ status: 'error', error: 'service_initializing' });
      }
      return res.status(503).json({ status: 'error', error: 'service_unavailable' });
    } finally {
      if (release) release();
    }
  }

  app.all('/api/search', (req, res) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ status: 'error', error: 'method_not_allowed' });
  });

  app.get('/api/analytics-consent', (req, res) => {
    const getHeader = (name) => (typeof req.get === 'function' ? req.get(name) : req.headers?.[String(name).toLowerCase()]);
    const payload = buildAnalyticsConsentPayload(cfg.analytics, getHeader);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Cookie, Sec-GPC');
    res.json(payload);
  });
  app.all('/api/analytics-consent', (req, res) => {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ status: 'error', error: 'method_not_allowed' });
  });

  app.get('/health', (req, res) => {
    const h = runtimeStatus();
    if (cfg.killSwitch) {
      return res.status(200).json({
        status: 'disabled',
        service: SERVICE_NAME,
        index_version: h.index_version ?? null,
        documents: h.documents ?? null,
        chunks: h.chunks ?? null,
        mode: 'disabled',
        modelReady: false,
      });
    }
    if (!h.ready) {
      const failed = isStartupFailure(h);
      res.setHeader('Retry-After', failed ? '30' : '5');
      if (failed) {
        return res.status(503).json({
          status: 'unavailable',
          service: SERVICE_NAME,
          ready: false,
          phase: 'failed',
          modelReady: Boolean(h.modelReady),
        });
      }
      return res.status(503).json({
        status: 'initializing',
        service: SERVICE_NAME,
        ready: false,
        phase: h.phase || 'starting',
        modelReady: Boolean(h.modelReady),
      });
    }
    return res.status(200).json({
      status: 'ok',
      service: SERVICE_NAME,
      index_version: h.index_version ?? null,
      documents: h.documents ?? null,
      chunks: h.chunks ?? null,
      mode: h.modelReady ? 'hybrid' : 'lexical',
      modelReady: Boolean(h.modelReady),
    });
  });

  app.all('/health', (req, res) => {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ status: 'error', error: 'method_not_allowed' });
  });

  app.use((req, res) => {
    // Invalid language/page paths get a real HTML 404 (noindex); API and static
    // asset misses keep the stable JSON 404 contract.
    const pathname = req.path || '/';
    const html404 = (req.method === 'GET' || req.method === 'HEAD')
      && !pathname.startsWith('/api/')
      && !pathname.startsWith('/ui/')
      && !pathname.startsWith('/embed/')
      && pathname !== '/api' && pathname !== '/ui' && pathname !== '/embed' && pathname !== '/health';
    if (html404) {
      return res.status(404).type('html').send(renderNotFoundHtml());
    }
    return res.status(404).json({ status: 'error', error: 'not_found' });
  });

  // Central error handler: body-parser / unexpected errors -> stable safe codes.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.status === 404 || err?.code === 'ENOENT') {
      const pathname = req.path || '/';
      const html404 = (req.method === 'GET' || req.method === 'HEAD')
        && !pathname.startsWith('/api/')
        && !pathname.startsWith('/ui/')
        && !pathname.startsWith('/embed/')
        && pathname !== '/api' && pathname !== '/ui' && pathname !== '/embed' && pathname !== '/health';
      if (html404) return res.status(404).type('html').send(renderNotFoundHtml());
      return res.status(404).json({ status: 'error', error: 'not_found' });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ status: 'error', error: 'payload_too_large' });
    }
    if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400)) {
      return res.status(400).json({ status: 'error', error: 'invalid_json' });
    }
    if (err?.status === 400) return res.status(400).json({ status: 'error', error: 'invalid_request' });
    console.error(`[api] unhandled error (${err?.name || 'Error'})`);
    return res.status(500).json({ status: 'error', error: 'internal_error' });
  });

  return app;
}
