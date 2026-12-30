/**
 * Best-effort GC helper for long-running local snapshot builds.
 * Snapshot builds process ~9k record files and build a large lexical index; a
 * collection between phases keeps peak RSS bounded on shared hosting. Uses the
 * runtime's gc when exposed, otherwise enables it via V8 flag (best effort).
 */
import v8 from 'node:v8';
import vm from 'node:vm';

let gcFn = null;

export function collectGarbage() {
  try {
    if (typeof globalThis.gc === 'function') {
      globalThis.gc();
      return;
    }
    if (!gcFn) {
      v8.setFlagsFromString('--expose_gc');
      gcFn = vm.runInNewContext('gc');
    }
    if (typeof gcFn === 'function') gcFn();
  } catch {
    // GC is an optimization; never fail indexing because of it.
  }
}
