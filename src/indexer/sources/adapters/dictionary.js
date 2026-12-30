/**
 * Duchenne Dictionary adapter (read-only data contract).
 * Extracts the published DefinedTerm JSON-LD fields: term name and definition.
 * The real URL and locale come from the verified page record/inventory.
 */
import { decodeHtmlEntities, extractJsonLdNodes } from '../../normalize/html.js';
import { cleanText, result } from './common.js';

function typeMatches(node, type) {
  const t = node?.['@type'];
  return Array.isArray(t) ? t.includes(type) : t === type;
}

export function extractDictionaryTerm(html) {
  try {
    const nodes = extractJsonLdNodes(html);
    const defined = nodes.find((n) => typeMatches(n, 'DefinedTerm')) ?? null;
    const issues = [];
    let term = null;
    if (defined) {
      const name = cleanText(decodeHtmlEntities(defined.name ?? ''), 200);
      const definition = cleanText(decodeHtmlEntities(defined.description ?? ''), 600);
      if (!name) issues.push('missing_term_name');
      if (!definition) issues.push('missing_definition');
      term = { name, definition };
    } else {
      issues.push('missing_defined_term_jsonld');
    }
    return result('dictionary', { term }, issues);
  } catch {
    return result('dictionary', { term: null }, ['adapter_exception']);
  }
}
