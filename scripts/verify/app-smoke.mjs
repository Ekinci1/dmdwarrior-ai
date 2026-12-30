#!/usr/bin/env node
/**
 * Phase 4 app-integration smoke test (local runtime, no network beyond loopback).
 * Runs the real search API against the active snapshot + local model for the
 * Clinical Trials, Dictionary and Exon Tool query sets in all 10 locales, and
 * checks the public response contract (app metadata, allowed URLs, no internals).
 */
import http from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRuntime } from '../../src/server/runtime.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const GROUPS = [
  ['clinical_trial', 'exact_nct_found'],
  ['clinical_trial', 'natural_exon53_trial'],
  ['dictionary', 'natural_exon_skipping_definition'],
  ['tool', 'exact_exon_44'],
];
const flag = (name) => process.argv.includes(`--${name}`);
const QUERY_FIELDS = new Set(['status', 'locale', 'mode', 'results', 'notices', 'modelFallback']);
const RESULT_FIELDS = new Set([
  'id', 'type', 'locale', 'title', 'description', 'url', 'isLanguageFallback', 'updatedAt', 'nctIds',
  'trial', 'termName', 'relatedLinks',
]);

async function postJson(port, body) {
  const res = await fetch(`http://127.0.0.1:${port}/api/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  return { http: res.status, json, cacheControl: res.headers.get('cache-control') };
}

async function main() {
  const queries = (await readFile(path.join(ROOT, 'tests', 'retrieval', 'queries.jsonl'), 'utf8'))
    .trim().split(/\r?\n/).map((line) => JSON.parse(line));
  const selected = [];
  for (const [type, group] of GROUPS) {
    const exact = group.startsWith('exact_');
    for (const q of queries.filter((x) => x.group === group)) selected.push({ expectedType: type, exactTop: exact, ...q });
  }

  const runtime = await buildRuntime({ env: process.env, rootDir: ROOT });
  const server = await new Promise((resolve) => {
    const s = http.createServer(runtime.app).listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const checks = [];
  const results = [];
  let passed = 0;
  try {
    for (const q of selected) {
      const started = performance.now();
      const { http: status, json, cacheControl } = await postJson(port, { query: q.query, locale: q.locale, limit: 5 });
      const ms = Number((performance.now() - started).toFixed(1));
      const top = json.results?.[0] ?? null;
      const bodyKeys = Object.keys(json);
      const resultKeys = top ? Object.keys(top) : [];
      const ok = {
        http_200: status === 200,
        status_ok: json.status === 'ok',
        cache_no_store: cacheControl === 'no-store',
        query_not_echoed: !bodyKeys.includes('query'),
        public_fields_only: bodyKeys.every((k) => QUERY_FIELDS.has(k)) && resultKeys.every((k) => RESULT_FIELDS.has(k)),
        locale_matches: json.locale === q.locale && top?.locale === q.locale && top?.isLanguageFallback === false,
        top_expected: Boolean(top) && top.type === q.expectedType && (
          q.exactTop
            ? q.expected_doc_ids.includes(top.id)
            : (json.results ?? []).some((r) => q.expected_doc_ids.includes(r.id))
        ),
        url_allowed: typeof top?.url === 'string' && top.url.startsWith('https://dmdwarrior.com/'),
        within_limit: (json.results?.length ?? 0) >= 1 && (json.results?.length ?? 0) <= 5,
        unique_ids: new Set((json.results ?? []).map((r) => r.id)).size === (json.results?.length ?? 0),
        app_metadata: q.expectedType === 'clinical_trial'
          ? Boolean(top?.trial?.studyTitle && top?.trial?.sponsor && top?.trial?.status && top?.updatedAt && top?.nctIds?.length)
          : q.expectedType === 'dictionary'
            ? Boolean(top?.termName)
            : top?.type === 'tool' && Array.isArray(top?.relatedLinks) && top.relatedLinks.length > 0 && top.relatedLinks.length <= 3
              && top.relatedLinks.every((l) => typeof l.url === 'string' && l.url.startsWith('https://dmdwarrior.com/') && l.title && l.type),
      };
      const allOk = Object.values(ok).every(Boolean);
      if (allOk) passed++;
      checks.push({ query_id: q.query_id, type: q.expectedType, ok: allOk, failed: Object.entries(ok).filter(([, v]) => !v).map(([k]) => k) });
      results.push({
        query_id: q.query_id, locale: q.locale, type: q.expectedType, query: q.query,
        http: status, ms, top_type: top?.type ?? null, top_url: top?.url ?? null,
        app_metadata: {
          ...(top?.trial ? { trial: top.trial } : {}),
          ...(top?.termName ? { termName: top.termName } : {}),
          ...(top?.relatedLinks ? { relatedLinks: top.relatedLinks } : {}),
        },
        ok: allOk,
      });
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  const report = {
    generatedAt: new Date().toISOString(),
    index_version: runtime.snapshot.index_version,
    modelReady: Boolean(runtime.embedder),
    mode: runtime.embedder ? 'hybrid' : 'lexical',
    total: selected.length,
    passed,
    failed: selected.length - passed,
    byType: Object.fromEntries(GROUPS.map(([type]) => [type, {
      total: results.filter((r) => r.type === type).length,
      passed: results.filter((r) => r.type === type && r.ok).length,
    }])),
    latency_ms: {
      p50: [...results.map((r) => r.ms)].sort((a, b) => a - b)[Math.floor(results.length / 2)],
      p95: [...results.map((r) => r.ms)].sort((a, b) => a - b)[Math.floor(results.length * 0.95)],
    },
    checks,
    results,
  };
  const verifyDir = path.join(ROOT, 'local-data', 'verify');
  await mkdir(verifyDir, { recursive: true });
  await writeFile(path.join(verifyDir, 'app-smoke.json'), JSON.stringify(report, null, 2) + '\n');
  if (flag('write-docs')) {
    const docsDir = path.join(ROOT, 'docs', 'phases', 'artifacts');
    await mkdir(docsDir, { recursive: true });
    await writeFile(path.join(docsDir, 'phase4-app-smoke.json'), JSON.stringify(report, null, 2) + '\n');
  }
  console.log(JSON.stringify({ ...report, checks: undefined, results: undefined }, null, 2));
  if (passed !== selected.length) {
    console.error('Failed checks:', JSON.stringify(checks.filter((c) => !c.ok)));
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
