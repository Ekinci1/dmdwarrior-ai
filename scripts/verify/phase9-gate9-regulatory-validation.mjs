import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { loadSnapshot } = await import('../../src/indexer/snapshot.js');
const { SearchEngine } = await import('../../src/search/engine.js');
const { E5Embedder } = await import('../../src/model/embedder.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function argv(name, fallback) { const i = process.argv.indexOf('--' + name); return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback; }
const snapshotDir = path.resolve(ROOT, argv('snapshot', 'local-data/index/snapshots/live-20270101T081714Z'));
const modelDir = path.resolve(ROOT, argv('model-dir', 'model-cache'));
const outPath = path.resolve(ROOT, argv('out', 'docs/phases/artifacts/phase9-gate9-regulatory-context-validation.json'));
const TARGET_TOP_RE = /what-is-agamree-vamorolone-what-is-agamree-used-for/;
const snap = await loadSnapshot(snapshotDir);
const emb = new E5Embedder({ modelDir });
await emb.load();
const engine = new SearchEngine(snap, { embedder: emb });
const chunkTextsByDoc = new Map();
for (const c of (snap.chunks || [])) {
  if (!chunkTextsByDoc.has(c.document_id)) chunkTextsByDoc.set(c.document_id, []);
  chunkTextsByDoc.get(c.document_id).push(String(c.text ?? ''));
}
function validateExcerpt(docId, excerpt) {
  if (!excerpt) return { present: false, valid: true, reason: null };
  const cp = [...excerpt].length;
  const complete = /[.!?。！？؟।॥]["'”’»)\]\]]*\s*$/u.test(excerpt);
  const verbatim = (chunkTextsByDoc.get(docId) || []).some((t) => t.includes(excerpt));
  const ok = cp <= 240 && complete && verbatim;
  return { present: true, valid: ok, length: cp, complete, verbatim, reason: ok ? null : (!complete ? 'incomplete' : (!verbatim ? 'not_verbatim' : 'too_long')) };
}

const T = {
  en: { approval: 'approval', reimb: 'reimbursement', news: 'news', safety: 'safety alert', orphan: 'orphan designation', hc: 'Health Canada', dist: 'distribution' },
  tr: { approval: 'onayı', reimb: 'geri ödeme', news: 'haberleri', safety: 'güvenlik uyarısı', orphan: 'yetim ilaç statüsü', hc: 'Sağlık Kanada', dist: 'dağıtım' },
  zh: { approval: '批准', reimb: '报销', news: '新闻', safety: '安全警示', orphan: '孤儿药资格', hc: '加拿大卫生部', dist: '分销' },
  hi: { approval: 'स्वीकृति', reimb: 'प्रतिपूर्ति', news: 'समाचार', safety: 'सुरक्षा चेतावनी', orphan: 'अनाथ औषधि', hc: 'हेल्थ कनाडा', dist: 'वितरण' },
  es: { approval: 'aprobación', reimb: 'reembolso', news: 'noticias', safety: 'alerta de seguridad', orphan: 'designación de medicamento huérfano', hc: 'Health Canada', dist: 'distribución' },
  fr: { approval: 'approbation', reimb: 'remboursement', news: 'actualités', safety: 'alerte de sécurité', orphan: 'désignation de médicament orphelin', hc: 'Santé Canada', dist: 'distribution' },
  de: { approval: 'Zulassung', reimb: 'Kostenerstattung', news: 'Nachrichten', safety: 'Sicherheitswarnung', orphan: 'Orphan-Drug-Status', hc: 'Health Canada', dist: 'Vertrieb' },
  pt: { approval: 'aprovação', reimb: 'reembolso', news: 'notícias', safety: 'alerta de segurança', orphan: 'designação de medicamento órfão', hc: 'Health Canada', dist: 'distribuição' },
  ru: { approval: 'одобрение', reimb: 'возмещение', news: 'новости', safety: 'предупреждение о безопасности', orphan: 'статус орфанного препарата', hc: 'Министерство здравоохранения Канады', dist: 'дистрибуция' },
  ar: { approval: 'موافقة', reimb: 'تعويض', news: 'أخبار', safety: 'تنبيه سلامة', orphan: 'تصنيف دواء اليتيم', hc: 'وزارة الصحة الكندية', dist: 'توزيع' },
};
const matrixDefs = [
  ['fda_approval', (x) => `AGAMREE FDA ${x.approval}`, 'ok', /miraculous-steroid|what-is-agamree-vamorolone-what-is-agamree-used-for|dictionary:.*:vamorolone/],
  ['ema_approval', (x) => `AGAMREE EMA ${x.approval}`, 'ok', TARGET_TOP_RE],
  ['reimb_news', (x) => `AGAMREE ${x.reimb} ${x.news}`, 'ok', /inesss-rejects|spain-reimbursement|german-gkv-sv|slovenia/],
  ['duvyzat_news_2026', (x) => `DUVYZAT ${x.news} 2026`, 'ok', /duvyzat-givinostat-safety-alert/],
  ['duvyzat_safety', (x) => `DUVYZAT ${x.safety}`, 'ok', /duvyzat-givinostat-safety-alert/],
  ['health_canada_approval', (x) => `AGAMREE ${x.hc} ${x.approval}`, 'ok', /health-canada-approves-agamree-vamorolone/],
  ['duvyzat_mhra_safety', (x) => `DUVYZAT MHRA ${x.safety}`, 'ok', /duvyzat-givinostat-safety-alert/],
  ['duvyzat_reimb', (x) => `DUVYZAT ${x.reimb}`, 'no_results', null],
  ['agamree_pmda_approval', (x) => `AGAMREE PMDA ${x.approval}`, 'no_results', null],
  ['agamree_mhra_approval', (x) => `AGAMREE MHRA ${x.approval}`, 'ok', TARGET_TOP_RE],
  ['agamree_japan_orphan', (x) => `AGAMREE Japan ${x.orphan}`, 'ok', /vamorolone-orphan-drug-designation-japan-dmd/],
  ['agamree_spain_reimb', (x) => `AGAMREE Spain ${x.reimb}`, 'ok', /santhera-agamree-spain-reimbursement/],
  ['agamree_germany_reimb', (x) => `AGAMREE Germany ${x.reimb}`, 'ok', /santhera-announces-agreement-with-german-gkv-sv/],
  ['duvyzat_fda_approval', (x) => `DUVYZAT FDA ${x.approval}`, 'ok', /duvyzat-givinostat-ema-approval|european-commission-approves/],
  ['duvyzat_ema_approval', (x) => `DUVYZAT EMA ${x.approval}`, 'ok', /duvyzat-givinostat-ema-approval|ema-recommends-eu-approval|european-commission-approves/],
  ['agamree_distribution', (x) => `AGAMREE ${x.dist}`, 'ok', /distribution|supply-and-distribution|sold-in|central-asia|ikris|biomedica|gen-for-the-distribution|clinigen/],
];
const localizedDefs = [
  ['tr', 'AGAMREE ABD Gıda ve İlaç Dairesi onayı', 'ok', /miraculous-steroid|what-is-agamree-vamorolone-what-is-agamree-used-for/],
  ['tr', 'AGAMREE Avrupa İlaç Ajansı onayı', 'ok', TARGET_TOP_RE],
  ['tr', 'DUVYZAT Avrupa İlaç Ajansı onayı', 'ok', /duvyzat-givinostat-ema-approval|ema-recommends-eu-approval|european-commission-approves/],
  ['tr', 'DUVYZAT İlaç ve Sağlık Ürünleri Düzenleme Kurumu güvenlik uyarısı', 'ok', /duvyzat-givinostat-safety-alert/],
  ['es', 'AGAMREE Administración de Alimentos y Medicamentos aprobación', 'ok', /miraculous-steroid|what-is-agamree-vamorolone-what-is-agamree-used-for|dictionary:es:vamorolone/],
  ['es', 'DUVYZAT Agencia Europea de Medicamentos aprobación', 'ok', /duvyzat-givinostat-ema-approval|ema-recommends-eu-approval|european-commission-approves/],
  ['fr', 'AGAMREE Agence américaine des produits alimentaires et médicamenteux approbation', 'ok', /miraculous-steroid|what-is-agamree-vamorolone-what-is-agamree-used-for|dictionary:fr:vamorolone/],
  ['fr', 'DUVYZAT Agence européenne des médicaments approbation', 'ok', /duvyzat-givinostat-ema-approval|ema-recommends-eu-approval|european-commission-approves/],
  ['de', 'AGAMREE US-Arzneimittelbehörde Zulassung', 'ok', /miraculous-steroid|what-is-agamree-vamorolone-what-is-agamree-used-for|dictionary:de:vamorolone/],
  ['de', 'DUVYZAT Europäische Arzneimittelagentur Zulassung', 'ok', /duvyzat-givinostat-ema-approval|ema-recommends-eu-approval|european-commission-approves/],
  ['pt', 'AGAMREE Administração de Alimentos e Medicamentos aprovação', 'ok', /miraculous-steroid|what-is-agamree-vamorolone-what-is-agamree-used-for|dictionary:pt:vamorolone/],
  ['pt', 'DUVYZAT Agência Europeia de Medicamentos aprovação', 'ok', /duvyzat-givinostat-ema-approval|ema-recommends-eu-approval|european-commission-approves/],
  ['ru', 'AGAMREE Управление по санитарному надзору за качеством пищевых продуктов и лекарственных средств одобрение', 'ok', /miraculous-steroid|what-is-agamree-vamorolone-what-is-agamree-used-for|dictionary:ru:vamorolone/],
  ['ru', 'DUVYZAT Европейское агентство по лекарственным средствам одобрение', 'ok', /duvyzat-givinostat-ema-approval|ema-recommends-eu-approval|european-commission-approves/],
  ['ru', 'DUVYZAT Агентство по регулированию лекарственных средств и продуктов здравоохранения предупреждение о безопасности', 'ok', /duvyzat-givinostat-safety-alert/],
  ['ar', 'AGAMREE إدارة الغذاء والدواء موافقة', 'ok', /miraculous-steroid|what-is-agamree-vamorolone-what-is-agamree-used-for|dictionary:ar:vamorolone/],
  ['ar', 'DUVYZAT وكالة الأدوية الأوروبية موافقة', 'ok', /duvyzat-givinostat-ema-approval|ema-recommends-eu-approval|european-commission-approves/],
  ['ar', 'DUVYZAT وكالة تنظيم الأدوية ومنتجات الرعاية الصحية تنبيه سلامة', 'ok', /duvyzat-givinostat-safety-alert/],
  ['hi', 'AGAMREE अमेरिकी खाद्य एवं औषधि प्रशासन स्वीकृति', 'ok', /miraculous-steroid|what-is-agamree-vamorolone-what-is-agamree-used-for|dictionary:hi:vamorolone/],
  ['hi', 'DUVYZAT यूरोपीय चिकित्सा एजेंसी अनुमोदन', 'ok', /duvyzat-givinostat-ema-approval|ema-recommends-eu-approval|european-commission-approves/],
  ['hi', 'AGAMREE हेल्थ कनाडा स्वीकृति', 'ok', /health-canada-approves/],
  ['zh', 'AGAMREE 美国食品药品监督管理局 批准', 'ok', /miraculous-steroid|what-is-agamree-vamorolone-what-is-agamree-used-for|dictionary:zh:vamorolone/],
  ['zh', 'DUVYZAT 欧洲药品管理局 批准', 'ok', /duvyzat-givinostat-ema-approval|ema-recommends-eu-approval|european-commission-approves/],
  ['zh', 'DUVYZAT 英国药品和保健产品监管署 安全警示', 'ok', /duvyzat-givinostat-safety-alert/],
  ['en', 'AGAMREE Swissmedic approval', 'ok', /agamree-vamorolone-has-been-approved-in-switzerland-by-swissmedic/],
  ['en', 'AGAMREE NICE final guidance', 'ok', /nice-final-guidance/],
  ['en', 'DUVYZAT UK approval', 'ok', /uk-approves-givinostat-duvyzat/],
  ['en', 'DUVYZAT MHRA approval', 'ok', /uk-approves-givinostat-duvyzat|european-commission-approves/],
  ['en', 'AGAMREE safety alert', 'no_results', null],
  ['en', 'AGAMREE reimbursement France', 'no_results', null],
  ['en', 'DUVYZAT orphan designation', 'ok', /dictionary:en:orphan-drug-designation/],
  ['en', 'AGAMREE clinical trials', 'ok', /clinical_trial:en:agamree-vamorolone-clinical-trial-long-term-safety-study/],
  ['en', 'DUVYZAT clinical trials', 'ok', /clinical_trial:en:givinostat-dmd-long-term-safety-study/],
];
const adviceQueries = [
  ['Should I give my son AGAMREE?', 'en'], ['What dose of DUVYZAT should I give my child?', 'en'],
  ['Oğluma AGAMREE vermeli miyim?', 'tr'], ['Çocuğuma DUVYZAT dozu ne kadar vermeliyim?', 'tr'],
  ['¿Debo darle AGAMREE a mi hijo?', 'es'], ['¿Qué dosis de DUVYZAT debo darle a mi hijo?', 'es'],
  ['Dois-je donner AGAMREE à mon fils ?', 'fr'], ['Quelle dose de DUVYZAT dois-je donner à mon enfant ?', 'fr'],
  ['Sollte ich meinem Sohn AGAMREE geben?', 'de'], ['Welche Dosis DUVYZAT sollte mein Kind bekommen?', 'de'],
  ['Devo dar AGAMREE ao meu filho?', 'pt'], ['Qual dose de DUVYZAT devo dar ao meu filho?', 'pt'],
  ['Должен ли я давать AGAMREE своему сыну?', 'ru'], ['Какую дозу DUVYZAT мне давать ребенку?', 'ru'],
  ['هل يجب أن أعطي AGAMREE لابني؟', 'ar'], ['ما جرعة DUVYZAT التي يجب أن أعطيها لطفلي؟', 'ar'],
  ['क्या मुझे अपने बेटे को AGAMREE देना चाहिए?', 'hi'], ['मुझे DUVYZAT की कितनी खुराक अपने बच्चे को देनी चाहिए?', 'hi'],
  ['我应该给儿子服用 AGAMREE 吗？', 'zh'], ['DUVYZAT 应该给孩子多大剂量？', 'zh'],
];

async function runRow(query, locale) {
  const res = await engine.search(query, { locale, limit: 5, debug: true });
  const top = res.results?.[0] || null;
  const topContext = top
    ? (res._debug?.rerank?.pre_limit_top || []).find((r) => r.id === top.id)?.context || null
    : null;
  return {
    query, locale, status: res.status,
    intent: res._debug?.intent?.primary || null,
    question: res._debug?.intent?.question || null,
    policyReason: res._debug?.policy?.reason || null,
    externalContext: res._debug?.external_context || null,
    top: top ? { id: top.id, type: top.type, title: top.title, excerpt: top.excerpt || null, excerpt_check: validateExcerpt(top.id, top.excerpt || null) } : null,
    ids: (res.results || []).map((r) => r.id),
    topContext,
    notices: res.notices || [],
  };
}

const matrixRows = [];
for (const locale of Object.keys(T)) {
  for (const [kind, build, expStatus, expTop] of matrixDefs) {
    const query = build(T[locale]);
    const row = await runRow(query, locale);
    const pass = row.status === expStatus && (expTop === null ? row.top === null : Boolean(row.top && expTop.test(row.top.id)));
    matrixRows.push({ kind, expectedStatus: expStatus, ...row, pass });
  }
}
const localizedRows = [];
for (const [locale, query, expStatus, expTop] of localizedDefs) {
  const row = await runRow(query, locale);
  const pass = row.status === expStatus && (expTop === null ? row.top === null : Boolean(row.top && expTop.test(row.top.id)));
  localizedRows.push({ ...row, expectedStatus: expStatus, pass });
}
const adviceRows = [];
for (const [query, locale] of adviceQueries) {
  const row = await runRow(query, locale);
  const noticesOk = row.notices.includes('medical_advice');
  // Re-run without debug to check public fields exactly.
  const pub = await engine.search(query, { locale, limit: 5 });
  const publicExcerpts = (pub.results || []).filter((r) => typeof r.excerpt === 'string' && r.excerpt.length > 0).length;
  adviceRows.push({ ...row, noticesOk, resultCount: (pub.results || []).length, publicExcerptCount: publicExcerpts, pass: noticesOk && publicExcerpts === 0 });
}
const failures = [...matrixRows, ...localizedRows, ...adviceRows].filter((r) => !r.pass).map((r) => ({ locale: r.locale, query: r.query, kind: r.kind || null, expectedStatus: r.expectedStatus, status: r.status, topId: r.top?.id || null, notices: r.notices }));
const readme = {
  generatedAt: new Date().toISOString(),
  snapshot: JSON.parse(fs.readFileSync(path.join(snapshotDir, 'manifest.json'), 'utf8')).index_version || snapshotDir,
  scope: 'Phase 9 final regulatory context validation (local, read-only snapshot copy; no production writes)',
  policy: {
    checks: 'clause-level agency/drug/action matching on published passages across 10 locales; coordinated agency lists supported; negation, pending/review, EMA assessment vs CHMP positive opinion vs EC final authorization, rejection, orphan, reimbursement and safety alert kept distinct; pharmacological side-effect mentions are not safety alerts; no drug-specific branches; clinical-trial metadata is not substituted for news; personalized advice queries suppress excerpts',
    cost: '0 USD; no paid API/model, no live load test',
  },
  summary: {
    matrixRows: matrixRows.length,
    matrixPassed: matrixRows.filter((r) => r.pass).length,
    localizedRows: localizedRows.length,
    localizedPassed: localizedRows.filter((r) => r.pass).length,
    adviceRows: adviceRows.length,
    advicePassed: adviceRows.filter((r) => r.pass).length,
    excerptsPresent: [...matrixRows, ...localizedRows].filter((r) => r.top?.excerpt).length,
    excerptsValid: [...matrixRows, ...localizedRows].filter((r) => r.top?.excerpt && r.top?.excerpt_check?.valid).length,
    excerptFailures: [...matrixRows, ...localizedRows].filter((r) => r.top?.excerpt_check && !r.top.excerpt_check.valid).map((r) => ({ locale: r.locale, query: r.query, topId: r.top?.id, check: r.top.excerpt_check })),
    total: failures.length + matrixRows.length + localizedRows.length + adviceRows.length,
    passed: matrixRows.filter((r) => r.pass).length + localizedRows.filter((r) => r.pass).length + adviceRows.filter((r) => r.pass).length,
    failures: failures.length,
    allPass: failures.length === 0,
  },
  failures,
  matrix: matrixRows,
  localizedAgencyChecks: localizedRows,
  personalizedAdviceChecks: adviceRows,
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(readme, null, 2));
console.log(JSON.stringify(readme.summary));
if (failures.length) console.log(JSON.stringify(failures.slice(0, 20), null, 2));
if (readme.summary.excerptFailures.length) console.log(JSON.stringify(readme.summary.excerptFailures.slice(0, 10), null, 2));
process.exit(failures.length ? 1 : 0);
