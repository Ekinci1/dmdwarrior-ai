/**
 * Dispatcher for the three DMDWarrior app data contracts (Phase 4).
 * Adapters are pure, never throw, and are isolated per source type so a malformed
 * or unavailable app page can never block indexing/search of other content types.
 */
import { extractClinicalTrial } from './clinical-trial.js';
import { extractDictionaryTerm } from './dictionary.js';
import { extractExonTool } from './exon-tool.js';

export const APP_ADAPTER_NAMES = ['clinical_trial', 'dictionary', 'exon_tool'];

export function runAppAdapter({ source_type: sourceType, html, url = null, inventoryUrlSet = null }) {
  try {
    if (sourceType === 'clinical_trial') return extractClinicalTrial(html);
    if (sourceType === 'dictionary') return extractDictionaryTerm(html);
    if (sourceType === 'tool') return extractExonTool(html, { url, inventoryUrlSet });
  } catch {
    return { adapter: sourceType, ok: false, issues: ['adapter_exception'] };
  }
  return { adapter: null, ok: false, issues: ['no_adapter'] };
}
