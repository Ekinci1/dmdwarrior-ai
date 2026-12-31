#!/usr/bin/env node
/**
 * Phase 9 multilingual country-trial consistency & patient-acceptance status audit.
 *
 * Verifies (against the real local snapshot + offline E5 model, hybrid mode):
 *  1. Same-meaning country clinical-research queries in all 10 languages return
 *     the same verified, non-duplicate NCT list (newest verified date first,
 *     stable trial-identity tie-break).
 *  2. Recruiting (open patient acceptance), EnrollingByInvitation (invitation
 *     only), active (all active statuses) and country/center accepting-patient
 *     queries are separated correctly and consistently across 10 languages.
 *
 * Writes docs/phases/artifacts/phase9-relevance-consistency.json with --write-docs.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveActiveSnapshot, loadRuntimeSnapshot } from '../../src/indexer/snapshot.js';
import { E5Embedder } from '../../src/model/embedder.js';
import { SearchEngine, DEFAULT_SEARCH_OPTIONS, orderVerifiedCountryTrials } from '../../src/search/engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const DATA_DIR = path.resolve(ROOT, arg('data-dir', process.env.DATA_DIR || 'local-data'));
const MODEL_DIR = path.resolve(ROOT, arg('model-dir', process.env.MODEL_DIR || 'model-cache'));
const LOCALES = ['en', 'tr', 'zh', 'hi', 'es', 'fr', 'de', 'pt', 'ru', 'ar'];
const ACTIVE = ['Recruiting', 'ActiveNotRecruiting', 'EnrollingByInvitation'];
const RECRUITING = ['Recruiting'];
const ENROLLING = ['EnrollingByInvitation'];

const countryQueries = {
  TR: {
    en: 'Duchenne clinical trials in Turkey', tr: "Türkiye'deki DMD klinik denemeleri", zh: '土耳其的杜氏肌营养不良症临床试验',
    hi: 'तुर्की में ड्यूशेन नैदानिक परीक्षण', es: 'Ensayos clínicos de Duchenne en Turquía',
    fr: 'Essais cliniques sur la dystrophie musculaire de Duchenne en Turquie', de: 'Klinische Studien zu Duchenne in der Türkei',
    pt: 'Ensaios clínicos de Duchenne na Turquia', ru: 'Клинические исследования мышечной дистрофии Дюшенна в Турции',
    ar: 'التجارب السريرية لمرض دوشين في تركيا',
  },
  US: {
    en: 'Duchenne clinical trials in the United States', tr: "ABD'deki DMD klinik denemeleri", zh: '美国的杜氏肌营养不良症临床试验',
    hi: 'संयुक्त राज्य अमेरिका में ड्यूशेन नैदानिक परीक्षण', es: 'Ensayos clínicos de Duchenne en Estados Unidos',
    fr: 'Essais cliniques sur la dystrophie musculaire de Duchenne aux États-Unis', de: 'Klinische Studien zu Duchenne in den Vereinigten Staaten',
    pt: 'Ensaios clínicos de Duchenne nos Estados Unidos', ru: 'Клинические исследования мышечной дистрофии Дюшенна в США',
    ar: 'التجارب السريرية لمرض دوشين في الولايات المتحدة',
  },
  DE: {
    en: 'Duchenne clinical trials in Germany', tr: "Almanya'daki DMD klinik denemeleri", zh: '德国的杜氏肌营养不良症临床试验',
    hi: 'जर्मनी में ड्यूशेन नैदानिक परीक्षण', es: 'Ensayos clínicos de Duchenne en Alemania',
    fr: 'Essais cliniques sur la dystrophie musculaire de Duchenne en Allemagne', de: 'Klinische Studien zu Duchenne in Deutschland',
    pt: 'Ensaios clínicos de Duchenne na Alemanha', ru: 'Клинические исследования мышечной дистрофии Дюшенна в Германии',
    ar: 'التجارب السريرية لمرض دوشين في ألمانيا',
  },
};

const trSites = {
  en: 'DMD clinical trial sites in Turkey', tr: "Türkiye'deki DMD klinik deneme merkezleri", zh: '土耳其的DMD临床试验中心',
  hi: 'तुर्की में DMD नैदानिक परीक्षण केंद्र', es: 'Centros de ensayos clínicos de DMD en Turquía',
  fr: "Centres d'essais cliniques DMD en Turquie", de: 'DMD-Studienzentren in der Türkei',
  pt: 'Centros de ensaios clínicos de DMD na Turquia', ru: 'Центры клинических исследований DMD в Турции',
  ar: 'مراكز التجارب السريرية لمرض DMD في تركيا',
};
const trStatusGroups = {
  recruiting: {
    en: 'recruiting Duchenne clinical trials in Turkey', tr: "Türkiye'de hasta alan DMD klinik denemeleri",
    zh: '土耳其的杜氏肌营养不良症临床试验招募', hi: 'तुर्की में भर्ती DMD नैदानिक परीक्षण',
    es: 'Ensayos clínicos de DMD reclutando pacientes en Turquía', fr: 'Essais cliniques DMD recrutant des patients en Turquie',
    de: 'Klinische DMD-Studien rekrutieren Teilnehmer in der Türkei', pt: 'Ensaios clínicos de DMD recrutando pacientes na Turquia',
    ru: 'Клинические исследования DMD в Турции набирают пациентов', ar: 'تجارب سريرية لمرض دوشين قيد التجنيد في تركيا',
  },
  enrolling_by_invitation: {
    en: 'Duchenne trials enrolling by invitation in Turkey', tr: "Türkiye'de davetle hasta alan DMD klinik denemeleri",
    zh: '土耳其邀请制入组的杜氏肌营养不良症临床试验', hi: 'तुर्की में आमंत्रण द्वारा ड्यूशेन नैदानिक परीक्षण',
    es: 'Ensayos clínicos de Duchenne por invitación en Turquía', fr: 'Essais cliniques Duchenne sur invitation en Turquie',
    de: 'Klinische Duchenne-Studien nur auf Einladung in der Türkei', pt: 'Ensaios clínicos de Duchenne por convite na Turquia',
    ru: 'Клинические исследования Дюшенна по приглашению в Турции', ar: 'التجارب السريرية لمرض دوشين بدعوة في تركيا',
  },
  center_accepting: {
    en: 'DMD clinical trial centers accepting patients in Turkey', tr: "Türkiye'de hasta kabul eden DMD klinik deneme merkezleri",
    zh: '土耳其接受患者的DMD临床试验中心', hi: 'तुर्की में रोगी भर्ती करने वाले DMD नैदानिक परीक्षण केंद्र',
    es: 'Centros de ensayos clínicos de DMD que aceptan pacientes en Turquía', fr: "Centres d'essais cliniques DMD acceptant des patients en Turquie",
    de: 'DMD-Studienzentren, die Patienten in der Türkei aufnehmen', pt: 'Centros de ensaios clínicos de DMD que aceitam pacientes na Turquia',
    ru: 'Центры клинических исследований DMD, принимающие пациентов в Турции', ar: 'مراكز التجارب السريرية لمرض DMD التي تقبل المرضى في تركيا',
  },
  active: {
    en: 'active Duchenne clinical trials in Turkey', tr: "Türkiye'deki aktif DMD klinik denemeleri",
    zh: '土耳其正在进行的杜氏肌营养不良症临床试验', hi: 'तुर्की में सक्रिय ड्यूशेन नैदानिक परीक्षण',
    es: 'Estudios clínicos activos de Duchenne en Turquía', fr: 'Essais cliniques actifs sur Duchenne en Turquie',
    de: 'Aktive Duchenne-Studien in der Türkei', pt: 'Estudos clínicos ativos de Duchenne na Turquia',
    ru: 'Активные клинические исследования Дюшенна в Турции', ar: 'دراسات سريرية نشطة لمرض دوشين في تركيا',
  },
};

function nctOf(doc) {
  return doc?.nct_ids?.[0] || doc?.trial?.nctIds?.[0] || null;
}

async function main() {
  const { dir, active } = await resolveActiveSnapshot(path.join(DATA_DIR, 'index'));
  const snapshot = await loadRuntimeSnapshot(dir);
  const docById = new Map(snapshot.documents.map((d) => [d.document_id, d]));
  const embedder = new E5Embedder({ modelDir: MODEL_DIR });
  await embedder.load();
  const engine = new SearchEngine(snapshot, { embedder, options: { ...DEFAULT_SEARCH_OPTIONS } });

  function expectedFor(locale, country, statuses) {
    const candidates = snapshot.documents.filter((d) => d.source_type === 'clinical_trial'
      && d.locale === locale
      && (d.trial?.countries || []).includes(country)
      && (!statuses || statuses.includes(d.trial?.status)));
    return orderVerifiedCountryTrials(candidates).slice(0, 5).map((d) => ({ id: d.document_id, slug: d.source_id, nct: nctOf(d), status: d.trial?.status || null }));
  }

  async function runGroup(name, group, { country, statuses = null, source = 'country_listing' }) {
    const byLocale = {};
    const failures = [];
    const resultsByLocale = {};
    for (const locale of LOCALES) {
      const query = group[locale];
      const res = await engine.search(query, { locale, limit: 5, mode: 'hybrid', debug: true });
      const docs = res.results.map((r) => docById.get(r.id));
      const ncts = docs.map(nctOf);
      const statusesReturned = docs.map((d) => d?.trial?.status || null);
      const countriesReturned = docs.map((d) => d?.trial?.countries || []);
      const expected = expectedFor(locale, country, statuses).map((d) => d.nct);
      const policyCountries = res._debug?.policy?.countries || null;
      const policyStatuses = res._debug?.policy?.statuses || null;
      const policySources = res._debug?.policy?.source_types || null;
      const checks = {
        ok_status: res.status === 'ok' && docs.length > 0,
        source_clinical_trial: docs.every((d) => d?.source_type === 'clinical_trial'),
        country_filter: Array.isArray(policyCountries) && policyCountries.includes(country),
        policy_source_clinical_trial: Array.isArray(policySources) && policySources.length === 1 && policySources[0] === 'clinical_trial',
        verified_country: docs.every((d) => (d?.trial?.countries || []).includes(country)),
        statuses_match: statuses === null
          ? policyStatuses === null
          : Array.isArray(policyStatuses) && policyStatuses.length === statuses.length && statuses.every((s) => policyStatuses.includes(s))
            && docs.every((d) => statuses.includes(d?.trial?.status)),
        non_empty_unique_ncts: ncts.length > 0 && ncts.every(Boolean) && new Set(ncts).size === ncts.length,
        expected_order: JSON.stringify(ncts) === JSON.stringify(expected),
        max_five: docs.length <= 5,
      };
      for (const [check, ok] of Object.entries(checks)) if (!ok) failures.push(`${locale}:${check}`);
      if (policyStatuses && statuses && !statuses.every((s) => policyStatuses.includes(s))) failures.push(`${locale}:policy_statuses`);
      byLocale[locale] = {
        query,
        status: res.status,
        intent: res._debug?.intent?.primary || null,
        policy: { source_types: policySources, countries: policyCountries, statuses: policyStatuses },
        results: docs.map((d) => ({
          id: d?.document_id || null,
          slug: d?.source_id || null,
          nct: nctOf(d),
          status: d?.trial?.status || null,
          countries: d?.trial?.countries || [],
          updated_at: d?.modified_at || d?.published_at || null,
          url: res.results.find((x) => x.id === d?.document_id)?.url || null,
        })),
        returned_ncts: ncts,
        returned_statuses: statusesReturned,
        returned_countries: countriesReturned,
        expected_ncts: expected,
        checks,
      };
      resultsByLocale[locale] = byLocale[locale];
    }
    const canonicalNcts = resultsByLocale.en.returned_ncts;
    const consistent = LOCALES.every((loc) => JSON.stringify(resultsByLocale[loc].returned_ncts) === JSON.stringify(canonicalNcts));
    if (!consistent) failures.push('not_consistent_across_locales');
    const duplicateLocales = LOCALES.filter((loc) => {
      const ncts = resultsByLocale[loc].returned_ncts;
      return new Set(ncts).size !== ncts.length;
    });
    if (duplicateLocales.length > 0) failures.push(`duplicate_ncts_within_locale:${duplicateLocales.join(',')}`);
    const passed = failures.length === 0 && consistent;
    return {
      name,
      country,
      statuses,
      source,
      consistent_across_locales: consistent,
      canonical_ncts: canonicalNcts,
      duplicate_ncts_within_locale: duplicateLocales,
      passed,
      failures,
      by_locale: byLocale,
    };
  }

  const groups = [];
  for (const [country, group] of Object.entries(countryQueries)) {
    groups.push(await runGroup(`country_trials_${country}`, group, { country }));
  }
  groups.push(await runGroup('country_sites_TR', trSites, { country: 'TR' }));
  for (const [kind, group] of Object.entries(trStatusGroups)) {
    const statuses = kind === 'enrolling_by_invitation' ? ENROLLING
      : kind === 'active' ? ACTIVE
        : RECRUITING;
    groups.push(await runGroup(`status_${kind}_TR`, group, { country: 'TR', statuses, source: kind }));
  }

  const recruitingGroup = groups.find((g) => g.name === 'status_recruiting_TR');
  const enrollingGroup = groups.find((g) => g.name === 'status_enrolling_by_invitation_TR');
  const acceptingGroup = groups.find((g) => g.name === 'status_center_accepting_TR');
  const activeGroup = groups.find((g) => g.name === 'status_active_TR');
  const recruitingSet = new Set(recruitingGroup.canonical_ncts);
  const enrollingSet = new Set(enrollingGroup.canonical_ncts);
  const acceptingSet = new Set(acceptingGroup.canonical_ncts);
  const activeNcts = activeGroup.canonical_ncts;
  const activeStatuses = activeGroup.by_locale.en.results.map((r) => r.status);
  const separationChecks = {
    recruiting_only_recruiting_statuses: recruitingGroup.by_locale.en.results.every((r) => r.status === 'Recruiting'),
    enrolling_only_enrolling_by_invitation_statuses: enrollingGroup.by_locale.en.results.every((r) => r.status === 'EnrollingByInvitation'),
    recruiting_and_enrolling_disjoint: [...recruitingSet].every((n) => !enrollingSet.has(n)) && recruitingSet.size > 0 && enrollingSet.size > 0,
    accepting_equals_open_recruiting: acceptingSet.size === recruitingSet.size && [...acceptingSet].every((n) => recruitingSet.has(n)),
    active_uses_active_statuses_and_includes_non_recruiting: activeNcts.length > 0
      && activeStatuses.every((s) => ACTIVE.includes(s))
      && activeStatuses.some((s) => s !== 'Recruiting'),
    active_differs_from_recruiting: JSON.stringify(activeNcts) !== JSON.stringify(recruitingGroup.canonical_ncts),
  };
  const separationPassed = Object.values(separationChecks).every(Boolean);
  const passed = groups.every((g) => g.passed) && separationPassed;
  const report = {
    generatedAt: new Date().toISOString(),
    data_dir: path.relative(ROOT, DATA_DIR).replaceAll('\\', '/'),
    index_version: active.index_version,
    snapshot_dir: path.relative(ROOT, dir).replaceAll('\\', '/'),
    mode: 'hybrid',
    total_queries: groups.reduce((sum, g) => sum + Object.keys(g.by_locale).length, 0),
    groups_total: groups.length,
    groups_passed: groups.filter((g) => g.passed).length,
    consistent_country_groups: groups.filter((g) => g.country && g.source === 'country_listing').every((g) => g.consistent_across_locales),
    separation_checks: separationChecks,
    separation_passed: separationPassed,
    passed,
    failures: groups.filter((g) => !g.passed).flatMap((g) => g.failures.map((f) => `${g.name}:${f}`)),
    groups,
  };
  await mkdir(path.join(ROOT, 'local-data', 'benchmark'), { recursive: true });
  await writeFile(path.join(ROOT, 'local-data', 'benchmark', 'phase9-relevance-consistency.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  if (flag('write-docs')) {
    const docsOut = path.join(ROOT, 'docs', 'phases', 'artifacts', 'phase9-relevance-consistency.json');
    await mkdir(path.dirname(docsOut), { recursive: true });
    await writeFile(docsOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }
  console.log(JSON.stringify({
    total_queries: report.total_queries,
    groups_total: report.groups_total,
    groups_passed: report.groups_passed,
    consistent_country_groups: report.consistent_country_groups,
    separation_checks: report.separation_checks,
    passed: report.passed,
    failures: report.failures,
  }, null, 2));
  if (!report.passed) process.exitCode = 1;
}

main().catch((err) => {
  console.error('[relevance-consistency] failed:', err);
  process.exitCode = 1;
});
