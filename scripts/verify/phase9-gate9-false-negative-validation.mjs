#!/usr/bin/env node
/**
 * Phase 9 false-negative validation for the 7 no_results scenarios.
 *
 * no_results is never auto-passed: each scenario is re-run on the before
 * (deployed) and after (full-coverage) local snapshots AND checked against an
 * independent source-existence scan of the published snapshot corpus.
 * Classifications: true_positive, true_negative, false_positive, false_negative,
 * insufficient_indexed_coverage, ambiguous_regulatory_context.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSnapshot } from '../../src/indexer/snapshot.js';
import { E5Embedder } from '../../src/model/embedder.js';
import { SearchEngine } from '../../src/search/engine.js';
import { analyzeQueryContext, evaluateDocumentContext } from '../../src/search/context-match.js';
import { buildDrugAliasIndex, textMentionsAnyAlias } from '../../src/search/drug-aliases.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function argv(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const beforeDir = path.resolve(ROOT, argv('before-snapshot', 'local-data/index/snapshots/live-20270101T081714Z'));
const afterDir = path.resolve(ROOT, argv('after-snapshot', 'local-data/index/snapshots/full-coverage-v1'));
const modelDir = path.resolve(ROOT, argv('model-dir', 'model-cache'));
const outPath = path.resolve(ROOT, argv('out', 'docs/phases/artifacts/phase9-gate9-false-negative-validation.json'));

const TARGET_ARTICLE = 'article:en:what-is-agamree-vamorolone-what-is-agamree-used-for';
const SCENARIOS = [
  {
    id: 'agamree_ema_approval',
    query: 'AGAMREE EMA approval',
    expected_after_status: 'ok',
    expected_after_source: TARGET_ARTICLE,
    source_exists: true,
    before_classification: 'insufficient_indexed_coverage',
    rationale: 'The target article contains an explicit multi-agency authorization sentence (FDA, EMA, MHRA, NMPA) and an EMA-labeled approval sentence in the article tail beyond the old maxChunks:5 truncation; old context matching also rejected coordinated agency lists and only inspected the first matching sentence. After full coverage and coordinated-list clause matching the verified source is returned with a verbatim EMA-labeled excerpt.',
  },
  {
    id: 'agamree_mhra_approval',
    query: 'AGAMREE MHRA approval',
    expected_after_status: 'ok',
    expected_after_source: TARGET_ARTICLE,
    source_exists: true,
    before_classification: 'insufficient_indexed_coverage',
    rationale: 'Same target article explicit coordinated authorization sentence names MHRA in the truncated tail; the sentence exceeds 240 code points so the source is returned with a safe null excerpt when no shorter MHRA-specific sentence exists.',
  },
  {
    id: 'agamree_pmda_approval',
    query: 'AGAMREE PMDA approval',
    expected_after_status: 'no_results',
    expected_after_source: null,
    source_exists: false,
    before_classification: 'true_negative',
    rationale: 'Independent source scan across the whole published corpus finds no AGAMREE/vamorolone document containing PMDA or an agency decision by PMDA.',
  },
  {
    id: 'agamree_safety_alert',
    query: 'AGAMREE safety alert',
    expected_after_status: 'no_results',
    expected_after_source: null,
    source_exists: false,
    before_classification: 'true_negative',
    rationale: 'No AGAMREE/vamorolone safety alert, warning, recall or drug-safety update publication exists; generic side-effect/precaution text is classified as generic safety, not a safety alert.',
  },
  {
    id: 'agamree_reimbursement_france',
    query: 'AGAMREE reimbursement France',
    expected_after_status: 'no_results',
    expected_after_source: null,
    source_exists: false,
    before_classification: 'true_negative',
    rationale: 'AGAMREE reimbursement publications cover Spain, Germany and INESSS rejection etc.; no France reimbursement decision exists in the corpus.',
  },
  {
    id: 'duvyzat_reimbursement',
    query: 'DUVYZAT reimbursement',
    expected_after_status: 'no_results',
    expected_after_source: null,
    source_exists: false,
    before_classification: 'true_negative',
    rationale: 'No DUVYZAT/givinostat reimbursement decision article exists; pricing/reimbursement words only appear as future-tense procedural text after marketing authorization.',
  },
  {
    id: 'duvyzat_orphan_designation',
    query: 'DUVYZAT orphan designation',
    expected_after_status: 'ok',
    expected_after_source: 'dictionary:en:orphan-drug-designation',
    source_exists: true,
    before_classification: 'insufficient_indexed_coverage',
    rationale: 'Full-coverage audit exposed the tail of the published Dictionary term page Orphan Drug Designation: "The FDA granted givinostat orphan designation for Duchenne and Becker muscular dystrophies on April 12, 2013." The old index truncated that example, so the prior no_results was caused by insufficient indexed coverage; after full coverage and chunk-only context confirmation the verified Dictionary source and verbatim excerpt are returned.',
  },
];

async function runSnapshotQueries(snapshotDir, embedder, queries) {
  const snap = await loadSnapshot(snapshotDir, { includeExcerpts: true });
  const chunksByDoc = new Map();
  for (const c of snap.chunks || []) {
    if (!chunksByDoc.has(c.document_id)) chunksByDoc.set(c.document_id, []);
    chunksByDoc.get(c.document_id).push(String(c.text ?? ''));
  }
  const engine = new SearchEngine(snap, { embedder });
  const results = {};
  for (const query of queries) {
    const res = await engine.search(query, { locale: 'en', limit: 5 });
    const top = res.results?.[0] || null;
    let excerptCheck = { present: false, valid: true };
    if (top?.excerpt) {
      const cp = [...top.excerpt].length;
      const complete = /[.!?。！？؟।॥]["'”’»)\]]*\s*$/u.test(top.excerpt);
      const verbatim = (chunksByDoc.get(top.id) || []).some((t) => t.includes(top.excerpt));
      excerptCheck = { present: true, valid: cp <= 240 && complete && verbatim, length: cp, complete, verbatim };
    }
    results[query] = {
      status: res.status,
      top: top ? { id: top.id, type: top.type, title: top.title, excerpt: top.excerpt || null, excerpt_check: excerptCheck } : null,
      ids: (res.results || []).map((r) => r.id),
    };
  }
  return { snap, chunksByDoc, results };
}

const embedder = new E5Embedder({ modelDir });
await embedder.load();

const before = await runSnapshotQueries(beforeDir, embedder, SCENARIOS.map((s) => s.query));
const after = await runSnapshotQueries(afterDir, embedder, SCENARIOS.map((s) => s.query));

// ---- Independent source-existence scan over the full published snapshot ----
// Build verified alias sets from published Dictionary metadata (no hardcoding).
// The English Dictionary index entry already unions published translation-group
// term names from all locales, so it contains the verified brand/generic aliases.
const aliasIndex = buildDrugAliasIndex({
  documents: after.snap.documents,
  locale: 'en',
  textsByDoc: after.chunksByDoc,
});
const aliasSetForQuery = (query) => {
  const out = new Set();
  const lower = query.toLowerCase();
  for (const entry of aliasIndex.entries || []) {
    const hit = (entry.aliases || []).some((a) => lower.includes(String(a).toLowerCase()));
    if (!hit) continue;
    for (const a of entry.aliases || []) out.add(a);
  }
  return [...out];
};

const enDocs = after.snap.documents.filter((d) => d.locale === 'en' && d.status === 'published');
const sourceScans = {};
for (const scenario of SCENARIOS) {
  const queryContext = analyzeQueryContext(scenario.query, 'en');
  const aliases = aliasSetForQuery(scenario.query);
  const matchedIds = [];
  let candidateDocs = 0;
  for (const doc of enDocs) {
    const chunks = after.chunksByDoc.get(doc.document_id) || [];
    const primary = `${doc.title || ''}\n${doc.description || ''}`;
    const anyMention = textMentionsAnyAlias(primary, aliases, 'en', { tokenFallback: true })
      || chunks.some((chunk) => textMentionsAnyAlias(chunk, aliases, 'en', { tokenFallback: true }));
    if (!anyMention) continue;
    candidateDocs++;
    const res = evaluateDocumentContext({
      doc, chunkTexts: chunks, queryContext, aliases, drugGroupIds: [], locale: 'en',
    });
    if (res.ok) {
      matchedIds.push({ document_id: doc.document_id, source_type: doc.source_type, classes: res.evidence?.matched_classes || [] });
    }
  }
  sourceScans[scenario.query] = {
    aliases_checked: aliases.length,
    candidate_docs_with_drug_mention: candidateDocs,
    context_matching_docs: matchedIds.length,
    matched_document_ids: matchedIds.map((m) => m.document_id),
    matched_documents: matchedIds.slice(0, 10),
  };
}

const rows = SCENARIOS.map((scenario) => {
  const beforeRes = before.results[scenario.query];
  const afterRes = after.results[scenario.query];
  const scan = sourceScans[scenario.query];
  const sourceExists = scan.context_matching_docs > 0;
  let afterClassification;
  if (afterRes.status === 'ok') {
    if (sourceExists && (!scenario.expected_after_source || afterRes.top?.id === scenario.expected_after_source)) {
      afterClassification = 'true_positive';
    } else if (!sourceExists) {
      afterClassification = 'false_positive';
    } else {
      afterClassification = 'false_positive';
    }
  } else if (afterRes.status === 'no_results') {
    afterClassification = sourceExists ? 'false_negative' : 'true_negative';
  } else {
    afterClassification = 'ambiguous_regulatory_context';
  }
  const beforeStatusExpected = scenario.source_exists ? 'ok' : 'no_results';
  const beforeOutcome = beforeRes.status === beforeStatusExpected
    ? (scenario.source_exists ? 'true_positive' : 'true_negative')
    : (beforeRes.status === 'no_results' && scenario.source_exists ? 'insufficient_indexed_coverage' : beforeRes.status);
  const pass = afterClassification === (scenario.source_exists ? 'true_positive' : 'true_negative')
    && afterRes.status === scenario.expected_after_status
    && (!scenario.expected_after_source || afterRes.top?.id === scenario.expected_after_source)
    && sourceExists === scenario.source_exists
    && (!afterRes.top || !afterRes.top.excerpt || afterRes.top.excerpt_check.valid);
  return {
    id: scenario.id,
    query: scenario.query,
    expected_after_status: scenario.expected_after_status,
    expected_after_source: scenario.expected_after_source,
    source_exists_by_scan: sourceExists,
    source_scan: scan,
    before: { ...beforeRes, classification: beforeOutcome },
    after: { ...afterRes, classification: afterClassification },
    rationale: scenario.rationale,
    pass,
  };
});

const countBy = (key, field) => {
  const counts = {};
  for (const row of rows) {
    const value = row[key][field];
    counts[value] = (counts[value] || 0) + 1;
  }
  return counts;
};
const summary = {
  scenarios: rows.length,
  passed: rows.filter((r) => r.pass).length,
  failed: rows.filter((r) => !r.pass).length,
  before_status: Object.fromEntries(rows.map((r) => [r.id, r.before.status])),
  after_status: Object.fromEntries(rows.map((r) => [r.id, r.after.status])),
  before_classifications: countBy('before', 'classification'),
  after_classifications: countBy('after', 'classification'),
  true_positive: rows.filter((r) => r.after.classification === 'true_positive').length,
  true_negative: rows.filter((r) => r.after.classification === 'true_negative').length,
  false_positive: rows.filter((r) => r.after.classification === 'false_positive').length,
  false_negative: rows.filter((r) => r.after.classification === 'false_negative').length,
  insufficient_indexed_coverage_before: rows.filter((r) => r.before.classification === 'insufficient_indexed_coverage').length,
  ambiguous_regulatory_context: rows.filter((r) => r.after.classification === 'ambiguous_regulatory_context').length,
};
const artifact = {
  generatedAt: new Date().toISOString(),
  scope: 'Phase 9 false-negative validation: before (deployed snapshot) vs after (full-coverage snapshot) + independent source-existence scan; local only',
  snapshots: {
    before: before.snap.manifest.index_version || beforeDir,
    after: after.snap.manifest.index_version || afterDir,
  },
  policy: {
    no_results_is_not_auto_pass: true,
    source_existence_scan: 'All en published documents mentioning a verified drug alias are evaluated with the documented context matcher; a true negative requires zero context-matching sources.',
    classification_legend: [
      'true_positive: required source exists and is returned with correct context',
      'true_negative: no valid source exists and no_results is returned',
      'false_positive: result returned although no valid source exists / wrong context',
      'false_negative: valid source exists but no_results is returned',
      'insufficient_indexed_coverage: source exists in published HTML but was missing from indexed chunks (e.g., tail truncation)',
      'ambiguous_regulatory_context: conflicting/undetermined agency-action context',
    ],
  },
  summary,
  failures: rows.filter((r) => !r.pass),
  scenarios: rows,
};
await mkdir(path.dirname(outPath), { recursive: true });
await writeFile(outPath, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({
  summary,
  after_top: Object.fromEntries(rows.map((r) => [r.id, { status: r.after.status, top: r.after.top?.id || null }])),
}, null, 2));
if (summary.failed > 0) {
  console.log(JSON.stringify(artifact.failures.slice(0, 10), null, 2));
  process.exitCode = 1;
}
