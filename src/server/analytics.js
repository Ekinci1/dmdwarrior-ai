/**
 * Phase 9 Google Analytics 4 configuration and consent eligibility (server side).
 *
 * Mirrors the shared DMDWarrior GA4 property (G-K8M49QXNXQ) used by the other
 * tools, with stricter fail-closed behavior for the AI app:
 *  - configuration lives in data/google-analytics.json (enabled must be
 *    explicitly true and the measurement ID must match G-XXXXXXXXXX);
 *  - GA is only eligible on the 10 public standalone landing routes after the
 *    client obtains explicit visitor consent; this endpoint only answers
 *    whether the deployment/visitor is eligible, it is NOT consent itself;
 *  - known internal/excluded visitors (GA_EXCLUDED_IPS), the shared
 *    dmd_exclude_ga=1 cookie, and Global Privacy Control (Sec-GPC: 1) disable
 *    GA entirely;
 *  - no request bodies, queries, IPs or diagnostics are logged or returned.
 *
 * This module performs no network I/O and sets no cookies.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_GA_MEASUREMENT_ID = 'G-K8M49QXNXQ';
export const GA_CONFIG_RELATIVE_PATH = 'data/google-analytics.json';
export const GA_EXCLUDE_COOKIE = 'dmd_exclude_ga';

const MEASUREMENT_ID_PATTERN = /^G-[A-Z0-9]{10}$/;

export function cleanMeasurementId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return MEASUREMENT_ID_PATTERN.test(id) ? id : null;
}

export function normalizeClientIp(value) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) return '';
  return trimmed.startsWith('::ffff:') ? trimmed.slice('::ffff:'.length) : trimmed;
}

export function parseExcludedAnalyticsIps(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const list = raw.split(',').map(normalizeClientIp).filter(Boolean);
  return [...new Set(list)];
}

export function isAnalyticsExcludedByCookie(cookieHeader) {
  if (typeof cookieHeader !== 'string' || !cookieHeader) return false;
  return cookieHeader
    .split(';')
    .some((part) => part.trim() === `${GA_EXCLUDE_COOKIE}=1`);
}

export function resolveClientIp(getHeader) {
  if (typeof getHeader !== 'function') return '';
  for (const name of ['cf-connecting-ip', 'true-client-ip', 'x-real-ip']) {
    const value = normalizeClientIp(getHeader(name));
    if (value) return value;
  }
  const forwarded = getHeader('x-forwarded-for');
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return normalizeClientIp(forwarded.split(',')[0]);
  }
  return '';
}

export function isExcludedAnalyticsIp(ip, excludedIps) {
  const normalized = normalizeClientIp(ip);
  if (!normalized || !Array.isArray(excludedIps) || excludedIps.length === 0) return false;
  return excludedIps.some((entry) => normalizeClientIp(entry) === normalized);
}

function parseEnabled(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  return !['0', 'false', 'no', 'off'].includes(String(raw).trim().toLowerCase());
}

/**
 * Load GA configuration synchronously at startup.
 * Explicit env overrides win: GA_ENABLED=false disables; GA_MEASUREMENT_ID can
 * override the file (and must be valid, otherwise GA stays disabled).
 * Missing/invalid configuration fails closed.
 */
export function loadAnalyticsConfig({ rootDir = process.cwd(), env = process.env } = {}) {
  let fileConfig = {};
  try {
    const raw = readFileSync(path.join(rootDir, GA_CONFIG_RELATIVE_PATH), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) fileConfig = parsed;
  } catch {
    fileConfig = {};
  }
  const enabled = parseEnabled(env.GA_ENABLED, fileConfig.enabled === true);
  const configuredId = env.GA_MEASUREMENT_ID
    || env.NEXT_PUBLIC_GA_MEASUREMENT_ID
    || fileConfig.measurementId;
  const measurementId = cleanMeasurementId(configuredId);
  return Object.freeze({
    enabled: enabled && measurementId !== null,
    measurementId,
    excludedIps: Object.freeze(parseExcludedAnalyticsIps(env.GA_EXCLUDED_IPS)),
  });
}

/**
 * Decide whether this deployment/visitor is eligible for the GA consent prompt.
 * Any missing/invalid config, opt-out signal, excluded visitor, or GPC header
 * fails closed. Consent itself is collected separately in the browser.
 * @returns {{load:false} | {load:true, measurementId:string}}
 */
export function buildAnalyticsConsentPayload(analytics, getHeader) {
  if (!analytics || analytics.enabled !== true) return { load: false };
  const measurementId = cleanMeasurementId(analytics.measurementId);
  if (!measurementId) return { load: false };
  if (typeof getHeader === 'function') {
    if (String(getHeader('sec-gpc') || '').trim() === '1') return { load: false };
    if (isAnalyticsExcludedByCookie(getHeader('cookie'))) return { load: false };
    if (isExcludedAnalyticsIp(resolveClientIp(getHeader), analytics.excludedIps)) return { load: false };
  }
  return { load: true, measurementId };
}
