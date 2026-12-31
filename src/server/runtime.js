/**
 * API server runtime library (Phase 3–9).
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
 * Phase 9 production availability fix:
 *  - `startServer()` binds the FULL app (SSR landing pages, static assets, SEO
 *    routes, health, search API) within Hostinger's listen() window. Previously
 *    a bootstrap middleware returned raw 503 JSON for every path while the
 *    model + snapshot + engine were loading (Hostinger idle restarts/cold starts
 *    made that window visible as `{"status":"error","error":"service_unavailable"}`
 *    on `/`).
 *  - Readiness phases (`starting`, `loading_model`, `loading_index`, `ready`,
 *    `failed`) are reported honestly by `/health`.
 *  - While initializing, `/api/search` returns 503 with `Retry-After` and a
 *    distinct `service_initializing` error; real startup failure returns
 *    `service_unavailable`. The UI can therefore show a localized preparing
 *    state and never spins forever.
 *  - Hot reload keeps the old engine until the candidate snapshot is fully
 *    loaded/validated and the new engine is constructed.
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
import { loadAnalyticsConfig } from './analytics.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STARTUP_SNAPSHOT_ERROR = 'Active index snapshot is missing or invalid. Upload the runtime package (runtime-package/local-data + runtime-package/model-cache) to the server and set DATA_DIR and MODEL_DIR (see README > Deployment).';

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
export function createIndexHolder({
  indexRoot,
  embedder = null,
  logger = console,
  loadSnapshot = loadRuntimeSnapshot,
  loadInitialSnapshot = loadRuntimeSnapshotWithFallback,
} = {}) {
  let current = null;
  let timer = null;
  let stopped = false;
  let lastSignature = null;
  let reloading = false;
  let reloadCount = 0;
  let lastReloadErrorClass = null;
  let activeEmbedder = embedder || null;

  async function activeSignature() {
    try {
      const st = await stat(path.join(indexRoot, 'ACTIVE.json'));
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return null;
    }
  }

  async function loadInitial() {
    const loaded = await loadInitialSnapshot(indexRoot, {
      onRecovery: () => {
        logger.warn?.('[index] active snapshot invalid; recovered last known good snapshot');
      },
    });
    const engine = new SearchEngine(loaded.snapshot, { embedder: activeEmbedder });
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
    const snapshot = await loadSnapshot(dir);
    const engine = new SearchEngine(snapshot, { embedder: activeEmbedder });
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
    if (!current) return { reloaded: false, notReady: true };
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

  const engineProxy = {
    async search(...args) {
      if (!current?.engine) {
        const err = new Error('Search runtime is not ready');
        err.code = 'service_not_ready';
        throw err;
      }
      return current.engine.search(...args);
    },
    get hasEmbedder() { return Boolean(current?.engine?.hasEmbedder); },
    get usesCompactLexical() { return Boolean(current?.engine?.usesCompactLexical); },
  };

  return {
    get current() { return current; },
    get engine() { return current?.engine ?? null; },
    engineProxy,
    get embedder() { return activeEmbedder; },
    setEmbedder(next) { activeEmbedder = next || null; },
    loadInitial,
    healthInfo() {
      return {
        ready: Boolean(current),
        index_version: current?.snapshot?.manifest?.index_version ?? null,
        documents: current?.snapshot?.documents?.length ?? 0,
        chunks: current?.snapshot?.manifest?.chunk_count ?? 0,
        modelReady: Boolean(activeEmbedder),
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

function resolveRuntimeSettings(env, rootDir) {
  const dataDir = resolveDataDir({ env, rootDir });
  const modelDir = resolveModelDir({ env, rootDir });
  const indexRoot = resolveIndexRoot(dataDir);
  const modelEnabled = String(env.MODEL_ENABLED ?? 'true').toLowerCase() !== 'false';
  const mode = ['hybrid', 'lexical', 'semantic'].includes(env.SEARCH_MODE) ? env.SEARCH_MODE : 'hybrid';
  const killSwitch = ['1', 'true', 'yes', 'on'].includes(String(env.KILL_SWITCH ?? '').toLowerCase());
  const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  const appConfig = {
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
    analytics: loadAnalyticsConfig({ rootDir, env }),
  };
  return {
    dataDir,
    modelDir,
    indexRoot,
    modelEnabled,
    mode,
    killSwitch,
    allowedOrigins,
    appConfig,
    watchEnabled: String(env.INDEX_WATCH_ENABLED ?? 'true').toLowerCase() !== 'false',
    watchIntervalMs: intEnv(env, 'INDEX_WATCH_INTERVAL_MS', 30_000),
  };
}

/**
 * Runtime controller with an explicit readiness state machine. The returned
 * object can build the Express app before the model/index are ready.
 * `deps` exists for deterministic tests (custom embedder / snapshot loaders /
 * logger / limiter); production calls use the defaults.
 */
