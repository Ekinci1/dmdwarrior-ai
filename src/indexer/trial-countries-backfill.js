/**
 * Pure helpers for the production-safe trial country metadata backfill.
 *
 * The backfill uses the production DATA_DIR record store and active snapshot as
 * the base; it only merges verified `trial.countries` into existing clinical
 * trial records (never replaces records, titles, chunks, dates or snapshot data
 * from a local checkout).
 */
import { extractClinicalTrial } from './sources/adapters/clinical-trial.js';

export function normalizeCountryList(values) {
  const list = Array.isArray(values) ? values : [];
  return [...new Set(list
    .map((v) => (typeof v === 'string' ? v.trim().toUpperCase() : ''))
    .filter((v) => /^[A-Z]{2}$/.test(v)))].sort();
}

/** Extract verified ISO country ids from a published Clinical Trials Hub page. */
export function extractVerifiedCountriesFromHtml(html) {
  const ext = extractClinicalTrial(html);
  if (!ext.ok || !ext.trial) {
    return { ok: false, hasStudy: false, countries: [], issues: ext.issues || ['clinical_trial_adapter_failed'] };
  }
  const countries = normalizeCountryList(ext.trial.countries);
  if (countries.length === 0) {
    return { ok: false, hasStudy: true, countries: [], issues: ['missing_verified_study_locations'] };
  }
  return { ok: true, hasStudy: true, countries, issues: ext.issues || [] };
}

/**
 * Merge verified countries into one clinical trial record. Only `trial.countries`
 * is changed; all other record fields (current production content, chunks,
 * dates, nct ids, app contract) stay byte-for-byte equivalent as values.
 */
export function mergeTrialCountries(record, countries) {
  const normalized = normalizeCountryList(countries);
  if (!record || record.source_type !== 'clinical_trial' || !record.trial || typeof record.trial !== 'object') {
    return { changed: false, reason: 'missing_trial_metadata', record };
  }
  if (normalized.length === 0) return { changed: false, reason: 'no_verified_countries', record };
  const current = normalizeCountryList(record.trial.countries);
  if (JSON.stringify(current) === JSON.stringify(normalized)) {
    return { changed: false, reason: 'unchanged', record, countries: normalized };
  }
  return {
    changed: true,
    reason: current.length > 0 ? 'updated' : 'added',
    countries: normalized,
    before: current,
    record: { ...record, trial: { ...record.trial, countries: normalized } },
  };
}

/**
 * Group clinical trial records by translation group (one published trial has
 * one record per locale). The English record URL is preferred as the single
 * verified source page for the trial; all locale records receive the same
 * verified ISO country set.
 */
export function groupTrialRecords(records) {
  const groups = new Map();
  for (const rec of records) {
    if (!rec || rec.source_type !== 'clinical_trial') continue;
    const key = rec.translation_group_id || `clinical_trial:${rec.source_id}`;
    if (!groups.has(key)) groups.set(key, { key, translation_group_id: key, source_id: rec.source_id, records: [] });
    groups.get(key).records.push(rec);
  }
  const result = [];
  for (const group of [...groups.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    const sorted = [...group.records].sort((a, b) => (a.document_id < b.document_id ? -1 : a.document_id > b.document_id ? 1 : 0));
    const preferred = sorted.find((r) => r.locale === 'en' && r.url) || sorted.find((r) => r.url) || sorted[0];
    result.push({
      translation_group_id: group.key,
      source_id: group.source_id,
      fetch_url: preferred?.url || null,
      locale_records: sorted.length,
      documents: sorted.map((r) => ({ document_id: r.document_id, locale: r.locale, url: r.url })),
      records: sorted,
    });
  }
  return result;
}
