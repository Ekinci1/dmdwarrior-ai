/**
 * Clinical Trials Hub adapter (read-only data contract).
 *
 * Reads only published, structured fields from the public trial page:
 *  - JSON-LD MedicalStudy: name (study title), sponsor, status, identifier (NCT)
 *  - Embedded published page data: lastUpdated (date only), createdAt (optional)
 * Never infers eligibility, enrollment, or a new trial status. If a field is absent
 * in the source (e.g. DT-DEC01 has no NCT identifier), it stays null/empty.
 */
import { decodeHtmlEntities, extractJsonLdNodes } from '../../normalize/html.js';
import { normalizeCountryName } from '../../../search/countries.js';
import { cleanText, result } from './common.js';

function typeMatches(node, type) {
  const t = node?.['@type'];
  return Array.isArray(t) ? t.includes(type) : t === type;
}

function sponsorName(sponsor) {
  const first = Array.isArray(sponsor) ? sponsor[0] : sponsor;
  if (!first) return null;
  if (typeof first === 'string') return cleanText(decodeHtmlEntities(first));
  if (typeof first === 'object') return cleanText(decodeHtmlEntities(first.name ?? ''));
  return null;
}

function statusFromNode(status) {
  if (typeof status !== 'string') return { statusUrl: null, status: null };
  const raw = status.trim();
  const code = raw.includes('/') ? raw.split('/').filter(Boolean).pop() : raw;
  return { statusUrl: raw, status: code ? cleanText(code) : null };
}

function extractNctIds(node) {
  const ids = new Set();
  for (const item of Array.isArray(node.identifier) ? node.identifier : [node.identifier]) {
    const s = typeof item === 'string' ? item : item?.value;
    if (typeof s === 'string' && /^NCT\d{8}$/.test(s.trim())) ids.add(s.trim());
  }
  return [...ids].sort();
}

// Verified country metadata from the trial page's JSON-LD studyLocation list
// (localized Country names mapped to canonical ISO 3166-1 alpha-2 ids).
function extractStudyCountries(node) {
  const raw = Array.isArray(node?.studyLocation) ? node.studyLocation : (node?.studyLocation ? [node.studyLocation] : []);
  const ids = new Set();
  for (const loc of raw) {
    let name = null;
    if (typeof loc === 'string') name = loc;
    else if (loc && typeof loc === 'object') {
      if (typeof loc.name === 'string') name = loc.name;
      else if (typeof loc.address?.addressCountry === 'string') name = loc.address.addressCountry;
    }
    if (!name) continue;
    const id = normalizeCountryName(decodeHtmlEntities(name));
    if (id) ids.add(id);
  }
  return [...ids].sort();
}

function publishedDate(html, key) {
  // Escaped JSON values inside the framework's published payload, e.g. \"lastUpdated\":\"2026-12-17\".
  // The same key also appears with a UI label value ("Last updated"); skip those and
  // return the first ISO date value.
  const re = new RegExp(`\\\\?"${key}\\\\?"\\s*:\\s*\\\\?"([^"\\\\]+)`, 'gi');
  let m;
  while ((m = re.exec(html)) !== null) {
    const raw = m[1].trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw;
  }
  return null;
}

export function extractClinicalTrial(html) {
  try {
    const nodes = extractJsonLdNodes(html);
    const study = nodes.find((n) => typeMatches(n, 'MedicalStudy')) ?? null;
    const issues = [];
    let trial = null;
    let publishedAt = null;
    let updatedAt = null;

    if (study) {
      const studyTitle = cleanText(decodeHtmlEntities(study.name ?? ''), 400);
      const sponsor = sponsorName(study.sponsor);
      const { statusUrl, status } = statusFromNode(study.status);
      const nctIds = extractNctIds(study);
      const countries = extractStudyCountries(study);
      if (!studyTitle) issues.push('missing_study_title');
      if (!sponsor) issues.push('missing_sponsor');
      if (!status) issues.push('missing_status');
      trial = { studyTitle, sponsor, status, statusUrl, nctIds, ...(countries.length > 0 ? { countries } : {}) };
    } else {
      issues.push('missing_medical_study_jsonld');
    }

    publishedAt = publishedDate(html, 'createdAt');
    updatedAt = publishedDate(html, 'lastUpdated');

    return result('clinical_trial', { trial, publishedAt, updatedAt }, issues);
  } catch {
    return result('clinical_trial', { trial: null, publishedAt: null, updatedAt: null }, ['adapter_exception']);
  }
}
