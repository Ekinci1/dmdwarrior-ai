/**
 * DMDWarrior AI HTTP API + Phase 5 UI (Phase 3–5).
 *   POST /api/search      -> validated hybrid/lexical search over the active snapshot
 *   GET  /health          -> safe public readiness summary
 *   GET  /                -> standalone search UI (10 locales, noindex)
 *   GET  /ui/*            -> UI assets + locale files
 *   GET  /embed/*         -> lightweight WordPress embed loader/widget + staging preview
 *   GET  /robots.txt      -> disallow all indexing on the AI subdomain
 *
 * Privacy: request bodies/queries are never logged or cached; Cache-Control: no-store
 * on API/HTML responses. Error responses contain only stable machine codes.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { SUPPORTED_LOCALES, normalizeQueryInput } from '../search/text.js';

export const SERVICE_NAME = 'dmdwarrior-ai';
const ALLOWED_BODY_KEYS = new Set(['query', 'locale', 'limit']);
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const ROBOTS_HEADER = 'noindex, nofollow, noarchive';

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
  return { ok: true, value: { query: normalized.query, locale, limit } };
}

/**
 * Small in-memory fixed-window rate limiter keyed by client IP.
 * IPs are kept only in memory (never logged/persisted); expired entries are evicted.
 */
export function createMemoryRateLimiter({ windowMs = 60_000, max = 60, now = () => Date.now() } = {}) {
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
    if (hits.size > 5000) {
      for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);
    }
    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - t) / 1000))));
      return res.status(429).json({ status: 'error', error: 'rate_limited' });
    }
    return next();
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
  };
  const rateLimit = limiter ?? createMemoryRateLimiter(cfg.rateLimit);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy ?? false);

  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Robots-Tag', ROBOTS_HEADER);
    next();
  });

  const publicDir = config.publicDir ? path.resolve(config.publicDir) : DEFAULT_PUBLIC_DIR;
  function staticHeaders(res, filePath) {
    res.setHeader('X-Robots-Tag', ROBOTS_HEADER);
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.css' || ext === '.js') res.setHeader('Cache-Control', 'public, max-age=3600');
    else if (ext === '.json') res.setHeader('Cache-Control', 'public, max-age=600');
    else res.setHeader('Cache-Control', 'no-store');
  }

  // ---- Phase 5 UI / WordPress embed / SEO controls ----
  app.get('/', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', ROBOTS_HEADER);
    res.sendFile(path.join(publicDir, 'ui', 'index.html'), (err) => { if (err) next(err); });
  });
  app.get('/robots.txt', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Robots-Tag', ROBOTS_HEADER);
    res.type('text/plain').send('User-agent: *\nDisallow: /\n');
  });
  app.get('/preview/wordpress', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', ROBOTS_HEADER);
    res.sendFile(path.join(publicDir, 'embed', 'preview-wordpress.html'), (err) => { if (err) next(err); });
  });
  app.use('/ui', express.static(path.join(publicDir, 'ui'), {
    index: false, dotfiles: 'ignore', redirect: false, setHeaders: staticHeaders,
  }));
  app.use('/embed', express.static(path.join(publicDir, 'embed'), {
    index: false, dotfiles: 'ignore', redirect: false, setHeaders: staticHeaders,
  }));

  const jsonBody = express.json({ limit: cfg.maxBodyBytes, strict: true, type: 'application/json' });

  app.post('/api/search', rateLimit, (req, res, next) => {
    if (!req.is('application/json')) {
      return res.status(400).json({ status: 'error', error: 'invalid_content_type' });
    }
    return jsonBody(req, res, (err) => {
      if (err) return next(err);
      return handleSearch(req, res);
    });
  });

  async function handleSearch(req, res) {
    try {
      const parsed = validateSearchBody(req.body);
      if (!parsed.ok) return res.status(400).json({ status: 'error', error: parsed.error });
      const response = await engine.search(parsed.value.query, {
        locale: parsed.value.locale,
        limit: parsed.value.limit,
        mode: cfg.mode,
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
      return res.status(503).json({ status: 'error', error: 'service_unavailable' });
    }
  }

  app.all('/api/search', (req, res) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ status: 'error', error: 'method_not_allowed' });
  });

  app.get('/health', (req, res) => {
    let h = { ready: true };
    try { if (healthInfo) h = healthInfo() || { ready: false }; } catch { h = { ready: false }; }
    if (!h.ready) return res.status(503).json({ status: 'unavailable' });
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

  app.use((req, res) => res.status(404).json({ status: 'error', error: 'not_found' }));

  // Central error handler: body-parser / unexpected errors -> stable safe codes.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.status === 404 || err?.code === 'ENOENT') {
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
