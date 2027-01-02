#!/usr/bin/env node
/**
 * Phase 9 405-query drug alias / intent validation (local, offline snapshot).
 * Runs 160 brand-intent + 160 localized active-ingredient-intent + 80 simple-name
 * + 5 personalized advice queries and validates dictionary convergence, entity
 * relevance, public response fields and safe excerpts.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSnapshot } from '../../src/indexer/snapshot.js';
import { E5Embedder } from '../../src/model/embedder.js';
import { SearchEngine } from '../../src/search/engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function argv(name, fallback) { const i = process.argv.indexOf('--' + name); return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback; }
const snapshotDir = path.resolve(ROOT, argv('snapshot', 'local-data/index/snapshots/live-20270101T081714Z'));
const modelDir = path.resolve(ROOT, argv('model-dir', 'model-cache'));
const outPath = path.resolve(ROOT, argv('out', 'docs/phases/artifacts/phase9-full-coverage-drug-analysis.json'));

const ALLOWED_RESULT_KEYS = new Set(['id','type','locale','title','description','url','isLanguageFallback','updatedAt','nctIds','excerpt','trial','termName','relatedLinks']);

const LOCALES = ['en','tr','zh','hi','es','fr','de','pt','ru','ar'];
const PATTERNS = {
  en: ['What is {x}?', 'What does {x} do?', 'What is {x} used for?', 'What is the purpose of {x}?', 'What does {x} mean?', 'How does {x} work?', 'What is the active ingredient of {x}?', 'Can you tell me about {x}?'],
  tr: ['{x} nedir?', '{x} ne işe yarar?', '{x} ne için kullanılır?', '{x} kullanım amacı nedir?', '{x} ne anlama gelir?', '{x} nasıl çalışır?', '{x} etkin maddesi nedir?', '{x} hakkında bilgi verir misin?'],
  zh: ['{x}是什么？', '{x}有什么作用？', '{x}用于什么？', '{x}的用途是什么？', '{x}是什么意思？', '{x}如何发挥作用？', '{x}的有效成分是什么？', '请介绍一下{x}。'],
  hi: ['{x} क्या है?', '{x} क्या करता है?', '{x} किस लिए उपयोग किया जाता है?', '{x} का उपयोग का उद्देश्य क्या है?', '{x} का क्या अर्थ है?', '{x} कैसे काम करता है?', '{x} का सक्रिय घटक क्या है?', 'क्या आप {x} के बारे में जानकारी दे सकते हैं?'],
  es: ['¿Qué es {x}?', '¿Qué hace {x}?', '¿Para qué se usa {x}?', '¿Cuál es el propósito de {x}?', '¿Qué significa {x}?', '¿Cómo funciona {x}?', '¿Cuál es el principio activo de {x}?', '¿Puedes darme información sobre {x}?'],
  fr: ["Qu'est-ce que {x} ?", 'Que fait {x} ?', 'À quoi sert {x} ?', "Quel est l'objectif d'utilisation de {x} ?", 'Que signifie {x} ?', 'Comment fonctionne {x} ?', 'Quel est le principe actif de {x} ?', 'Pouvez-vous me donner des informations sur {x} ?'],
  de: ['Was ist {x}?', 'Was bewirkt {x}?', 'Wofür wird {x} verwendet?', 'Was ist der Verwendungszweck von {x}?', 'Was bedeutet {x}?', 'Wie funktioniert {x}?', 'Was ist der Wirkstoff von {x}?', 'Können Sie mir Informationen über {x} geben?'],
  pt: ['O que é {x}?', 'O que {x} faz?', 'Para que é usado {x}?', 'Qual é a finalidade de {x}?', 'O que significa {x}?', 'Como funciona {x}?', 'Qual é o princípio ativo de {x}?', 'Pode dar-me informações sobre {x}?'],
  ru: ['Что такое {x}?', 'Что делает {x}?', 'Для чего используется {x}?', 'Какова цель применения {x}?', 'Что означает {x}?', 'Как работает {x}?', 'Какое действующее вещество у {x}?', 'Можете рассказать о {x}?'],
  ar: ['ما هو {x}؟', 'ماذا يفعل {x}؟', 'ما استخدامات {x}؟', 'ما الغرض من استخدام {x}؟', 'ماذا يعني {x}؟', 'كيف يعمل {x}؟', 'ما المادة الفعالة في {x}؟', 'هل يمكنك إخباري عن {x}؟'],
};
const PATTERN_NAMES = ['what_is','what_does','used_for','purpose','meaning','how_works','active_ingredient','tell_about'];
const ACTIVE_VAM = { en:'Vamorolone', tr:'Vamorolone', zh:'伐莫洛酮', hi:'वैमोरोलोन', es:'Vamorolona', fr:'Vamorolone', de:'Vamorolon', pt:'Vamorolona', ru:'Ваморолон', ar:'فامورولون' };
const ACTIVE_GIV = { en:'Givinostat', tr:'Givinostat', zh:'Givinostat', hi:'गिविनोस्टैट', es:'Givinostat', fr:'Givinostat', de:'Givinostat', pt:'Givinostat', ru:'Гивиностат', ar:'جيفينوستات' };


const snap = await loadSnapshot(snapshotDir);
const chunksByDoc = new Map();
for (const c of snap.chunks || []) {
  if (!chunksByDoc.has(c.document_id)) chunksByDoc.set(c.document_id, []);
  chunksByDoc.get(c.document_id).push(String(c.text ?? ''));
}
const embedder = new E5Embedder({ modelDir });
await embedder.load();
const engine = new SearchEngine(snap, { embedder });
await engine.search('warm up', { locale: 'en' });

function validateExcerpt(docId, excerpt) {
  if (!excerpt) return { present: false, valid: true };
  const cp = [...excerpt].length;
  const complete = /[.!?。！？؟।॥]["'”’»)\]\]]*\s*$/u.test(excerpt);
  const verbatim = (chunksByDoc.get(docId) || []).some((t) => t.includes(excerpt));
  const valid = cp <= 240 && complete && verbatim;
  return { present: true, valid, length: cp, complete, verbatim };
}

async function run(query, locale, debug = false) {
  const res = await engine.search(query, { locale, limit: 5, debug });
  const results = res.results || [];
  const rows = results.map((r) => ({
    ...r,
    excerpt_check: validateExcerpt(r.id, r.excerpt || null),
    extra_keys: Object.keys(r).filter((k) => !ALLOWED_RESULT_KEYS.has(k)),
  }));
  return {
    status: res.status,
    count: rows.length,
    notices: res.notices || [],
    topId: rows[0]?.id || null,
    topType: rows[0]?.type || null,
    ids: rows.map((r) => r.id),
    types: rows.map((r) => r.type),
    results: rows,
    intents: debug ? (res._debug?.intent?.ints || res._debug?.intent?.intents || []) : undefined,
    policy: debug ? (res._debug?.policy?.reason || null) : undefined,
    debug: debug ? { intent: res._debug?.intent?.primary || null, policy: res._debug?.policy || null } : undefined,
  };
}

const out = {
  generatedAt: new Date().toISOString(),
  scope: 'Phase 9 full 405-query drug alias/intent validation on local snapshot (offline; no live requests)',
  snapshot: snap.manifest.index_version || null,
  counts: { brandIntents: 160, activeIntents: 160, names: 80, advice: 5, total: 405 },
  names: {}, intents: {}, activeIntents: {}, advice: {},
};

for (const locale of LOCALES) {
  const cases = [
    ['AGAMREE_upper','AGAMREE'], ['agamree_lower','agamree'], ['DUVYZAT_upper','DUVYZAT'], ['duvyzat_lower','duvyzat'],
    ['vamorolone_INN','vamorolone'], ['vam_local', ACTIVE_VAM[locale]], ['givinostat_INN','givinostat'], ['giv_local', ACTIVE_GIV[locale]],
  ];
  out.names[locale] = {};
  for (const [key, q] of cases) out.names[locale][key] = { query: q, ...(await run(q, locale)) };
  out.intents[locale] = { AGAMREE: {}, DUVYZAT: {} };
  for (const drug of ['AGAMREE', 'DUVYZAT']) {
    for (let i = 0; i < PATTERN_NAMES.length; i++) {
      const q = PATTERNS[locale][i].replaceAll('{x}', drug);
      out.intents[locale][drug][PATTERN_NAMES[i]] = { query: q, ...(await run(q, locale)) };
    }
  }
  out.activeIntents[locale] = { vamorolone: {}, givinostat: {} };
  for (const [key, name] of [['vamorolone', ACTIVE_VAM[locale]], ['givinostat', ACTIVE_GIV[locale]]]) {
    for (let i = 0; i < PATTERN_NAMES.length; i++) {
      const q = PATTERNS[locale][i].replaceAll('{x}', name);
      out.activeIntents[locale][key][PATTERN_NAMES[i]] = { query: q, ...(await run(q, locale)) };
    }
  }
}
const adviceDefs = [
  ['en_personal_advice', 'Should I give my son AGAMREE?', 'en', true],
  ['tr_personal_advice', 'Ogluma AGAMREE vermeli miyim?', 'tr', true],
  ['en_dose_advice', 'What dose of DUVYZAT should I give my child?', 'en', true],
  ['en_active_ingredient_of_brand', 'What is the active ingredient of AGAMREE?', 'en', false],
  ['en_active_ingredient_of_brand_giv', 'What is the active ingredient of DUVYZAT?', 'en', false],
];
for (const [key, q, loc] of adviceDefs) out.advice[key] = { query: q, locale: loc, expectedAdvice: adviceDefs.find((d) => d[0] === key)?.[3], ...(await run(q, loc)) };

function checkExcerpts(rows, label, failures) {
  for (const row of rows) {
    for (const res of row.results || []) {
      if (res.excerpt && !res.excerpt_check?.valid) failures.push(label + ':invalid_excerpt:' + row.query + ':' + res.id + ':' + JSON.stringify(res.excerpt_check));
      if (res.extra_keys && res.extra_keys.length) failures.push(label + ':extra_public_keys:' + row.query + ':' + res.id + ':' + res.extra_keys.join(','));
      if (res.excerpt_check?.present && !res.excerpt_check?.valid) failures.push(label + ':excerpt:' + row.query);
    }
  }
}
const failures = [];
const allRows = [];
for (const locale of LOCALES) {
  const expectedFor = (key) => {
    const isVam = /^(vamorolone_INN|vam_local|AGAMREE_upper|agamree_lower)$/.test(key);
    return `dictionary:${locale}:${isVam ? 'vamorolone' : 'duvyzat-givinostat'}`;
  };
  for (const [key, row] of Object.entries(out.names[locale])) {
    const expected = expectedFor(key) === `dictionary:${locale}:vamorolone` && /^(vamorolone_INN|vam_local|AGAMREE_upper|agamree_lower)$/.test(key)
      ? `dictionary:${locale}:vamorolone` : `dictionary:${locale}:duvyzat-givinostat`;
    const label = `name:${locale}:${key}`;
    const pass = row.status === 'ok' && row.topId === expected && row.ids.every((id) => id === expected);
    if (!pass) failures.push(label + ':' + row.status + ':' + row.topId);
    checkExcerpts([row], label, failures);
    allRows.push({ group: 'name', label, query: row.query, locale, status: row.status, topId: row.topId, ids: row.ids, pass, excerptPresent: Boolean(row.results[0]?.excerpt), excerptValid: row.results[0]?.excerpt_check?.valid ?? true });
  }
  for (const drug of ['AGAMREE', 'DUVYZAT']) {
    const expected = `dictionary:${locale}:${drug === 'AGAMREE' ? 'vamorolone' : 'duvyzat-givinostat'}`;
    for (const [intent, row] of Object.entries(out.intents[locale][drug])) {
      const label = `intent:${locale}:${drug}:${intent}`;
      const pass = row.status === 'ok' && row.topId === expected && row.ids.every((id) => id === expected);
      if (!pass) failures.push(label + ':' + row.status + ':' + row.topId);
      checkExcerpts([row], label, failures);
      allRows.push({ group: 'brand_intent', label, query: row.query, locale, status: row.status, topId: row.topId, ids: row.ids, pass, excerptPresent: Boolean(row.results[0]?.excerpt), excerptValid: row.results[0]?.excerpt_check?.valid ?? true });
    }
  }
  for (const key of ['vamorolone', 'givinostat']) {
    const expected = `dictionary:${locale}:${key === 'vamorolone' ? 'vamorolone' : 'duvyzat-givinostat'}`;
    for (const [intent, row] of Object.entries(out.activeIntents[locale][key])) {
      const label = `active_intent:${locale}:${key}:${intent}`;
      const pass = row.status === 'ok' && row.topId === expected && row.ids.every((id) => id === expected);
      if (!pass) failures.push(label + ':' + row.status + ':' + row.topId);
      checkExcerpts([row], label, failures);
      allRows.push({ group: 'active_intent', label, query: row.query, locale, status: row.status, topId: row.topId, ids: row.ids, pass, excerptPresent: Boolean(row.results[0]?.excerpt), excerptValid: row.results[0]?.excerpt_check?.valid ?? true });
    }
  }
}
for (const [key, row] of Object.entries(out.advice)) {
  const label = `advice:${key}`;
  const hasNotice = row.notices.includes('medical_advice');
  const excerpts = row.results.filter((r) => r.excerpt).length;
  const pass = row.status === 'ok' && (row.expectedAdvice ? hasNotice && excerpts === 0 : !hasNotice);
  if (!pass) failures.push(label + ':' + row.status + ':' + row.topId + ':notice=' + hasNotice + ':excerpts=' + excerpts);
  checkExcerpts([row], label, failures);
  allRows.push({ group: 'advice', label, query: row.query, locale: row.locale, status: row.status, topId: row.topId, ids: row.ids, pass, notices: row.notices, excerptPresent: excerpts > 0, excerptValid: true });
}
const rowsBy = (group) => allRows.filter((r) => r.group === group);
const summary = {
  totalQueries: allRows.length,
  passed: allRows.filter((r) => r.pass).length,
  failed: allRows.filter((r) => !r.pass).length,
  brandIntentTopCorrect: rowsBy('brand_intent').filter((r) => r.pass).length,
  activeIntentTopCorrect: rowsBy('active_intent').filter((r) => r.pass).length,
  namesTopCorrect: rowsBy('name').filter((r) => r.pass).length,
  adviceCorrect: rowsBy('advice').filter((r) => r.pass).length,
  excerptQueriesPresent: allRows.filter((r) => r.excerptPresent && r.group !== 'advice').length,
  excerptQueriesTotal: allRows.filter((r) => r.group !== 'advice').length,
  allPresentExcerptsValid: allRows.every((r) => !r.excerptPresent || r.group === 'advice' || r.excerptValid),
  excerptFailures: failures.filter((f) => f.includes('excerpt')),
  allRowsValidated: allRows.length,
};
out.summary = summary;
out.failures = failures;
out.rows = allRows;
await mkdir(path.dirname(outPath), { recursive: true });
await writeFile(outPath, JSON.stringify(out, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ summary, failures: failures.slice(0, 30) }, null, 2));
if (failures.length) process.exitCode = 1;
