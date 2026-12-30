import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { acquireLock } from '../../src/indexer/lock.js';

test('lock prevents a second concurrent job and can be released', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-lock-'));
  try {
    const lockPath = path.join(tmp, 'job.lock');
    const first = await acquireLock(lockPath);
    assert.equal(first.acquired, true);
    const second = await acquireLock(lockPath);
    assert.equal(second.acquired, false);
    assert.equal(second.reason, 'locked');
    await first.release();
    const third = await acquireLock(lockPath);
    assert.equal(third.acquired, true);
    await third.release();
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('stale lock is replaced', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-lock-'));
  try {
    const lockPath = path.join(tmp, 'job.lock');
    await writeFile(lockPath, '{"pid":1}\n');
    const old = new Date(Date.now() - 2 * 3600_000);
    await utimes(lockPath, old, old);
    const res = await acquireLock(lockPath, { staleAfterMs: 3600_000 });
    assert.equal(res.acquired, true);
    await res.release();
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
