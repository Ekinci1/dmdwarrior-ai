/**
 * API server runtime library (Phase 3-9).
 * Loads the active snapshot (compact runtime form) and the local E5 model once.
 * If the model cannot be loaded, the server starts in lexical-only fallback mode
 * and reports `mode: "lexical"` honestly instead of failing closed.
 *
 * Phase 9:
 *  - Uses shared DATA_DIR / MODEL_DIR path resolution.
 *  - Recovers LAST_GOOD snapshot if ACTIVE.json is corrupt/missing at startup.
 *  - Watches ACTIVE.json and hot-swaps to a newly verified snapshot without a
 *    restart; failed candidate loads keep the current engine serving.
 *
 * `startServer()` binds the HTTP port FIRST and initializes the runtime afterwards,
 * because Hostinger Node.js hosting requires the entry file to call listen() within
 * a few seconds of process start.
 *
 * Env: PORT, HOST, DATA_DIR, MODEL_DIR, MODEL_ENABLED, SEARCH_MODE,
 *      RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS, MAX_BODY_BYTES, TRUST_PROXY,
 *      ALLOWED_ORIGINS, KILL_SWITCH, MAX_CONCURRENT_SEARCHES, MAX_QUEUE_SIZE,
 *      QUEUE_TIMEOUT_MS, REQUEST_TIMEOUT_MS, HEADERS_TIMEOUT_MS, KEEP_ALIVE_TIMEOUT_MS,
 *      INDEX_WATCH_ENABLED, INDEX_WATCH_INTERVAL_MS
 */
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  resolveActiveSnapshot,
  loadRuntimeSnapshot,
  loadRuntimeSnapshotWithFallback,
  writeLastGood,
} from '../indexer/snapshot.js';
import { resolveDataDir, resolveIndexRoot, resolveModelDir } from '../config/paths.js';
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
 * Holds the current immutable SearchEngine and swaps it only after a new
 * snapshot passes full checksum/structure validation.
 */
export function createIndexHolder({ indexRoot, embedder = null, logger = console } = {}) {
  let current = null;
  let timer = null;
  let stopped = false;
  let lastSignature = null;
  let reloading = false;
  let reloadCount = 0;
  let lastReloadErrorClass = null;

  async function activeSignature() {
    try {
      const st = await stat(path.join(indexRoot, 'ACTIVE.json'));
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return null;
    }
  }

  async function loadInitial() {
    const loaded = await loadRuntimeSnapshotWithFallback(indexRoot, {
      onRecovery: () => {
        logger.warn?.('[index] active snapshot invalid; recovered last known good snapshot');
      },
    });
    const engine = new SearchEngine(loaded.snapshot, { embedder });
    current = {
      engine,
      snapshot: loaded.snapshot,
      dir: loaded.dir,
      active: loaded.active,
      recoveredFromLastGood: loaded.recoveredFromLastGood,
    };
    await writeLastGood(indexRoot, {
      active: loaded.active.active,
      index_version: loaded.active.index_version,
    }).catch(() => {});
    lastSignature = await activeSignature();
    return current;
  }

  async function reloadCandidate() {
    // Unlike startup, a bad candidate must never overwrite/repair ACTIVE; keep
    // serving the current engine until a valid snapshot is published.
    const { dir, active } = await resolveActiveSnapshot(indexRoot);
    const snapshot = await loadRuntimeSnapshot(dir);
    const engine = new SearchEngine(snapshot, { embedder });
    current = {
      engine,
      snapshot,
      dir,
      active,
      recoveredFromLastGood: false,
    };
    await writeLastGood(indexRoot, { active: active.active, index_version: active.index_version }).catch(() => {});
    reloadCount++;
    lastReloadErrorClass = null;
    logger.log?.(`[index] reloaded snapshot=${active.index_version} docs=${snapshot.documents.length} chunks=${snapshot.manifest.chunk_count}`);
  }

  async function checkNow() {
    if (reloading || stopped) return { reloaded: false, busy: reloading };
    const signature = await activeSignature();
    if (signature === null || signature === lastSignature) return { reloaded: false, unchanged: true };
    reloading = true;
    try {
      const { active } = await resolveActiveSnapshot(indexRoot);
      if (current && active?.index_version === current.active?.index_version && active?.active === current.active?.active) {
        lastSignature = signature;
        return { reloaded: false, unchanged: true };
      }
      await reloadCandidate();
      lastSignature = signature;
      return { reloaded: true };
    } catch (err) {
      lastSignature = signature;
      lastReloadErrorClass = err?.code || err?.name || 'Error';
      logger.warn?.(`[index] candidate snapshot rejected (${lastReloadErrorClass}); keeping current index`);
      return { reloaded: false, rejected: true, errorClass: lastReloadErrorClass };
    } finally {
      reloading = false;
    }
  }

  function startWatching({ enabled = true, intervalMs = 30_000 } = {}) {
    if (!enabled || timer || stopped) return;
    const ms = Math.max(10, Number.isFinite(intervalMs) ? intervalMs : 30_000);
    timer = setInterval(() => { checkNow().catch(() => {}); }, ms);
    if (typeof timer.unref === 'function') timer.unref();
  }

  function stopWatching() {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
  }

  return {
    get current() { return current; },
    get engine() { return current?.engine ?? null; },
    get engineProxy() {
      return {
        search: (...args) => current.engine.search(...args),
        get hasEmbedder() { return Boolean(current?.engine?.hasEmbedder); },
        get usesCompactLexical() { return Boolean(current?.engine?.usesCompactLexical); },
      };
    },
    loadInitial,
    healthInfo() {
      return {
        ready: Boolean(current),
        index_version: current?.snapshot?.manifest?.index_version ?? null,
        documents: current?.snapshot?.documents?.length ?? 0,
        chunks: current?.snapshot?.manifest?.chunk_count ?? 0,
        modelReady: Boolean(embedder),
      };
    },
    snapshotInfo() {
      return {
        index_version: current?.snapshot?.manifest?.index_version ?? null,
        documents: current?.snapshot?.documents?.length ?? 0,
        chunks: current?.snapshot?.manifest?.chunk_count ?? 0,
      };
    },
    checkNow,
    startWatching,
    stopWatching,
    getStats: () => ({ reloadCount, lastReloadErrorClass, watching: Boolean(timer) }),
  };
}

