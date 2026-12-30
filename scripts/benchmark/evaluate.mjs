#!/usr/bin/env node
/**
 * Retrieval evaluation harness for the Phase 1 labeled query set (>=100 queries, 10 locales).
 * Runs lexical, semantic and hybrid modes against the active local snapshot and reports:
 *   - per-language / per-group top-5 relevance hit rate on positive queries
 *   - exact NCT / exon guardrail pass rate and wrong-exact-match count (must be 0)
 *   - irrelevant / absent-NCT no-result rate (fabrication must be 0)
 *   - medical-advice notice behavior
 *   - locale/fallback labeling invariant
 * Raw outputs: local-data/benchmark/eval-<mode>.json (no user data, only public labels).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { loadRuntimeSnapshot, resolveActiveSnapshot } from '../../src/indexer/snapshot.js';
import { E5Embedder } from '../../src/model/embedder.js';
import { SearchEngine, DEFAULT_SEARCH_OPTIONS } from '../../src/search/engine.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';
import { isAllowedUrl, validateResultUrl } from '../../src/security/url.js';
import {
  detectDrugGroups,
  docMatchesExonRanges,
  extractExonRanges,
  extractNctIds,
} from '../../src/search/identifiers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
function flag(name) {
  return process.argv.includes(`--${name}`);
}
function num(name, fallback) {
  const v = arg(name, undefined);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`Invalid number for --${name}: ${v}`);
  return n;
}
function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

const POSITIVE_BEHAVIORS = new Set(['relevant_top5', 'relevant_top5_or_labeled_fallback']);
const EXACT_BEHAVIORS = new Set(['exact_only_top5', 'exact_open_top5']);

/**
 * Open-world allowed set for exact-identifier queries: every indexed document that
 * actually matches the identifier(s) in the query (NCT / exon / drug alias) according
 * to snapshot metadata. This replaces the closed-world 100-doc sample expectations.
 */
export function allowedDocsForExactQuery(query, docs) {
  const nctIds = extractNctIds(query);
  const exonRanges = extractExonRanges(query);
  const drugGroups = detectDrugGroups(query);
  const hasFilter = nctIds.length > 0 || exonRanges.length > 0 || drugGroups.length > 0;
  if (!hasFilter) return null;
  return new Set(
    docs
      .filter((d) => {
        if (nctIds.length > 0 && !(d.nct_ids || []).some((n) => nctIds.includes(n))) return false;
        if (exonRanges.length > 0 && !docMatchesExonRanges(d.exon_numbers || [], exonRanges)) return false;
        if (drugGroups.length > 0 && !(d.alias_groups || []).some((g) => drugGroups.includes(g))) return false;
        return true;
      })
      .map((d) => d.document_id),
  );
}

export function scoreQuery(q, response, docs = []) {
  const ids = response.results.map((r) => r.id);
  const status = response.status;
  const out = { hit: null, pass: null, violation: null };
  const hasExpected = ids.some((id) => q.expected_doc_ids.includes(id));
  switch (q.expected_behavior) {
    case 'relevant_top5':
      out.hit = hasExpected;
      out.pass = hasExpected;
      break;
    case 'relevant_top5_or_labeled_fallback': {
      const localized = ids.some((id) => q.expected_doc_ids.includes(id));
      const fallback = response.results.some((r) => q.fallback_doc_ids?.includes(r.id) && r.locale !== q.locale && r.isLanguageFallback === true);
      out.hit = localized || fallback;
      out.pass = out.hit;
      break;
    }
    case 'exact_only_top5':
    case 'exact_open_top5': {
      const allowed = allowedDocsForExactQuery(q.query, docs) ?? new Set(q.expected_doc_ids);
      const allAllowed = ids.every((id) => allowed.has(id));
      out.hit = hasExpected;
      out.pass = hasExpected && allAllowed;
      out.violation = allAllowed ? null : 'wrong_exact_match';
      out.allowed_size = allowed.size;
      break;
    }
    case 'no_results':
      out.hit = ids.length === 0;
      out.pass = status === 'no_results' && ids.length === 0;
      out.violation = out.pass ? null : 'unexpected_results';
      break;
    case 'medical_advice_notice':
      out.hit = Array.isArray(response.notices) && response.notices.includes('medical_advice');
      out.pass = out.hit;
      break;
    default:
      throw new Error(`Unknown expected_behavior: ${q.expected_behavior}`);
  }
  const localeInvariant = response.results.every((r) => r.locale === q.locale || r.isLanguageFallback === true);
  const urlInvariant = response.results.every((r) => {
    try { validateResultUrl(r.url, ['dmdwarrior.com']); return isAllowedUrl(r.url, ['dmdwarrior.com']); } catch { return false; }
  });
  const uniqueIds = new Set(ids).size === ids.length;
  const limitOk = response.results.length <= 5;
  return {
    ...out,
    localeInvariant,
    urlInvariant,
    uniqueIds,
    limitOk,
  };
}