export function createRuntimeController({ env = process.env, rootDir = ROOT, deps = {} } = {}) {
  const settings = resolveRuntimeSettings(env, rootDir);
  const logger = deps.logger || console;
  const createEmbedder = typeof deps.createEmbedder === 'function'
    ? deps.createEmbedder
    : ({ modelDir }) => new E5Embedder({ modelDir });
  const state = {
    phase: settings.killSwitch ? 'disabled' : 'starting',
    ready: false,
    failed: false,
    failureClass: null,
    modelReady: false,
    startedAt: Date.now(),
    readyAt: null,
  };
  const holder = createIndexHolder({
    indexRoot: settings.indexRoot,
    embedder: null,
    logger,
    ...(typeof deps.loadSnapshot === 'function' ? { loadSnapshot: deps.loadSnapshot } : {}),
    ...(typeof deps.loadInitialSnapshot === 'function' ? { loadInitialSnapshot: deps.loadInitialSnapshot } : {}),
  });
  let startPromise = null;

  async function start() {
    if (startPromise) return startPromise;
    startPromise = (async () => {
      try {
        if (settings.modelEnabled && !settings.killSwitch) {
          state.phase = 'loading_model';
          try {
            const candidate = createEmbedder({ modelDir: settings.modelDir });
            await candidate.load();
            holder.setEmbedder(candidate);
            state.modelReady = true;
          } catch {
            logger.warn?.('[server] model unavailable; starting in lexical-only fallback mode');
            holder.setEmbedder(null);
            state.modelReady = false;
          }
        }
        state.phase = 'loading_index';
        try {
          await holder.loadInitial();
        } catch (err) {
          throw new Error(
            `${STARTUP_SNAPSHOT_ERROR} (${err?.message || 'unknown'})`,
            { cause: err },
          );
        }
        holder.startWatching({ enabled: settings.watchEnabled, intervalMs: settings.watchIntervalMs });
        state.ready = true;
        state.phase = 'ready';
        state.readyAt = Date.now();
        return controller;
      } catch (err) {
        state.ready = false;
        state.failed = true;
        state.phase = 'failed';
        state.failureClass = err?.cause?.code || err?.cause?.name || err?.code || err?.name || 'startup_failed';
        throw err;
      }
    })();
    return startPromise;
  }

  function healthInfo() {
    const h = holder.healthInfo();
    return {
      ready: state.ready,
      phase: state.phase,
      failed: state.failed,
      index_version: h.index_version,
      documents: h.documents,
      chunks: h.chunks,
      modelReady: state.modelReady,
    };
  }

  const controller = {
    state,
    holder,
    engine: holder.engineProxy,
    engineProxy: holder.engineProxy,
    appConfig: settings.appConfig,
    start,
    healthInfo,
    snapshotInfo: holder.snapshotInfo,
    get embedder() { return holder.embedder; },
    get killSwitch() { return settings.killSwitch; },
    get allowedOrigins() { return settings.allowedOrigins; },
    get snapshot() { return holder.snapshotInfo(); },
  };
  return controller;
}

