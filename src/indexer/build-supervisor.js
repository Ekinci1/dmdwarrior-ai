/**
 * Hard-deadline supervisor for the snapshot-build worker child process.
 * Native ONNX inference blocks the worker event loop, so only the parent
 * process can reliably kill it at the deadline. On timeout/crash the worker is
 * terminated, abandoned staged snapshot dirs for the version are removed, and
 * a deadline_exceeded error is returned to the caller; ACTIVE/pending/records
 * are left untouched.
 */
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cleanupStagedSnapshotsForVersion } from './snapshot-writer.js';

function deadlineError() {
  const err = new Error('deadline_exceeded');
  err.code = 'deadline_exceeded';
  return err;
}

function waitForExit(exitPromise, ms) {
  return Promise.race([
    exitPromise,
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ timeout: true }), ms);
      if (typeof timer.unref === 'function') timer.unref();
    }),
  ]);
}

export async function buildIncrementalSnapshotSupervised({
  payload,
  indexRoot,
  version,
  deadlineAt = null,
  workerPath = null,
  exitWaitMs = 2000,
} = {}) {
  const scriptPath = workerPath || fileURLToPath(new URL('./build-worker.js', import.meta.url));
  const child = fork(scriptPath, [], {
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    serialization: 'json',
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => {
    stderr = (stderr + chunk.toString()).slice(-4000);
  });

  let settled = false;
  let timedOut = false;
  let timer = null;
  let cleanupTimer = null;

  let resolveExit;
  const exitPromise = new Promise((resolve) => { resolveExit = resolve; });
  child.once('exit', (code, signal) => resolveExit({ code, signal }));
  child.once('error', (err) => resolveExit({ error: err }));

  let resolveResult;
  let rejectResult;
  const resultPromise = new Promise((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });

  const clearTimers = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (cleanupTimer) { clearTimeout(cleanupTimer); cleanupTimer = null; }
  };
  const succeed = (value) => {
    if (settled) return;
    settled = true;
    clearTimers();
    resolveResult(value);
  };
  const fail = (err) => {
    if (settled) return;
    settled = true;
    clearTimers();
    rejectResult(err);
  };

  child.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.ok) {
      succeed(msg.result);
      return;
    }
    const err = new Error(String(msg.error?.message || 'snapshot_build_worker_failed'));
    if (msg.error?.name) err.name = msg.error.name;
    if (msg.error?.code) err.code = msg.error.code;
    if (msg.error?.details) err.details = msg.error.details;
    fail(err);
  });
  child.once('error', (err) => fail(err));
  child.on('exit', (code, signal) => {
    if (!settled) {
      fail(new Error(`snapshot build worker exited unexpectedly (code=${code}, signal=${signal})${stderr ? `: ${stderr.slice(-500)}` : ''}`));
    }
  });

  if (deadlineAt !== null && deadlineAt !== undefined) {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch { /* noop */ }
      fail(deadlineError());
    } else {
      timer = setTimeout(() => {
        timedOut = true;
        try { child.kill('SIGKILL'); } catch { /* noop */ }
        const err = deadlineError();
        err.details = { reason: 'supervisor_deadline_kill', workerPid: child.pid ?? null };
        fail(err);
      }, remaining);
      if (typeof timer.unref === 'function') timer.unref();
    }
  }

  if (!settled) {
    try {
      child.send({ type: 'build', payload });
    } catch (err) {
      try { child.kill('SIGKILL'); } catch { /* noop */ }
      fail(err);
    }
  }

  try {
    const result = await resultPromise;
    // Wait briefly for worker exit to avoid leaving a child process around.
    await waitForExit(exitPromise, exitWaitMs);
    return result;
  } catch (err) {
    try { child.kill('SIGKILL'); } catch { /* noop */ }
    await waitForExit(exitPromise, exitWaitMs);
    await cleanupStagedSnapshotsForVersion(indexRoot, version).catch(() => {});
    if (timedOut) {
      const deadline = deadlineError();
      deadline.details = err?.details || { reason: 'supervisor_deadline_kill' };
      throw deadline;
    }
    throw err;
  } finally {
    clearTimers();
  }
}
