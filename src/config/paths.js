/**
 * Shared runtime path resolution (Phase 9).
 * Server runtime and indexing scripts must use the same DATA_DIR / MODEL_DIR
 * contract so cron/index jobs never write into the git-cloned app folder when a
 * persistent data directory is configured.
 */
import path from 'node:path';

export function resolveDataDir({ env = process.env, rootDir = process.cwd(), override = null } = {}) {
  const raw = override || env.DATA_DIR || 'local-data';
  return path.resolve(rootDir, raw);
}

export function resolveModelDir({ env = process.env, rootDir = process.cwd(), override = null } = {}) {
  const raw = override || env.MODEL_DIR || 'model-cache';
  return path.resolve(rootDir, raw);
}

export function resolveIndexRoot(dataDir) {
  return path.join(path.resolve(dataDir), 'index');
}

export function resolveContentPaths(dataDir) {
  const root = path.resolve(dataDir);
  return {
    dataDir: root,
    contentDir: path.join(root, 'content'),
    recordsDir: path.join(root, 'content', 'records'),
    checkpointPath: path.join(root, 'content', 'checkpoint.json'),
    pendingPath: path.join(root, 'content', 'pending.json'),
    embeddingCacheDir: path.join(root, 'content', 'embedding-cache'),
    syncLockPath: path.join(root, 'content', 'sync.lock'),
    inventoryDir: path.join(root, 'inventory'),
    inventoryPath: path.join(root, 'inventory', 'inventory.json'),
    jobsDir: path.join(root, 'jobs'),
    cronLogPath: path.join(root, 'jobs', 'cron.log'),
    rawDir: path.join(root, 'raw'),
  };
}

export function resolveIndexPaths(dataDir) {
  const indexRoot = resolveIndexRoot(dataDir);
  return {
    indexRoot,
    activePath: path.join(indexRoot, 'ACTIVE.json'),
    lastGoodPath: path.join(indexRoot, 'LAST_GOOD.json'),
    opsLockPath: path.join(indexRoot, 'ops.lock'),
    snapshotsDir: path.join(indexRoot, 'snapshots'),
  };
}
