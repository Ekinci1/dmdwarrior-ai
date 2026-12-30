#!/usr/bin/env node
/**
 * Phase 6 resource baseline + local API benchmark (no live/staging load tests).
 * Measures:
 *  - production-path cold start (buildRuntime: runtime snapshot + model) in fresh processes
 *  - lexical-only fallback cold start
 *  - warm HTTP /api/search latency, concurrency 1/4/8/16, errors/timeouts, RSS/CPU
 *  - static UI asset serving through Express (post public->web move)
 *  - short concurrent incremental dry-run job while serving queries (local only)
 * Writes local-data/benchmark/phase6-resource-benchmark.json (+ docs artifact with --write-docs).
 */
import http from 'node:http';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildRuntime } from '../../src/server/runtime.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const flag = (name) => process.argv.includes(`--${name}`);
const round = (n, d = 2) => (n === null || n === undefined ? null : Number(Number(n).toFixed(d)));
const percentile = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))] : null);
const summarize = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    samples: sorted.length,
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    mean: sorted.length ? round(sorted.reduce((a, b) => a + b, 0) / sorted.length) : null,
    min: sorted.length ? round(sorted[0]) : null,
    max: sorted.length ? round(sorted[sorted.length - 1]) : null,
  };
};

async function postSearch(port, body, timeoutMs = 15_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const json = await res.json();
    return { status: res.status, ms: performance.now() - t0, json };
  } catch (err) {
    return { status: 0, ms: performance.now() - t0, error: err?.name || 'Error' };
  } finally {
    clearTimeout(timer);
  }
}

