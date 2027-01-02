import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeQueryContext, evaluateDocumentContext } from '../../src/search/context-match.js';

function doc(overrides = {}) {
  return {
    document_id: 'article:en:demo',
    source_type: 'article',
    locale: 'en',
    title: 'Demo',
    description: 'Demo description.',
    translated: false,
    modified_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const APPROVAL_WORDS = {
  en: 'approval', tr: 'onayı', zh: '批准', hi: 'स्वीकृति', es: 'aprobación',
  fr: 'approbation', de: 'Zulassung', pt: 'aprovação', ru: 'одобрение', ar: 'موافقة',
};
const REIMBURSEMENT_WORDS = {
  en: 'reimbursement', tr: 'geri ödeme', zh: '报销', hi: 'प्रतिपूर्ति', es: 'reembolso',
  fr: 'remboursement', de: 'Kostenerstattung', pt: 'reembolso', ru: 'возмещение', ar: 'تعويض',
};
const EMA_NAMES = {
  en: 'European Medicines Agency', tr: 'Avrupa İlaç Ajansı', zh: '欧洲药品管理局',
  hi: 'यूरोपीय चिकित्सा एजेंसी', es: 'Agencia Europea de Medicamentos',
  fr: 'Agence européenne des médicaments', de: 'Europäische Arzneimittelagentur',
  pt: 'Agência Europeia de Medicamentos', ru: 'Европейское агентство по лекарственным средствам',
  ar: 'وكالة الأدوية الأوروبية',
};

test('external context recognition covers approval/reimbursement topics and regulator names in all 10 locales', () => {
  for (const [locale, word] of Object.entries(APPROVAL_WORDS)) {
    const ctx = analyzeQueryContext(`AGAMREE FDA ${word}`, locale);
    assert.ok(ctx.regulators.includes('FDA'), `${locale}: FDA regulator`);
    assert.ok(ctx.topics.includes('approval'), `${locale}: approval topic`);
  }
  for (const [locale, name] of Object.entries(EMA_NAMES)) {
    const ctx = analyzeQueryContext(`DUVYZAT ${name} ${APPROVAL_WORDS[locale]}`, locale);
    assert.deepEqual(ctx.regulators, ['EMA'], `${locale}: localized EMA name`);
    assert.ok(ctx.topics.includes('approval'), `${locale}: localized approval`);
  }
  for (const [locale, word] of Object.entries(REIMBURSEMENT_WORDS)) {
    const ctx = analyzeQueryContext(`AGAMREE ${word} news`, locale);
    assert.ok(ctx.topics.includes('reimbursement'), `${locale}: reimbursement topic`);
    assert.equal(ctx.newsCue, true, `${locale}: news cue`);
    assert.equal(ctx.forceArticle, true, `${locale}: news requires article`);
  }
  const safety = analyzeQueryContext('DUVYZAT MHRA safety alert', 'en');
  assert.deepEqual(safety.regulators, ['MHRA']);
  assert.ok(safety.topics.includes('safety_alert'));
});

test('document context requires the queried agency, country and topic in real passages', () => {
  const swiss = doc({
    title: 'AGAMREE (vamorolone) Approved in Switzerland by Swissmedic',
    description: 'Swissmedic has approved AGAMREE (vamorolone).',
  });
  const swissChunks = [
    'Swissmedic has approved AGAMREE (vamorolone) for Duchenne muscular dystrophy.',
    'The Swissmedic approval of AGAMREE was based on assessment results from the European Medicines Agency.',
  ];
  const emaQuery = analyzeQueryContext('AGAMREE EMA approval', 'en');
  const emaResult = evaluateDocumentContext({
    doc: swiss, chunkTexts: swissChunks, queryContext: emaQuery, aliases: ['AGAMREE', 'vamorolone'], locale: 'en',
  });
  assert.equal(emaResult.ok, false, 'incidental EMA mention is not an EMA approval');

  const swissQuery = analyzeQueryContext('AGAMREE Swissmedic approval', 'en');
  const swissResult = evaluateDocumentContext({
    doc: swiss, chunkTexts: swissChunks, queryContext: swissQuery, aliases: ['AGAMREE', 'vamorolone'], locale: 'en',
  });
  assert.equal(swissResult.ok, true);
  assert.match(swissResult.passage, /Swissmedic has approved AGAMREE/i);

  const fdaDoc = doc({
    title: 'Miraculous Steroid Vamorolone (Agamree) Could Offer Safer Treatment for DMD',
    description: 'A novel steroid medication used to treat Duchenne muscular dystrophy.',
  });
  const fdaQuery = analyzeQueryContext('AGAMREE FDA approval', 'en');
  const fdaResult = evaluateDocumentContext({
    doc: fdaDoc,
    chunkTexts: ['The FDA has approved vamorolone for Duchenne muscular dystrophy.'],
    queryContext: fdaQuery,
    aliases: ['AGAMREE', 'vamorolone'],
    locale: 'en',
  });
  assert.equal(fdaResult.ok, true, 'chunk passage with FDA approval is accepted');
  assert.match(fdaResult.passage, /FDA has approved vamorolone/i);

  const reimbursementQuery = analyzeQueryContext('AGAMREE reimbursement news', 'en');
  const orphanDoc = doc({
    title: 'Vamorolone Orphan Drug Designation in Japan',
    description: 'Japan grants vamorolone orphan drug designation.',
    modified_at: '2026-12-24T00:00:00.000Z',
  });
  const orphanResult = evaluateDocumentContext({
    doc: orphanDoc,
    chunkTexts: ['Japan grants vamorolone orphan drug designation for DMD.'],
    queryContext: reimbursementQuery,
    aliases: ['AGAMREE', 'vamorolone'],
    locale: 'en',
  });
  assert.equal(orphanResult.ok, false, 'orphan designation does not satisfy reimbursement');

  const reimbursementDoc = doc({
    title: 'AGAMREE (Vamorolone) could be Included in Spain’s Reimbursement Scheme',
    description: 'Santhera announces proposed reimbursement of AGAMREE in Spain.',
    modified_at: '2026-02-27T00:00:00.000Z',
  });
  const reimbursementResult = evaluateDocumentContext({
    doc: reimbursementDoc,
    chunkTexts: ['Santhera announced that Spain proposed reimbursement for AGAMREE (vamorolone).'],
    queryContext: reimbursementQuery,
    aliases: ['AGAMREE', 'vamorolone'],
    locale: 'en',
  });
  assert.equal(reimbursementResult.ok, true);

  const franceQuery = analyzeQueryContext('AGAMREE reimbursement France', 'en');
  const wrongCountry = evaluateDocumentContext({
    doc: reimbursementDoc,
    chunkTexts: ['Santhera announced that Spain proposed reimbursement for AGAMREE (vamorolone).'],
    queryContext: franceQuery,
    aliases: ['AGAMREE', 'vamorolone'],
    locale: 'en',
  });
  assert.equal(wrongCountry.ok, false, 'Spain reimbursement does not satisfy France');
});

test('priority-review pending process is distinguished from final approval', () => {
  const healthCanadaQuery = analyzeQueryContext('AGAMREE Health Canada approval', 'en');
  const pendingQuery = analyzeQueryContext('AGAMREE Health Canada pending approval', 'en');
  const priorityReview = doc({
    title: 'Health Canada Grants Priority Review for First DMD Treatment AGAMREE',
    description: 'Health Canada accepted a New Drug Submission for AGAMREE with priority review status.',
  });
  const finalApproval = doc({
    document_id: 'article:en:health-canada-final',
    title: 'AGAMREE (vamorolone) Approved in Canada',
    description: 'Health Canada has approved AGAMREE (vamorolone) for Duchenne muscular dystrophy.',
  });
  const aliases = ['AGAMREE', 'vamorolone'];
  const pendingChunks = ['If approved, AGAMREE would become the first treatment approved by Health Canada.'];
  const priorityResult = evaluateDocumentContext({
    doc: priorityReview,
    chunkTexts: pendingChunks,
    queryContext: healthCanadaQuery,
    aliases,
    locale: 'en',
  });
  const priorityPendingResult = evaluateDocumentContext({
    doc: priorityReview,
    chunkTexts: pendingChunks,
    queryContext: pendingQuery,
    aliases,
    locale: 'en',
  });
  const finalResult = evaluateDocumentContext({
    doc: finalApproval,
    chunkTexts: ['Health Canada has approved AGAMREE (vamorolone) for Duchenne muscular dystrophy.'],
    queryContext: healthCanadaQuery,
    aliases,
    locale: 'en',
  });
  assert.equal(priorityResult.ok, false, 'priority review / conditional process is not a final approval');
  assert.equal(priorityPendingResult.ok, true, 'pending approval query recognizes the pending process');
  assert.equal(finalResult.ok, true);
});

test('coordinated regulator lists and clause-level agency/drug/action association are supported', () => {
  const aliases = ['AGAMREE', 'vamorolone'];
  const coordinated = doc({
    title: 'What is Agamree (vamorolone)? What is Agamree Used For?',
    description: 'What is Agamree, a treatment option for Duchenne Muscular Dystrophy?',
  });
  const chunks = [
    'The Food and Drug Administration (FDA) in the United States, the European Medicines Agency (EMA) in the European Union, the Medicines and Healthcare Products Regulatory Agency (MHRA) in the United Kingdom, Scotland and China’s NMPA have all authorized AGAMREE for the treatment of DMD.',
    '[Source: EMA ] AGAMREE is currently approved for individuals with Duchenne age 2 years and older.',
  ];
  for (const regulator of ['FDA', 'EMA', 'MHRA']) {
    const ctx = analyzeQueryContext(`AGAMREE ${regulator} approval`, 'en');
    const result = evaluateDocumentContext({ doc: coordinated, chunkTexts: chunks, queryContext: ctx, aliases, locale: 'en' });
    assert.equal(result.ok, true, `${regulator} actor in coordinated list is accepted`);
  }
  const pmda = evaluateDocumentContext({
    doc: coordinated,
    chunkTexts: chunks,
    queryContext: analyzeQueryContext('AGAMREE PMDA approval', 'en'),
    aliases,
    locale: 'en',
  });
  assert.equal(pmda.ok, false, 'an agency absent from the coordinated list is not accepted');

  // Incidental EMA mention in a Swissmedic approval is an assessment, not EMA approval.
  const swiss = doc({
    title: 'AGAMREE (vamorolone) Approved in Switzerland by Swissmedic',
    description: 'Swissmedic has approved AGAMREE (vamorolone).',
  });
  const swissChunks = [
    'Swissmedic has approved AGAMREE (vamorolone) for Duchenne muscular dystrophy.',
    'The Swissmedic approval of AGAMREE was based on assessment results from the European Medicines Agency.',
  ];
  const emaApproval = evaluateDocumentContext({
    doc: swiss,
    chunkTexts: swissChunks,
    queryContext: analyzeQueryContext('AGAMREE EMA approval', 'en'),
    aliases,
    locale: 'en',
  });
  assert.equal(emaApproval.ok, false);
  const emaAssessment = evaluateDocumentContext({
    doc: swiss,
    chunkTexts: swissChunks,
    queryContext: analyzeQueryContext('AGAMREE EMA assessment', 'en'),
    aliases,
    locale: 'en',
  });
  assert.equal(emaAssessment.ok, true, 'assessment is recognized under its own topic, not as approval');
});

test('negation, rejection, EC final authorization and safety-alert separation are handled generically', () => {
  const aliases = ['AGAMREE', 'vamorolone'];
  const negative = doc({ title: 'AGAMREE FDA update', description: 'Regulatory update about AGAMREE.' });
  const negated = evaluateDocumentContext({
    doc: negative,
    chunkTexts: ['The FDA has not approved AGAMREE for Duchenne muscular dystrophy.'],
    queryContext: analyzeQueryContext('AGAMREE FDA approval', 'en'),
    aliases,
    locale: 'en',
  });
  assert.equal(negated.ok, false, 'negated approval is not an approval');
  const rejection = evaluateDocumentContext({
    doc: negative,
    chunkTexts: ['The FDA has not approved AGAMREE for Duchenne muscular dystrophy.'],
    queryContext: analyzeQueryContext('AGAMREE FDA regulatory rejection', 'en'),
    aliases,
    locale: 'en',
  });
  assert.equal(rejection.ok, true, 'negated approval is classified as rejection when rejection is asked');

  const ecDoc = doc({
    title: 'European Commission Approves AGAMREE for Duchenne Muscular Dystrophy',
    description: 'The European Commission (EC) has given conditional marketing authorization to AGAMREE.',
  });
  const ecChunks = [
    'The European Commission (EC) has given conditional marketing authorization to AGAMREE (vamorolone) for Duchenne muscular dystrophy.',
    'The EC decision comes after the European Medicines Agency (EMA) recommended granting a conditional marketing authorisation.',
  ];
  const ecApproval = evaluateDocumentContext({
    doc: ecDoc,
    chunkTexts: ecChunks,
    queryContext: analyzeQueryContext('AGAMREE EC approval', 'en'),
    aliases,
    locale: 'en',
  });
  assert.equal(ecApproval.ok, true);
  const emaOnlyDoc = doc({
    title: 'EMA Recommends Approval for AGAMREE',
    description: 'EMA has recommended granting a conditional marketing authorisation for AGAMREE.',
  });
  const ecFromEmaOnly = evaluateDocumentContext({
    doc: emaOnlyDoc,
    chunkTexts: ['EMA has recommended granting a conditional marketing authorisation for AGAMREE (vamorolone).'],
    queryContext: analyzeQueryContext('AGAMREE EC approval', 'en'),
    aliases,
    locale: 'en',
  });
  assert.equal(ecFromEmaOnly.ok, false, 'EMA recommendation is not presented as a final EC decision');

  const sideEffects = doc({ title: 'AGAMREE side effects', description: 'Safety information for AGAMREE.' });
  const sideEffectChunks = ['Common side effects of AGAMREE include weight gain and behavioral changes.'];
  const safetyAlert = evaluateDocumentContext({
    doc: sideEffects,
    chunkTexts: sideEffectChunks,
    queryContext: analyzeQueryContext('AGAMREE safety alert', 'en'),
    aliases,
    locale: 'en',
  });
  assert.equal(safetyAlert.ok, false, 'generic side-effect mention is not a safety alert');
  const safetyInfo = evaluateDocumentContext({
    doc: sideEffects,
    chunkTexts: sideEffectChunks,
    queryContext: analyzeQueryContext('AGAMREE safety', 'en'),
    aliases,
    locale: 'en',
  });
  assert.equal(safetyInfo.ok, true, 'generic safety topic still matches side-effect safety information');

  const alertDoc = doc({ title: 'Duvyzat safety alert', description: 'MHRA issues a drug safety update for Duvyzat.' });
  const alertResult = evaluateDocumentContext({
    doc: alertDoc,
    chunkTexts: ['The MHRA has issued an important drug safety update concerning Duvyzat (givinostat) following reports of deaths.'],
    queryContext: analyzeQueryContext('DUVYZAT MHRA safety alert', 'en'),
    aliases: ['DUVYZAT', 'givinostat'],
    locale: 'en',
  });
  assert.equal(alertResult.ok, true);
});

test('future procedural reimbursement text and geographic coverage do not satisfy reimbursement context', () => {
  const aliases = ['AGAMREE', 'vamorolone'];
  const futureDoc = doc({ title: 'AGAMREE approval update', description: 'AGAMREE regulatory update.' });
  const futureChunks = [
    'For AGAMREE, once a marketing authorisation has been granted, decisions about price and reimbursement will take place at the level of each Member State.',
  ];
  const future = evaluateDocumentContext({
    doc: futureDoc,
    chunkTexts: futureChunks,
    queryContext: analyzeQueryContext('AGAMREE reimbursement', 'en'),
    aliases,
    locale: 'en',
  });
  assert.equal(future.ok, false, 'future procedural price/reimbursement sentence is not a reimbursement decision');

  const coveredDoc = doc({ title: 'AGAMREE access update', description: 'AGAMREE update.' });
  const covered = evaluateDocumentContext({
    doc: coveredDoc,
    chunkTexts: ['The 27 EU members are covered by the approval for AGAMREE.'],
    queryContext: analyzeQueryContext('AGAMREE reimbursement', 'en'),
    aliases,
    locale: 'en',
  });
  assert.equal(covered.ok, false, 'geographic "covered by the approval" is not reimbursement coverage');
});

test('localized primary source metadata and regulator recommendations are supported', () => {
  const frSafety = doc({
    locale: 'fr',
    title: 'Alerte de sécurité concernant Duvyzat (givinostat) : la MHRA publie de nouvelles recommandations de surveillance',
    description: 'La MHRA publie des recommandations provisoires concernant la sécurité du Duvyzat (givinostat).',
  });
  const frResult = evaluateDocumentContext({
    doc: frSafety,
    chunkTexts: ["L'Agence britannique de réglementation des médicaments et des produits de santé (MHRA) a publié une mise à jour sur la sécurité des médicaments concernant Duvyzat (givinostat)."],
    queryContext: analyzeQueryContext('DUVYZAT MHRA alerte de sécurité', 'fr'),
    aliases: ['DUVYZAT', 'givinostat', 'Duvyzat'],
    locale: 'fr',
  });
  assert.equal(frResult.ok, true);

  const niceDoc = doc({
    title: 'NICE Final Guidance for AGAMREE (Vamorolone) Is Positive for Santhera',
    description: 'AGAMREE (vamorolone) has been recommended for use in the NHS in England.',
  });
  const niceResult = evaluateDocumentContext({
    doc: niceDoc,
    chunkTexts: ['NICE has recommended AGAMREE (vamorolone) for use in the National Health Service in England.'],
    queryContext: analyzeQueryContext('AGAMREE NICE final guidance', 'en'),
    aliases: ['AGAMREE', 'vamorolone'],
    locale: 'en',
  });
  assert.equal(niceResult.ok, true, 'NICE recommendation is a recognized regulator action');
  const niceApproval = evaluateDocumentContext({
    doc: niceDoc,
    chunkTexts: ['NICE has recommended AGAMREE (vamorolone) for use in the National Health Service in England.'],
    queryContext: analyzeQueryContext('AGAMREE approval', 'en'),
    aliases: ['AGAMREE', 'vamorolone'],
    locale: 'en',
  });
  assert.equal(niceApproval.ok, false, 'a NICE recommendation alone is not a marketing approval');
});

test('localized inflected drug names are recognized in published passages', () => {
  const ctx = analyzeQueryContext('AGAMREE FDA onayı', 'tr');
  const result = evaluateDocumentContext({
    doc: doc({
      locale: 'tr',
      title: 'Mucizevi Steroid Vamorolone (Agamree) DMD İçin Daha Güvenli Bir Tedavi Sunabilir',
      description: 'Vamorolone hakkında bilgi.',
    }),
    chunkTexts: ['FDA, metabolizmaya dirençli özel bir steroid olan vamorolone\'u onayladı.'],
    queryContext: ctx,
    aliases: ['AGAMREE', 'Vamorolone', 'Vamorolon'],
    locale: 'tr',
  });
  assert.equal(result.ok, true);
  assert.match(result.passage, /FDA.*onayladı/);
});