/**
 * Build the runtime (snapshot + optional model + engine + express app) without listening.
 * Useful for tests and embedding in a larger process.
 */
export async function buildRuntime({ env = process.env, rootDir = ROOT } = {}) {
  const dataDir = resolveDataDir({ env, rootDir });
  const modelDir = resolveModelDir({ env, rootDir });
  const indexRoot = resolveIndexRoot(dataDir);
  const modelEnabled = String(env.MODEL_ENABLED ?? 'true').toLowerCase() !== 'false';
  const mode = ['hybrid', 'lexical', 'semantic'].includes(env.SEARCH_MODE) ? env.SEARCH_MODE : 'hybrid';
  const killSwitch = ['1', 'true', 'yes', 'on'].includes(String(env.KILL_SWITCH ?? '').toLowerCase());
  const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);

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

  const holder = createIndexHolder({ indexRoot, embedder });
  try {
    await holder.loadInitial();
  } catch (err) {
    throw new Error(
      `Active index snapshot is missing or invalid: ${err?.message || 'unknown'}. Upload the runtime package (runtime-package/local-data + runtime-package/model-cache) to the server and set DATA_DIR and MODEL_DIR (see README > Deployment).`,
      { cause: err },
    );
  }
  holder.startWatching({
    enabled: String(env.INDEX_WATCH_ENABLED ?? 'true').toLowerCase() !== 'false',
    intervalMs: intEnv(env, 'INDEX_WATCH_INTERVAL_MS', 30_000),
  });

  const healthInfo = () => holder.healthInfo();
  const app = createApp({
    engine: holder.engineProxy,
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
  return {
    app,
    engine: holder.engineProxy,
    indexHolder: holder,
    embedder,
    killSwitch,
    allowedOrigins,
    get snapshot() { return holder.snapshotInfo(); },
    healthInfo,
  };
}

export async function startServer({ env = process.env, rootDir = ROOT } = {}) {
  const host = env.HOST || '127.0.0.1';
  const port = intEnv(env, 'PORT', 3000);
  let readyApp = null;
  let startupFailed = false;
  let runtimeRef = null;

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
      runtimeRef = runtime;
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
    try { runtimeRef?.indexHolder?.stopWatching?.(); } catch { /* noop */ }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  const runtime = await runtimeReady;
  return { server, runtimeReady, ...(runtime || {}) };
}
