/** Shared helpers for source-app adapters (Clinical Trials, Dictionary, Exon Tool). */
export function cleanText(value, maxLen = null) {
  if (typeof value !== 'string') return null;
  const s = value.replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return maxLen && s.length > maxLen ? s.slice(0, maxLen).trimEnd() : s;
}

export function asArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

export function normalizeUrlKey(input) {
  try {
    const u = new URL(input);
    const p = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.origin}${p}`;
  } catch {
    return String(input).replace(/\/+$/, '');
  }
}

export function result(adapter, fields, issues = []) {
  return {
    adapter,
    ok: issues.length === 0,
    issues,
    ...fields,
  };
}