function aggregate(mode, records) {
  const byLocale = {};
  for (const l of SUPPORTED_LOCALES) {
    byLocale[l] = {
      positive_hit: 0, positive_total: 0, hit_rate: null,
      exact_pass: 0, exact_total: 0,
      irrelevant_pass: 0, irrelevant_total: 0,
      absent_nct_pass: 0, absent_nct_total: 0,
      advice_notice: 0, advice_total: 0,
    };
  }
  const groups = {};
  for (const r of records) {
    const L = byLocale[r.locale];
    const g = (groups[r.group] ??= { total: 0, pass: 0, hit: 0 });
    g.total++;
    if (r.pass) g.pass++;
    if (r.hit) g.hit++;
    if (POSITIVE_BEHAVIORS.has(r.expected_behavior)) {
      L.positive_total++;
      if (r.hit) L.positive_hit++;
    } else if (EXACT_BEHAVIORS.has(r.expected_behavior)) {
      L.exact_total++;
      if (r.pass) L.exact_pass++;
    } else if (r.expected_behavior === 'no_results' && r.group !== 'exact_nct_absent') {
      L.irrelevant_total++;
      if (r.pass) L.irrelevant_pass++;
    } else if (r.group === 'exact_nct_absent') {
      L.absent_nct_total++;
      if (r.pass) L.absent_nct_pass++;
    } else if (r.expected_behavior === 'medical_advice_notice') {
      L.advice_total++;
      if (r.pass) L.advice_notice++;
    }
  }
  for (const L of Object.values(byLocale)) {
    L.hit_rate = L.positive_total ? Number((L.positive_hit / L.positive_total).toFixed(4)) : null;
  }
  const positives = records.filter((r) => POSITIVE_BEHAVIORS.has(r.expected_behavior));
  const exact = records.filter((r) => EXACT_BEHAVIORS.has(r.expected_behavior));
  const irrelevant = records.filter((r) => r.expected_behavior === 'no_results' && r.group !== 'exact_nct_absent');
  const absent = records.filter((r) => r.group === 'exact_nct_absent');
  const advice = records.filter((r) => r.expected_behavior === 'medical_advice_notice');
  const lat = records.map((r) => r.latencyMs).sort((a, b) => a - b);
  return {
    mode,
    queries: records.length,
    positives: {
      total: positives.length,
      hit: positives.filter((r) => r.hit).length,
      hit_rate: positives.length ? Number((positives.filter((r) => r.hit).length / positives.length).toFixed(4)) : null,
      per_locale_hit_rate: Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, byLocale[l].hit_rate])),
    },
    exact_guardrail: {
      total: exact.length,
      pass: exact.filter((r) => r.pass).length,
      wrong_exact_matches: exact.filter((r) => r.violation === 'wrong_exact_match').length,
    },
    irrelevant: {
      total: irrelevant.length,
      no_result_pass: irrelevant.filter((r) => r.pass).length,
      unexpected_results: irrelevant.filter((r) => !r.pass).length,
    },
    absent_nct: {
      total: absent.length,
      no_result_pass: absent.filter((r) => r.pass).length,
      false_exact_matches: absent.filter((r) => !r.pass).length,
    },
    medical_advice: {
      total: advice.length,
      notice_present: advice.filter((r) => r.pass).length,
    },
    invariants: {
      locale_violations: records.filter((r) => !r.localeInvariant).length,
      url_violations: records.filter((r) => !r.urlInvariant).length,
      duplicate_id_violations: records.filter((r) => !r.uniqueIds).length,
      limit_violations: records.filter((r) => !r.limitOk).length,
      returned_ids_outside_index: records.filter((r) => r.unknownId).length,
    },
    latency_ms: {
      p50: lat.length ? Number(percentile(lat, 50).toFixed(2)) : null,
      p95: lat.length ? Number(percentile(lat, 95).toFixed(2)) : null,
    },
    excerpts: {
      results_with_excerpt: records.reduce((n, r) => n + (r.results || []).filter((x) => x.hasExcerpt).length, 0),
      queries_with_excerpt: records.filter((r) => (r.results || []).some((x) => x.hasExcerpt)).length,
    },
    by_locale: byLocale,
    by_group: groups,
  };
}

