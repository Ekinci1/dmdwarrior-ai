/**
 * URL safety helpers for source fetching and result validation.
 * Rules: HTTPS only, exact host allowlist, no embedded credentials, no fragments.
 */
export function parseAllowedUrl(input, allowedHosts) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error(`Invalid URL: ${String(input).slice(0, 120)}`);
  }
  if (url.protocol !== 'https:') throw new Error(`URL must use https: ${url.href}`);
  if (url.username || url.password) throw new Error('URL credentials are not allowed');
  if (!Array.isArray(allowedHosts) || allowedHosts.length === 0) {
    throw new Error('No allowed hosts configured');
  }
  if (!allowedHosts.includes(url.hostname)) {
    throw new Error(`Host not allowed: ${url.hostname}`);
  }
  url.hash = '';
  return url;
}

export function isAllowedUrl(input, allowedHosts) {
  try {
    parseAllowedUrl(input, allowedHosts);
    return true;
  } catch {
    return false;
  }
}

/** Validate a URL that will be shown to users as a result link. */
export function validateResultUrl(input, allowedHosts) {
  const url = parseAllowedUrl(input, allowedHosts);
  // Public DMDWarrior pages must not point to admin, login, feeds, or search endpoints.
  const p = url.pathname.toLowerCase();
  const blocked = ['/wp-admin', '/wp-login.php', '/feed', '/xmlrpc.php', '/wp-json'];
  if (blocked.some((b) => p === b || p.startsWith(b + '/') || p.startsWith(b))) {
    throw new Error(`URL path is not a public content page: ${url.pathname}`);
  }
  if (url.searchParams.has('s')) throw new Error('URL is a search results page');
  return url;
}
