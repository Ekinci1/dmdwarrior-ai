#!/usr/bin/env node
/**
 * Phase 9 MAD/SAD (Multiple/Single Ascending Dose) local validation.
 * Replays the exact 10-locale query set from phase9-gate9-live-search.json
 * against a local snapshot copy (never live) and validates:
 *  - correct Dictionary source for MAD and SAD queries
 *  - no MAD/SAD cross-contamination and no unrelated padding
 *  - safe excerpt rules (<=240 code points, complete sentence, verbatim chunk text)
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSnapshot } from '../../src/indexer/snapshot.js';
import { E5Embedder } from '../../src/model/embedder.js';
import { SearchEngine } from '../../src/search/engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function argv(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const snapshotDir = path.resolve(ROOT, argv('snapshot', 'local-data/index/snapshots/live-20270101T081714Z'));
const modelDir = path.resolve(ROOT, argv('model-dir', 'model-cache'));
const queryArtifact = path.resolve(ROOT, argv('queries', 'docs/phases/artifacts/phase9-gate9-live-search.json'));
const outPath = path.resolve(ROOT, argv('out', 'docs/phases/artifacts/phase9-gate9-mad-sad-full-coverage.json'));

const LOCALES = ['en', 'tr', 'zh', 'hi', 'es', 'fr', 'de', 'pt', 'ru', 'ar'];
const previous = JSON.parse(await readFile(queryArtifact, 'utf8'));
const snap = await loadSnapshot(snapshotDir);
const chunksByDoc = new Map();
for (const c of snap.chunks || []) {
  if (!chunksByDoc.has(c.document_id)) chunksByDoc.set(c.document_id, []);
  chunksByDoc.get(c.document_id).push(String(c.text ?? ''));
}
function validateExcerpt(docId, excerpt) {
  if (!excerpt) return { present: false, valid: true, reason: null };
  const cp = [...excerpt].length;
  const complete = /[.!?。！？؟।॥]["'”’»)\]]*\s*$/u.test(excerpt);
  const verbatim = (chunksByDoc.get(docId) || []).some((t) => t.includes(excerpt));
  const ok = cp <= 240 && complete && verbatim;
  return {
    present: true, valid: ok, length: cp, complete, verbatim,
    reason: ok ? null : (!complete ? 'incomplete' : (!verbatim ? 'not_verbatim' : 'too_long')),
  };
}
const embedder = new E5Embedder({ modelDir });
await embedder.load();
const engine = new SearchEngine(snap, { embedder });
await engine.search('warm up', { locale: 'en' });

async function run(query, locale) {
  const res = await engine.search(query, { locale, limit: 5 });
  const top = res.results?.[0] || null;
  return {
    query, locale, status: res.status, count: res.results?.length ?? 0,
    top: top ? {
      id: top.id, type: top.type, locale: top.locale, title: top.title, url: top.url,
      excerpt: top.excerpt || null, excerpt_check: validateExcerpt(top.id, top.excerpt || null),
    } : null,
    ids: (res.results || []).map((r) => r.id),
    urls: (res.results || []).map((r) => r.url),
    types: (res.results || []).map((r) => r.type),
  };
}

const rows = [];
const sadRows = [];
for (const locale of LOCALES) {
  const madIds = new Set([`dictionary:${locale}:multiple-ascending-dose`]);
  const sadIds = new Set([`dictionary:${locale}:single-ascending-dose`]);
  const madQueries = (previous.locales?.[locale] || []).map((r) => r.query).filter(Boolean);
  for (const query of madQueries) {
    const r = await run(query, locale);
    const topOk = r.top?.id === `dictionary:${locale}:multiple-ascending-dose`;
    const excerptPresent = Boolean(r.top?.excerpt);
    const excerptOk = excerptPresent && Boolean(r.top?.excerpt_check?.valid);
    const sadInResults = r.ids.some((id) => sadIds.has(id));
    const unrelated = r.ids.some((id) => !madIds.has(id) && !sadIds.has(id));
    rows.push({
      locale, query, ...r, topOk, excerptOk, excerptPresent, sadInResults, unrelated,
      exactOneSource: r.ids.length === 1 && topOk,
    });
  }
  const sadQuery = previous.sadIsolation?.[locale]?.query;
  if (sadQuery) {
    const r = await run(sadQuery, locale);
    const topOk = r.top?.id === `dictionary:${locale}:single-ascending-dose`;
    const madInResults = r.ids.some((id) => madIds.has(id));
    const unrelated = r.ids.some((id) => !sadIds.has(id) && !madIds.has(id));
    sadRows.push({
      locale, query: sadQuery, ...r, topOk, madInResults, unrelated,
      excerpt_check: r.top?.excerpt ? validateExcerpt(r.top.id, r.top.excerpt) : { present: false, valid: true },
    });
  }
}

const unique = (items) => [...new Set(items)];
const madQueries = rows.length;
const summary = {
  madQueries,
  madTopOk: rows.filter((r) => r.topOk).length,
  madExactOneSource: rows.filter((r) => r.exactOneSource).length,
  madExcerptPresent: rows.filter((r) => r.excerptPresent).length,
  madExcerptValid: rows.filter((r) => r.excerptOk).length,
  madNoSad: rows.filter((r) => !r.sadInResults).length,
  madNoUnrelated: rows.filter((r) => !r.unrelated).length,
  sadQueries: sadRows.length,
  sadTopNotMad: sadRows.filter((r) => r.topOk).length,
  sadNoMad: sadRows.filter((r) => !r.madInResults).length,
  sadNoUnrelated: sadRows.filter((r) => !r.unrelated).length,
  allTopOk: [...rows, ...sadRows].every((r) => r.topOk),
  allNoCrossContamination: [...rows, ...sadRows].every((r) => !r.sadInResults && !r.madInResults),
  allNoUnrelated: [...rows, ...sadRows].every((r) => !r.unrelated),
  allExcerptsValid: [...rows, ...sadRows].every((r) => !r.top?.excerpt || r.top?.excerpt_check?.valid),
};
const artifact = {
  generatedAt: new Date().toISOString(),
  scope: 'Phase 9 MAD/SAD local validation on full-coverage snapshot (no live requests/load test)',
  snapshot: snap.manifest.index_version || null,
  source_queries: path.relative(ROOT, queryArtifact).replace(/\\/g, '/'),
  previous_live_summary: previous.summary || null,
  summary,
  failures: [...rows, ...sadRows].filter((r) => !r.topOk || r.sadInResults || r.madInResults || r.unrelated),
  madRows: rows,
  sadIsolation: sadRows,
  uniqueWrongTopIds: unique(rows.filter((r) => !r.topOk).map((r) => `${r.locale}:${r.top?.id ?? r.status}`)),
};
await mkdir(path.dirname(outPath), { recursive: true });
await writeFile(outPath, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(summary, null, 2));
if (!summary.allTopOk || !summary.allNoCrossContamination || !summary.allNoUnrelated || !summary.allExcerptsValid) {
  console.log('failures:', JSON.stringify(artifact.failures.slice(0, 20), null, 2));
  process.exitCode = 1;
}
