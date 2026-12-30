#!/usr/bin/env node
/**
 * API server entry point (Phase 3).
 * Loads the active snapshot (compact runtime form) and the local E5 model once.
 * If the model cannot be loaded, the server starts in lexical-only fallback mode
 * and reports `mode: "lexical"` honestly instead of failing closed.
 *
 * Env: PORT, HOST, DATA_DIR, MODEL_DIR, MODEL_ENABLED, SEARCH_MODE,
 *      RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS, MAX_BODY_BYTES, TRUST_PROXY
 */
import { access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveActiveSnapshot, loadRuntimeSnapshot } from '../indexer/snapshot.js';
import { E5Embedder } from '../model/embedder.js';
import { SearchEngine } from '../search/engine.js';
import { createApp } from './app.js';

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
  if (modelEnabled) {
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
      trustProxy: env.TRUST_PROXY === 'true' ? 1 : env.TRUST_PROXY || false,
      rateLimit: {
        max: intEnv(env, 'RATE_LIMIT_MAX', 60),
        windowMs: Math.max(1000, intEnv(env, 'RATE_LIMIT_WINDOW_MS', 60_000)),
      },
    },
  });
  return { app, engine, embedder, snapshot: { index_version: snapshot.manifest.index_version, documents: snapshot.documents.length, chunks: snapshot.manifest.chunk_count }, healthInfo };
}

export async function startServer({ env = process.env, rootDir = ROOT } = {}) {
  const host = env.HOST || '127.0.0.1';
  const port = intEnv(env, 'PORT', 3000);
  const runtime = await buildRuntime({ env, rootDir });
  const server = await new Promise((resolve, reject) => {
    const s = runtime.app.listen(port, host, () => resolve(s));
    s.on('error', reject);
  });
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  console.log(`[server] listening on http://${host}:${actualPort} | index=${runtime.snapshot.index_version} docs=${runtime.snapshot.documents} chunks=${runtime.snapshot.chunks} model=${runtime.embedder ? 'ready' : 'unavailable(lexical fallback)'}`);
  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  return { server, ...runtime };
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  startServer().catch((err) => {
    console.error(`[server] failed to start (${err?.name || 'Error'}: ${err?.message || 'unknown'})`);
    process.exitCode = 1;
  });
}
