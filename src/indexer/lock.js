/**
 * Tiny single-job lock (wx create) to prevent overlapping cron/index runs.
 * A lock older than `staleAfterMs` is treated as stale (crashed process) and replaced.
 */
import { mkdir, open, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export async function acquireLock(lockPath, { staleAfterMs = 6 * 3_600_000, now = Date.now(), attempts = 2 } = {}) {
  await mkdir(path.dirname(lockPath), { recursive: true });
  const info = JSON.stringify({ pid: process.pid, host: os.hostname(), acquired_at: new Date(now).toISOString() }) + '\n';
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const handle = await open(lockPath, 'wx');
      try {
        await handle.writeFile(info, 'utf8');
      } finally {
        await handle.close();
      }
      return {
        acquired: true,
        release: async () => { await rm(lockPath, { force: true }); },
      };
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      let stale;
      try {
        const st = await stat(lockPath);
        stale = now - st.mtimeMs > staleAfterMs;
      } catch { /* lock vanished between check and stat: retry */ continue; }
      if (!stale) return { acquired: false, reason: 'locked', lockPath };
      await rm(lockPath, { force: true }).catch(() => {});
    }
  }
  return { acquired: false, reason: 'locked', lockPath };
}
