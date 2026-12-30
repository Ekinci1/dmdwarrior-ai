#!/usr/bin/env node
/**
 * Server entry point for `npm run start` and Hostinger Node.js hosting.
 *
 * Hostinger requires the entry file to call listen() at top level within a few
 * seconds (it does not support "if run directly" guards, and a slow model/snapshot
 * load before listen() is treated as a startup failure). startServer() therefore
 * binds the HTTP port immediately and completes runtime initialization after.
 */
import { startServer } from './runtime.js';

startServer().catch((err) => {
  console.error(`[server] failed to start (${err?.name || 'Error'}: ${err?.message || 'unknown'})`);
  process.exitCode = 1;
});