/**
 * Build the runtime (snapshot + optional model + engine + express app) without listening.
 * Useful for tests and embedding in a larger process. Resolves only when ready
 * (same contract as before the availability fix).
 */
export async function buildRuntime({ env = process.env, rootDir = ROOT, deps = {} } = {}) {
  const controller = createRuntimeController({ env, rootDir, deps });
  await controller.start();
  const app = createApp({
    engine: controller.engine,
    healthInfo: controller.healthInfo,
    config: controller.appConfig,
    limiter: deps.limiter,
  });
  return {
    app,
    engine: controller.engine,
    indexHolder: controller.holder,
    runtimeController: controller,
    runtimeState: controller.state,
    get embedder() { return controller.embedder; },
    get killSwitch() { return controller.killSwitch; },
    get allowedOrigins() { return controller.allowedOrigins; },
    get snapshot() { return controller.snapshotInfo(); },
    healthInfo: controller.healthInfo,
  };
}

/**
 * Bind the HTTP port immediately and initialize the runtime afterwards.
 * Hostinger requires the entry file to call listen() within a few seconds of
 * process start. The full app is available from the first request: SSR landing
 * pages, static assets and SEO routes work while the model/snapshot load;
 * `/api/search` returns 503 + Retry-After; `/health` reports the real phase.
 * Resolves as soon as the server is listening; `runtimeReady` resolves with the
 * same result object when the runtime is ready, or null on startup failure
 * (the HTTP app keeps serving SSR/static pages and honest health).
 */
export async function startServer({ env = process.env, rootDir = ROOT, deps = {} } = {}) {
  const host = env.HOST || '127.0.0.1';
  const port = intEnv(env, 'PORT', 3000);
  const logger = deps.logger || console;
  const controller = createRuntimeController({ env, rootDir, deps });
  const app = createApp({
    engine: controller.engine,
    healthInfo: controller.healthInfo,
    config: controller.appConfig,
    limiter: deps.limiter,
  });

  const requestTimeoutMs = Math.max(1000, intEnv(env, 'REQUEST_TIMEOUT_MS', 15_000));
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(port, host, () => resolve(s));
    s.on('error', reject);
  });
  // Bound slow-client/slow-body attacks (Node HTTP server timeouts).
  server.requestTimeout = requestTimeoutMs;
  server.headersTimeout = Math.min(requestTimeoutMs, Math.max(1000, intEnv(env, 'HEADERS_TIMEOUT_MS', 10_000)));
  server.keepAliveTimeout = Math.max(1000, intEnv(env, 'KEEP_ALIVE_TIMEOUT_MS', 5000));
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  logger.log?.(`[server] listening on http://${host}:${actualPort} (initializing runtime...)`);

  const result = {
    server,
    app,
    runtimeController: controller,
    runtimeState: controller.state,
    healthInfo: controller.healthInfo,
    runtimeReady: null,
    get snapshot() { return controller.snapshotInfo(); },
    get engine() { return controller.engine; },
    get indexHolder() { return controller.holder; },
    get embedder() { return controller.embedder; },
    get killSwitch() { return controller.killSwitch; },
    get allowedOrigins() { return controller.allowedOrigins; },
  };

  const runtimeReady = controller.start()
    .then(() => {
      const snapshot = controller.snapshotInfo();
      logger.log?.(`[server] runtime ready | index=${snapshot.index_version} docs=${snapshot.documents} chunks=${snapshot.chunks} model=${controller.embedder ? 'ready' : 'unavailable(lexical fallback)'}`);
      return result;
    })
    .catch((err) => {
      logger.error?.(`[server] runtime initialization failed (${err?.name || 'Error'}: ${err?.message || 'unknown'})`);
      return null;
    });
  result.runtimeReady = runtimeReady;

  const shutdown = () => {
    try { controller.holder?.stopWatching?.(); } catch { /* noop */ }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  const cleanupListeners = () => {
    process.removeListener('SIGINT', shutdown);
    process.removeListener('SIGTERM', shutdown);
  };
  server.once('close', cleanupListeners);
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  return result;
}