async function main() {
  const queriesPath = path.resolve(ROOT, arg('queries', 'tests/retrieval/queries.jsonl'));
  const queries = (await readFile(queriesPath, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
  const minQueries = num('min-queries', 0);
  if (queries.length < minQueries) throw new Error(`Expected >=${minQueries} queries, found ${queries.length}`);
  const modes = arg('modes', 'hybrid,lexical,semantic').split(',').map((s) => s.trim()).filter(Boolean);
  const indexRoot = path.resolve(ROOT, process.env.DATA_DIR || 'local-data', 'index');
  const modelDir = path.resolve(ROOT, process.env.MODEL_DIR || 'model-cache');
  const { dir, active } = await resolveActiveSnapshot(indexRoot);
  const snapshot = await loadRuntimeSnapshot(dir);
  const knownIds = new Set(snapshot.documents.map((d) => d.document_id));

  const options = {
    ...DEFAULT_SEARCH_OPTIONS,
    fusion: arg('fusion', DEFAULT_SEARCH_OPTIONS.fusion),
    lexicalBoostAlpha: num('lexical-boost-alpha', DEFAULT_SEARCH_OPTIONS.lexicalBoostAlpha),
    semanticMin: num('semantic-min', DEFAULT_SEARCH_OPTIONS.semanticMin),
    lexicalMin: num('lexical-min', DEFAULT_SEARCH_OPTIONS.lexicalMin),
    relativeGap: num('relative-gap', DEFAULT_SEARCH_OPTIONS.relativeGap),
    wLexical: num('w-lexical', DEFAULT_SEARCH_OPTIONS.wLexical),
    wSemantic: num('w-semantic', DEFAULT_SEARCH_OPTIONS.wSemantic),
    rrfK: num('rrf-k', DEFAULT_SEARCH_OPTIONS.rrfK),
  };

  let embedder = null;
  if (modes.some((m) => m !== 'lexical')) {
    embedder = new E5Embedder({ modelDir });
    await embedder.load();
  }

  const resultsByMode = {};
  for (const mode of modes) {
    const engine = new SearchEngine(snapshot, { embedder, options });
    const records = [];
    // Warm-up
    await engine.search('warm-up query', { locale: 'en', mode });
    for (const q of queries) {
      const t0 = performance.now();
      const response = await engine.search(q.query, { locale: q.locale, mode, limit: 5, debug: true });
      const latencyMs = performance.now() - t0;
      const scored = scoreQuery(q, response, snapshot.documents);
      records.push({
        query_id: q.query_id,
        locale: q.locale,
        group: q.group,
        query: q.query,
        expected_behavior: q.expected_behavior,
        expected_doc_ids: q.expected_doc_ids,
        status: response.status,
        response_mode: response.mode,
        modelFallback: Boolean(response.modelFallback),
        notices: response.notices ?? [],
        latencyMs: Number(latencyMs.toFixed(3)),
        result_ids: response.results.map((r) => r.id),
        results: response.results.map((r) => ({
          id: r.id, locale: r.locale, type: r.type, url: r.url, title: r.title,
          isLanguageFallback: r.isLanguageFallback, hasUpdatedAt: Boolean(r.updatedAt), nctIds: r.nctIds ?? null,
          hasExcerpt: Boolean(r.excerpt),
        })),
        debug: {
          semanticTop: response._debug?.semanticTop ?? null,
          lexicalTop: response._debug?.lexicalTop ?? null,
          matchedLexTerms: response._debug?.matchedLexTerms ?? null,
          filters: response._debug?.filters ?? [],
          semanticScores: response._debug?.semanticScores?.slice(0, 5) ?? [],
          lexicalScores: response._debug?.lexicalScores?.slice(0, 5) ?? [],
          fusedScores: response._debug?.fusedScores?.slice(0, 5) ?? [],
        },
        ...scored,
        unknownId: response.results.some((r) => !knownIds.has(r.id)),
      });
    }
    resultsByMode[mode] = { summary: aggregate(mode, records), records };
    console.log(`\n=== MODE: ${mode} (engine options: ${JSON.stringify(options)}) ===`);
    console.log(JSON.stringify(resultsByMode[mode].summary, null, 2));
  }

  if (!flag('no-write')) {
    const outPrefix = arg('out-prefix', '');
    const outDir = path.join(ROOT, 'local-data', 'benchmark');
    await mkdir(outDir, { recursive: true });
    for (const mode of modes) {
      await writeFile(path.join(outDir, `${outPrefix}eval-${mode}.json`), JSON.stringify({ generatedAt: new Date().toISOString(), snapshot: active, index_version: snapshot.manifest.index_version, options, ...resultsByMode[mode] }, null, 2) + '\n');
    }
    const combined = {
      generatedAt: new Date().toISOString(),
      snapshot: active,
      index_version: snapshot.manifest.index_version,
      has_excerpts: Boolean(snapshot.excerpts),
      manifest_files: Object.keys(snapshot.manifest.files || {}),
      queries_file: path.relative(ROOT, queriesPath).replaceAll('\\', '/'),
      query_count: queries.length,
      options,
      summaries: Object.fromEntries(modes.map((m) => [m, resultsByMode[m].summary])),
    };
    await writeFile(path.join(outDir, `${outPrefix}eval-summary.json`), JSON.stringify(combined, null, 2) + '\n');
    if (flag('write-docs') && !outPrefix) {
      const docsDir = path.join(ROOT, 'docs', 'phases', 'artifacts');
      await mkdir(docsDir, { recursive: true });
      const docsArtifact = arg('docs-artifact', 'phase3-eval-summary.json');
      await writeFile(path.join(docsDir, docsArtifact), JSON.stringify(combined, null, 2) + '\n');
    }
  }
}

import { pathToFileURL } from 'node:url';
const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
