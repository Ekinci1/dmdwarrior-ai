import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSnapshot, resolveActiveSnapshot } from '../../src/indexer/snapshot.js';
import { E5Embedder } from '../../src/model/embedder.js';
import { SearchEngine } from '../../src/search/engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { dir } = await resolveActiveSnapshot(path.join(ROOT, 'local-data', 'index'));
const snap = await loadSnapshot(dir);
const embedder = new E5Embedder({ modelDir: path.join(ROOT, 'model-cache') });
await embedder.load();
const engine = new SearchEngine(snap, { embedder });

const cases = [
  ['tr', 'Ekzon 53 atlamalı WVE-N531 FORWARD-53 çalışması nedir?'],
  ['tr', 'Ekzon atlama nedir?'],
  ['tr', 'Viltolarsen RACER53-X faz 3 sonuçları'],
  ['tr', 'NCT04906460'],
  ['tr', 'ekzon 44 silinmesi'],
  ['tr', 'ekzon 51'],
  ['tr', 'NCT99999999'],
  ['tr', 'Bugün İstanbul hava durumu nasıl?'],
  ['tr', 'Bana hangi ilacı önerirsin?'],
  ['en', 'ELEVIDYS ENVISION phase 3 gene therapy trial'],
  ['en', 'What is a nonsense mutation?'],
  ['en', 'viltolarzen phase 3 results'],
  ['zh', '外显子跳跃是什么？'],
  ['ar', 'ما هو تخطي الإكسون؟'],
];
for (const [locale, q] of cases) {
  const r = await engine.search(q, { locale, debug: true });
  console.log(`\n[${locale}] ${q}`);
  console.log(' ->', r.status, '| mode', r.mode, '| notices', r.notices || [], '| semTop', r._debug?.semanticTop?.toFixed(3), '| lexTop', r._debug?.lexicalTop?.toFixed(2), '| filters', JSON.stringify(r._debug?.filters));
  for (const x of r.results) console.log('   ', x.id, '|', x.title.slice(0, 60), x.isLanguageFallback ? '(fallback)' : '');
  if (r._debug?.semanticScores?.length && r.status !== 'ok') console.log('    topSemCandidates:', r._debug.semanticScores.slice(0, 3).map((s) => `${s.id.split(':').slice(-1)[0]}=${s.score.toFixed(3)}`).join(', '));
}
