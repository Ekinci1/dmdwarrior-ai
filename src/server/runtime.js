/**
 * API server runtime library (Phase 3–6).
 * Loads the active snapshot (compact runtime form) and the local E5 model once.
 * If the model cannot be loaded, the server starts in lexical-only fallback mode
 * and reports `mode: "lexical"` honestly instead of failing closed.
 *
 * `startServer()` binds the HTTP port FIRST and initializes the runtime afterwards,
 * because Hostinger Node.js hosting requires the entry file to call listen() within
 * a few seconds of process start.
 *
 * Env: PORT, HOST, DATA_DIR, MODEL_DIR, MODEL_ENABLED, SEARCH_MODE,
 *      RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS, MAX_BODY_BYTES, TRUST_PROXY,
 *      ALLOWED_ORIGINS, KILL_SWITCH, MAX_CONCURRENT_SEARCHES, MAX_QUEUE_SIZE,
 *      QUEUE_TIMEOUT_MS, REQUEST_TIMEOUT_MS, HEADERS_TIMEOUT_MS, KEEP_ALIVE_TIMEOUT_MS
 */
import { access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { resolveActiveSnapshot, loadRuntimeSnapshot } from '../indexer/snapshot.js';
import { E5Embedder } from '../model/embedder.js';
import { SearchEngine } from '../search/engine.js';
import { createApp, parseAllowedOrigins } from './app.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function intEnv(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

/**
 * Build the runtime (snapshot + optional model + engine + express app) without listening.
 * Useful for tests and embedding in a larger process.
 */
export async function buildRuntime({ env = process.env, rootDir = ROOT } = {}) {
  const dataDir = path.resolve(rootDir, env.DATA_DIR || 'local-data');
  const modelDir = path.resolve(rootDir, env.MODEL_DIR || 'model-cache');
  const modelEnabled = String(env.MODEL_ENABLED ?? 'true').toLowerCase() !== 'false';
  const mode = ['hybrid', 'lexical', 'semantic'].includes(env.SEARCH_MODE) ? env.SEARCH_MODE : 'hybrid';
  const killSwitch = ['1', 'true', 'yes', 'on'].includes(String(env.KILL_SWITCH ?? '').toLowerCase());
  const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);

  const indexRoot = path.join(dataDir, 'index');
  try {
    await access(path.join(indexRoot, 'ACTIVE.json'));
  } catch {
    throw new Error(
      'Active index snapshot is missing. Upload the runtime package (runtime-package/local-data + runtime-package/model-cache) to the server and set DATA_DIR and MODEL_DIR (see README > Deployment).',
    );
  }
  const { dir } = await resolveActiveSnapshot(indexRoot);
  const snapshot = await loadRuntimeSnapshot(dir);

  let embedder = null;
  if (modelEnabled && !killSwitch) {
    try {
      const candidate = new E5Embedder({ modelDir });
      await candidate.load();
      embedder = candidate;
    } catch {
      console.warn('[server] model unavailable; starting in lexical-only fallback mode');
      embedder = null;
    }
  }

  const engine = new SearchEngine(snapshot, { embedder });
  const healthInfo = () => ({
    ready: true,
    index_version: snapshot.manifest.index_version,
    documents: snapshot.documents.length,
    chunks: snapshot.manifest.chunk_count,
    modelReady: Boolean(embedder),
  });
  const app = createApp({
    engine,
    healthInfo,
    config: {
      mode,
      maxBodyBytes: Math.max(1024, intEnv(env, 'MAX_BODY_BYTES', 8192)),
      trustProxy: String(env.TRUST_PROXY ?? '').toLowerCase() === 'true' ? 1 : false,
      allowedOrigins,
      killSwitch,
      maxConcurrentSearches: Math.max(1, intEnv(env, 'MAX_CONCURRENT_SEARCHES', 4)),
      maxQueueSize: Math.max(0, intEnv(env, 'MAX_QUEUE_SIZE', 16)),
      queueTimeoutMs: Math.max(100, intEnv(env, 'QUEUE_TIMEOUT_MS', 10_000)),
      rateLimit: {
        max: intEnv(env, 'RATE_LIMIT_MAX', 60),
        windowMs: Math.max(1000, intEnv(env, 'RATE_LIMIT_WINDOW_MS', 60_000)),
        maxKeys: Math.max(100, intEnv(env, 'RATE_LIMIT_MAX_KEYS', 10_000)),
      },
    },
  });
  return { app, engine, embedder, killSwitch, allowedOrigins, snapshot: { index_version: snapshot.manifest.index_version, documents: snapshot.documents.length, chunks: snapshot.manifest.chunk_count }, healthInfo };
}

export async function startServer({ env = process.env, rootDir = ROOT } = {}) {
  const host = env.HOST || '127.0.0.1';
  const port = intEnv(env, 'PORT', 3000);
  let readyApp = null;
  let startupFailed = false;

  // Bootstrap app: responses are 503 until the snapshot + model + search engine are ready.
  // This lets the process bind its port immediately (Hostinger requires listen() fast).
  const bootstrap = express();
  bootstrap.disable('x-powered-by');
  bootstrap.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (readyApp) return readyApp(req, res, next);
    if (req.path === '/health') {
      return res.status(503).json({ status: startupFailed ? 'unavailable' : 'initializing' });
    }
    return res.status(503).json({ status: 'error', error: 'service_unavailable' });
  });

  const requestTimeoutMs = Math.max(1000, intEnv(env, 'REQUEST_TIMEOUT_MS', 15_000));
  const server = await new Promise((resolve, reject) => {
    const s = bootstrap.listen(port, host, () => resolve(s));
    s.on('error', reject);
  });
  // Bound slow-client/slow-body attacks (Node HTTP server timeouts).
  server.requestTimeout = requestTimeoutMs;
  server.headersTimeout = Math.min(requestTimeoutMs, Math.max(1000, intEnv(env, 'HEADERS_TIMEOUT_MS', 10_000)));
  server.keepAliveTimeout = Math.max(1000, intEnv(env, 'KEEP_ALIVE_TIMEOUT_MS', 5000));
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  console.log(`[server] listening on http://${host}:${actualPort} (initializing runtime...)`);

  const runtimeReady = buildRuntime({ env, rootDir })
    .then((runtime) => {
      readyApp = runtime.app;
      console.log(`[server] runtime ready | index=${runtime.snapshot.index_version} docs=${runtime.snapshot.documents} chunks=${runtime.snapshot.chunks} model=${runtime.embedder ? 'ready' : 'unavailable(lexical fallback)'}`);
      return runtime;
    })
    .catch((err) => {
      startupFailed = true;
      console.error(`[server] runtime initialization failed (${err?.name || 'Error'}: ${err?.message || 'unknown'})`);
      return null;
    });

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  const runtime = await runtimeReady;
  return { server, runtimeReady, ...(runtime || {}) };
}