async function runPool(port, queries, { concurrency = 1, timeoutMs = 15_000 } = {}) {
  let next = 0;
  const latencies = [];
  const statuses = {};
  const errors = [];
  const cpu0 = process.cpuUsage();
  const mem0 = process.memoryUsage();
  const wall0 = performance.now();
  const worker = async () => {
    for (;;) {
      const idx = next++;
      if (idx >= queries.length) return;
      const q = queries[idx];
      const r = await postSearch(port, { query: q.query, locale: q.locale, limit: 5 }, timeoutMs);
      latencies.push(r.ms);
      statuses[r.status] = (statuses[r.status] || 0) + 1;
      if (r.status !== 200) errors.push({ status: r.status, error: r.error || r.json?.error || null });
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const wallMs = performance.now() - wall0;
  const cpu = process.cpuUsage(cpu0);
  const mem1 = process.memoryUsage();
  return {
    concurrency,
    totalQueries: queries.length,
    wallMs: round(wallMs),
    throughputQps: round(latencies.length / (wallMs / 1000)),
    latencyMs: summarize(latencies),
    statuses,
    errors: errors.slice(0, 5),
    errorCount: errors.length,
    cpuUserMs: round(cpu.user / 1000, 1),
    cpuSystemMs: round(cpu.system / 1000, 1),
    rssBeforeMB: round(mem0.rss / 1048576, 1),
    rssAfterMB: round(mem1.rss / 1048576, 1),
    heapUsedAfterMB: round(mem1.heapUsed / 1048576, 1),
  };
}

async function main() {
  const startedAt = performance.now();
  const allQueries = (await readFile(path.join(ROOT, 'tests', 'retrieval', 'queries.jsonl'), 'utf8'))
    .trim().split(/\r?\n/).map((line) => JSON.parse(line));
  const sample = [];
  for (let i = 0; i < allQueries.length && sample.length < 12; i += 15) sample.push(allQueries[i]);

  // ---- Cold start workers (production runtime path) ----
  const workerPath = path.join(ROOT, 'scripts', 'benchmark', 'phase6-worker.mjs');
  const env = { ...process.env, DATA_DIR: path.join(ROOT, 'local-data'), MODEL_DIR: path.join(ROOT, 'model-cache') };
  const coldRuns = [];
  for (let i = 0; i < 2; i++) {
    const { stdout } = await execFileAsync(process.execPath, [workerPath], { cwd: ROOT, env, maxBuffer: 4 * 1024 * 1024, timeout: 180_000 });
    coldRuns.push(JSON.parse(stdout.trim().split(/\r?\n/).pop()));
  }
  const { stdout: lexOut } = await execFileAsync(process.execPath, [workerPath, '--no-model'], { cwd: ROOT, env, maxBuffer: 4 * 1024 * 1024, timeout: 120_000 });
  const lexicalWorker = JSON.parse(lexOut.trim().split(/\r?\n/).pop());
  const medianCold = {
    readyMs: round((coldRuns[0].readyMs + coldRuns[1].readyMs) / 2, 1),
    firstQueryMs: round((coldRuns[0].firstQueryMs + coldRuns[1].firstQueryMs) / 2, 2),
    warmP50Ms: round((coldRuns[0].warmP50Ms + coldRuns[1].warmP50Ms) / 2, 2),
    warmP95Ms: round((coldRuns[0].warmP95Ms + coldRuns[1].warmP95Ms) / 2, 2),
    rssMB: round((coldRuns[0].rssMB + coldRuns[1].rssMB) / 2, 1),
    maxRssMB: round((coldRuns[0].maxRssMB + coldRuns[1].maxRssMB) / 2, 1),
  };

  // ---- Local HTTP API benchmark (in-process runtime, real model + snapshot) ----
  const rssStart = process.memoryUsage().rss;
  const runtime = await buildRuntime({
    env: {
      ...env,
      MODEL_ENABLED: 'true',
      SEARCH_MODE: 'hybrid',
      ALLOWED_ORIGINS: 'https://dmdwarrior.com',
      RATE_LIMIT_MAX: '0',
      MAX_CONCURRENT_SEARCHES: '4',
      MAX_QUEUE_SIZE: '16',
      QUEUE_TIMEOUT_MS: '10000',
    },
    rootDir: ROOT,
  });
  const server = await new Promise((resolve) => {
    const s = http.createServer(runtime.app).listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const httpBase = `http://127.0.0.1:${port}`;
  const api = {};
  try {
    // Warm 6 requests first.
    for (let i = 0; i < 6; i++) await postSearch(port, { query: sample[i % sample.length].query, locale: sample[i % sample.length].locale, limit: 5 });
    const warm = [];
    for (let pass = 0; pass < 2; pass++) {
      for (const q of sample) {
        const r = await postSearch(port, { query: q.query, locale: q.locale, limit: 5 });
        warm.push(r);
      }
    }
    api.warmSequential = {
      total: warm.length,
      ok: warm.filter((r) => r.status === 200).length,
      errors: warm.filter((r) => r.status !== 200).length,
      latencyMs: summarize(warm.map((r) => r.ms)),
      p50Ms: round(percentile(warm.map((r) => r.ms).sort((a, b) => a - b), 50)),
    };
    api.concurrency = [];
    for (const level of [1, 4, 8, 16]) {
      api.concurrency.push(await runPool(port, sample, { concurrency: level }));
    }
    const memAfter = process.memoryUsage();
    const ru = process.resourceUsage();
    api.memory = {
      rssBeforeRuntimeMB: round(rssStart / 1048576, 1),
      rssAfterRuntimeMB: round(memAfter.rss / 1048576, 1),
      heapUsedMB: round(memAfter.heapUsed / 1048576, 1),
      externalMB: round(memAfter.external / 1048576, 1),
      maxRssMB: round(ru.maxRSS / 1024, 1),
    };

    // Static UI assets served through Express (now under web/, not Passenger public/).
    const assets = ['/', '/ui/app.css', '/ui/page.js', '/ui/ui-app.js', '/ui/ui-core.js', '/ui/locales/en.json', '/embed/loader.js', '/embed/launcher.css', '/preview/wordpress'];
    api.staticAssets = [];
    for (const asset of assets) {
      const t0 = performance.now();
      const res = await fetch(`${httpBase}${asset}`);
      const buf = await res.arrayBuffer();
      api.staticAssets.push({
        path: asset, status: res.status, bytes: buf.byteLength, ms: round(performance.now() - t0, 2),
        cacheControl: res.headers.get('cache-control'), xRobots: res.headers.get('x-robots-tag'),
        csp: Boolean(res.headers.get('content-security-policy')),
      });
    }

    // Concurrent incremental dry-run job (read-only planner; local only) while serving queries.
    const jobStart = performance.now();
    const jobChild = spawn(process.execPath, ['scripts/index/run-job.mjs', '--mode', 'incremental', '--dry-run', '--cached-sitemaps'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let jobStdout = '';
    let jobStderr = '';
    jobChild.stdout.on('data', (chunk) => { jobStdout += chunk; });
    jobChild.stderr.on('data', (chunk) => { jobStderr += chunk; });
    const jobDone = new Promise((resolve) => jobChild.on('close', (code) => resolve({ code, stdout: jobStdout, stderr: jobStderr })));
    const concurrentQueries = [];
    for (let i = 0; i < 6; i++) {
      const q = sample[i % sample.length];
      const r = await postSearch(port, { query: q.query, locale: q.locale, limit: 5 });
      concurrentQueries.push({ status: r.status, ms: round(r.ms, 2) });
    }
    const job = await jobDone;
    const jobMs = performance.now() - jobStart;
    let jobJson = null;
    try {
      const jsonStart = job.stdout.indexOf('{');
      jobJson = jsonStart >= 0 ? JSON.parse(job.stdout.slice(jsonStart)) : null;
    } catch { /* keep raw */ }
    api.incrementalDryRunConcurrent = {
      jobMs: round(jobMs),
      jobExitCode: job.code,
      jobMode: jobJson?.mode ?? null,
      jobProcessed: jobJson?.processed ?? null,
      jobPlanned: jobJson?.planned?.totalRecords ?? jobJson?.planned?.totalInventory ?? null,
      jobActions: jobJson?.planned ? {
        add: jobJson.planned.add, refresh: jobJson.planned.refresh, skip: jobJson.planned.skip, verify_removed: jobJson.planned.verify_removed,
      } : null,
      queryStatuses: concurrentQueries,
      note: 'Dry-run planner is read-only; runs locally while HTTP queries are served. No live cron/fetch.',
    };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  const report = {
    generatedAt: new Date().toISOString(),
    durationMs: round(performance.now() - startedAt),
    environment: {
      os: `${os.type()} ${os.release()} (${os.platform()} ${os.arch()})`,
      node: process.version,
      logicalCpus: os.cpus().length,
      totalMemGB: round(os.totalmem() / 1073741824, 2),
      snapshot: {
        index_version: runtime.snapshot.index_version,
        documents: runtime.snapshot.documents,
        chunks: runtime.snapshot.chunks,
      },
      modelReady: Boolean(runtime.embedder),
    },
    coldStart: { hybridRuns: coldRuns, hybridMedian: medianCold, lexicalOnly: lexicalWorker },
    api,
    notes: [
      'Local machine only; no tests were run against the live site.',
      'Staging load test is pending explicit product-owner permission (see Phase 6 report).',
      'Cold start uses buildRuntime (loadRuntimeSnapshot + local E5 model) in a fresh process, production path.',
      'HTTP benchmark uses adaptive search concurrency gate max 4 / queue 16; 16 concurrent requests may queue.',
      'Static assets now served by Express from web/ (moved from public/ to control headers/CORS/cache).',
    ],
  };
  const outDir = path.join(ROOT, 'local-data', 'benchmark');
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, 'phase6-resource-benchmark.json'), JSON.stringify(report, null, 2) + '\n');
  if (flag('write-docs')) {
    const docsDir = path.join(ROOT, 'docs', 'phases', 'artifacts');
    await mkdir(docsDir, { recursive: true });
    await writeFile(path.join(docsDir, 'phase6-resource-benchmark.json'), JSON.stringify(report, null, 2) + '\n');
  }
  console.log(JSON.stringify({
    coldStart: { median: medianCold, lexicalOnly: { readyMs: lexicalWorker.readyMs, rssMB: lexicalWorker.rssMB, p50: lexicalWorker.warmP50Ms, p95: lexicalWorker.warmP95Ms } },
    warmSequential: api.warmSequential,
    concurrency: api.concurrency.map((c) => ({ c: c.concurrency, wallMs: c.wallMs, qps: c.throughputQps, p50: c.latencyMs.p50, p95: c.latencyMs.p95, p99: c.latencyMs.p99, statuses: c.statuses, errors: c.errorCount })),
    memory: api.memory,
    staticAssets: api.staticAssets,
    incrementalDryRunConcurrent: api.incrementalDryRunConcurrent,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
