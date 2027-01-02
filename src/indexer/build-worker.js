/**
 * Snapshot-build worker process. Runs the CPU-heavy local E5 embedding +
 * lexical/staging work outside the cron supervisor so the supervisor can
 * enforce a hard deadline (including during blocking native ONNX inference)
 * and terminate this process if needed.
 */
import { buildIncrementalSnapshot } from './snapshot-build.js';

function sendAndExit(message, code) {
  if (typeof process.send === 'function' && process.connected) {
    process.send(message, () => process.exit(code));
    // Safety if the IPC channel never flushes.
    const timer = setTimeout(() => process.exit(code), 1000);
    if (typeof timer.unref === 'function') timer.unref();
  } else {
    process.exit(code);
  }
}

process.on('message', async (msg) => {
  if (!msg || msg.type !== 'build' || !msg.payload) return;
  try {
    const result = await buildIncrementalSnapshot(msg.payload);
    sendAndExit({ ok: true, result }, 0);
  } catch (err) {
    sendAndExit({
      ok: false,
      error: {
        message: String(err?.message || err),
        name: err?.name || 'Error',
        code: err?.code || null,
        details: err?.details || null,
      },
    }, 1);
  }
});
