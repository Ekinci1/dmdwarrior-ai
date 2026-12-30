/**
 * Exon Deletion Tool adapter (read-only data contract).
 * Verifies the published WebApplication metadata and collects only published,
 * inventory-verified related information links from the tool page's main content.
 * It never performs or returns mutation analysis (that stays inside the tool).
 */
import { decodeHtmlEntities, extractJsonLdNodes } from '../../normalize/html.js';
import { cleanText, normalizeUrlKey, result } from './common.js';

const ALLOWED_HOST = 'dmdwarrior.com';
const MAX_RELATED_LINKS = 6;

function typeMatches(node, type) {
  const t = node?.['@type'];
  return Array.isArray(t) ? t.includes(type) : t === type;
}

function extractRelatedLinks(html, currentUrl, inventoryUrlSet) {
  if (!inventoryUrlSet || inventoryUrlSet.size === 0) return [];
  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const scope = mainMatch ? mainMatch[1] : html;
  const selfKey = normalizeUrlKey(currentUrl);
  const links = [];
  const seen = new Set();
  for (const m of scope.matchAll(/href=["'](https:\/\/dmdwarrior\.com[^"'#?]*)["']/gi)) {
    let raw = decodeHtmlEntities(m[1]);
    let parsed;
    try { parsed = new URL(raw); } catch { continue; }
    if (parsed.protocol !== 'https:' || parsed.hostname !== ALLOWED_HOST) continue;
    // Tool's own pages / language switcher are not "related info links".
    if (parsed.pathname.startsWith('/duchenne-exon-deletion-tool')) continue;
    const key = normalizeUrlKey(raw);
    if (key === selfKey || seen.has(key)) continue;
    if (!inventoryUrlSet.has(key)) continue; // only published, verified inventory URLs
    seen.add(key);
    links.push(key);
    if (links.length >= MAX_RELATED_LINKS) break;
  }
  return links;
}

export function extractExonTool(html, { url = null, inventoryUrlSet = null } = {}) {
  try {
    const nodes = extractJsonLdNodes(html);
    const app = nodes.find((n) => typeMatches(n, 'WebApplication')) ?? null;
    const issues = [];
    if (!app) {
      issues.push('missing_web_application_jsonld');
      return result('exon_tool', { tool: null }, issues);
    }
    const name = cleanText(decodeHtmlEntities(app.name ?? ''), 200);
    const description = cleanText(decodeHtmlEntities(app.description ?? ''), 600);
    const applicationCategory = cleanText(app.applicationCategory ?? '');
    if (!name) issues.push('missing_tool_name');
    if (!description) issues.push('missing_tool_description');
    const relatedLinks = extractRelatedLinks(html, url ?? app.url ?? '', inventoryUrlSet);
    return result('exon_tool', {
      tool: { name, description, applicationCategory, relatedLinks },
    }, issues);
  } catch {
    return result('exon_tool', { tool: null }, ['adapter_exception']);
  }
}
