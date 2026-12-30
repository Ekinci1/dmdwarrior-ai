/**
 * Retention and log rotation helpers for Phase 9 sync jobs (0 USD, local files).
 */
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Rotate a log file in place keeping backups, so an append-mode cron fd stays usable. */
export async function rotateFileIfNeeded(filePath, { maxBytes = 5 * 1024 * 1024, backups = 3, keepTailBytes = null } = {}) {
  if (!filePath) return { rotated: false };
  let st;
  try { st = await stat(filePath); } catch { return { rotated: false }; }
  if (st.size <= maxBytes) return { rotated: false, size: st.size };
  await mkdir(path.dirname(filePath), { recursive: true });
  const raw = await readFile(filePath);
  const tailSize = Math.min(raw.length, keepTailBytes ?? Math.max(1024, Math.floor(maxBytes / 2)));
  const backupBuf = raw.subarray(0, Math.max(0, raw.length - tailSize));
  // Shift old backups: .3 <- .2 <- .1, then write .1 with the removed portion.
  for (let i = backups; i >= 2; i--) {
    const from = `${filePath}.${i - 1}`;
    const to = `${filePath}.${i}`;
    await rm(to, { force: true }).catch(() => {});
    try { await rename(from, to); } catch { /* missing backup */ }
  }
  if (backups >= 1) {
    await rm(`${filePath}.1`, { force: true }).catch(() => {});
    await writeFile(`${filePath}.1`, backupBuf);
  }
  const keep = raw.subarray(raw.length - tailSize);
  await writeFile(filePath, keep);
  return { rotated: true, previousSize: st.size, keptBytes: keep.length, backupBytes: backupBuf.length };
}

/** Keep the latest job reports by count and age; newer `latest.json` pointers are preserved. */
export async function pruneJobReports(jobsDir, { maxFiles = 200, maxAgeDays = 30, now = Date.now(), preserve = ['latest.json'] } = {}) {
  if (!jobsDir) return { removed: [] };
  const preserveSet = new Set(preserve);
  const names = (await readdir(jobsDir).catch(() => [])).filter((n) => n.endsWith('.json') && n !== 'pending.json' && !n.startsWith('latest'));
  const stats = [];
  for (const name of names) {
    try {
      const st = await stat(path.join(jobsDir, name));
      stats.push({ name, mtime: st.mtimeMs });
    } catch { /* ignore */ }
  }
  stats.sort((a, b) => b.mtime - a.mtime);
  const cutoff = now - maxAgeDays * 86_400_000;
  const removed = [];
  for (let i = 0; i < stats.length; i++) {
    const item = stats[i];
    if (preserveSet.has(item.name)) continue;
    if (i >= maxFiles || item.mtime < cutoff) {
      await rm(path.join(jobsDir, item.name), { force: true }).catch(() => {});
      removed.push(item.name);
    }
  }
  return { removed };
}

function isLiveSnapshotName(name) {
  return /^live-/.test(name) && !name.includes('.tmp-') && !name.includes('.prev-');
}

/**
 * Prune old live-* snapshots beyond `keep` while always protecting:
 *  - currently active snapshot and LAST_GOOD snapshot
 *  - non-live baseline snapshots (phase1..phase8 etc.)
 *  - explicit protectedNames
 */
export async function pruneSnapshots({
  indexRoot,
  keep = 5,
  protectedNames = [],
  activeName = null,
  lastGoodName = null,
  removeStaleTempsMs = 3_600_000,
  now = Date.now(),
}) {
  const snapshotsDir = path.join(indexRoot, 'snapshots');
  const entries = await readdir(snapshotsDir, { withFileTypes: true }).catch(() => []);
  const protectedSet = new Set([...protectedNames, activeName, lastGoodName].filter(Boolean));
  const removed = [];
  const live = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    const full = path.join(snapshotsDir, name);
    if (name.includes('.tmp-')) {
      try {
        const st = await stat(full);
        if (now - st.mtimeMs > removeStaleTempsMs) {
          await rm(full, { recursive: true, force: true });
          removed.push({ name, reason: 'stale_tmp' });
        }
      } catch { /* ignore */ }
      continue;
    }
    if (name.includes('.prev-')) {
      const st = await stat(path.join(full, 'manifest.json')).catch(() => null);
      if (st && now - st.mtimeMs > 7 * 86_400_000) {
        await rm(full, { recursive: true, force: true });
        removed.push({ name, reason: 'old_backup' });
      }
      continue;
    }
    if (isLiveSnapshotName(name)) {
      const st = await stat(path.join(full, 'manifest.json')).catch(() => null);
      live.push({ name, mtime: st?.mtimeMs ?? 0 });
    }
  }
  live.sort((a, b) => b.mtime - a.mtime);
  let keptLive = 0;
  for (const item of live) {
    if (protectedSet.has(item.name)) continue;
    if (keptLive < keep) {
      keptLive++;
      continue;
    }
    await rm(path.join(snapshotsDir, item.name), { recursive: true, force: true });
    removed.push({ name: item.name, reason: 'retention' });
  }
  return { removed, kept: live.filter((x) => !removed.some((r) => r.name === x.name)).map((x) => x.name) };
}
