#!/usr/bin/env node
/**
 * Pre-deployment embedding token coverage verification.
 *
 * Tokenizes every indexed chunk embed input (title + "\n" + chunk text, plus
 * the E5 "passage: " prefix) with the real local E5 tokenizer, without
 * truncation, and proves no input exceeds E5_MAX_TOKENS (so truncation:true in
 * the embedder cannot silently drop tokens).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AutoTokenizer } from '@huggingface/transformers';
import { E5_MAX_TOKENS, E5_MODEL_ID, configureLocalModelEnv } from '../../src/model/embedder.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
function argv(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const snapshotDir = path.resolve(ROOT, argv('snapshot', 'local-data/index/snapshots/live-20270101T081714Z'));
const modelDir = path.resolve(ROOT, argv('model-dir', 'model-cache'));
const outPath = path.resolve(ROOT, argv('out', 'docs/phases/artifacts/phase9-embedding-token-coverage.json'));

configureLocalModelEnv(modelDir);
const tokenizer = await AutoTokenizer.from_pretrained(E5_MODEL_ID, { local_files_only: true });
const docs = JSON.parse(await readFile(path.join(snapshotDir, 'documents.json'), 'utf8'));
const chunks = JSON.parse(await readFile(path.join(snapshotDir, 'chunks.json'), 'utf8'));
const docById = new Map(docs.map((d) => [d.document_id, d]));

const perLocale = {};
const longest = [];
let totalInputs = 0;
let exceeded = 0;
let maxTokens = 0;
let maxChunkOnlyTokens = 0;
const started = Date.now();
let processed = 0;

for (const chunk of chunks) {
  const doc = docById.get(chunk.document_id);
  if (!doc) continue;
  const fullInput = `passage: ${doc.title}\n${chunk.text}`;
  const chunkOnly = `passage: ${chunk.text}`;
  const fullOut = await tokenizer(fullInput, { truncation: false, padding: false });
  const chunkOut = await tokenizer(chunkOnly, { truncation: false, padding: false });
  const fullLen = Number(fullOut.input_ids.dims?.[1] ?? 0);
  const chunkLen = Number(chunkOut.input_ids.dims?.[1] ?? 0);
  const locale = doc.locale || 'unknown';
  if (!perLocale[locale]) perLocale[locale] = { chunks: 0, max_tokens: 0, max_chunk_only_tokens: 0, over_limit: 0, avg_tokens: 0, token_sum: 0 };
  const cell = perLocale[locale];
  cell.chunks++;
  cell.token_sum += fullLen;
  cell.max_tokens = Math.max(cell.max_tokens, fullLen);
  cell.max_chunk_only_tokens = Math.max(cell.max_chunk_only_tokens, chunkLen);
  if (fullLen > E5_MAX_TOKENS) {
    cell.over_limit++;
    exceeded++;
  }
  maxTokens = Math.max(maxTokens, fullLen);
  maxChunkOnlyTokens = Math.max(maxChunkOnlyTokens, chunkLen);
  totalInputs++;
  if (longest.length < 20 || fullLen > longest[longest.length - 1].tokens) {
    longest.push({
      tokens: fullLen, chunk_only_tokens: chunkLen, locale, document_id: doc.document_id,
      chunk_id: chunk.chunk_id, chunk_chars: [...String(chunk.text)].length,
      title_chars: [...String(doc.title || '')].length,
    });
    longest.sort((a, b) => b.tokens - a.tokens);
    if (longest.length > 20) longest.length = 20;
  }
  processed++;
  if (processed % 10000 === 0) {
    console.error(`[token-check] ${processed}/${chunks.length} max=${maxTokens} exceeded=${exceeded} ms=${Date.now() - started}`);
  }
}

for (const cell of Object.values(perLocale)) {
  cell.avg_tokens = cell.chunks > 0 ? Number((cell.token_sum / cell.chunks).toFixed(2)) : 0;
  delete cell.token_sum;
}
const summary = {
  model: E5_MODEL_ID,
  max_tokens_limit: E5_MAX_TOKENS,
  snapshot: JSON.parse(await readFile(path.join(snapshotDir, 'manifest.json'), 'utf8')).index_version || null,
  chunks_checked: totalInputs,
  max_input_tokens: maxTokens,
  max_chunk_only_tokens: maxChunkOnlyTokens,
  chunks_over_limit: exceeded,
  all_within_limit: exceeded === 0 && maxTokens <= E5_MAX_TOKENS,
  tokenization_includes_e5_prefix_and_special_tokens: true,
  per_locale: perLocale,
  longest_inputs: longest,
  duration_ms: Date.now() - started,
  note: 'Real tokenizer from local model-cache used with truncation:false; input is exactly "passage: " + title + "\\n" + chunk.text as passed to E5 embedPassages.',
};
const artifact = {
  generatedAt: new Date().toISOString(),
  scope: 'Pre-deployment embedding token coverage check on full-coverage snapshot (local, offline)',
  summary,
};
await mkdir(path.dirname(outPath), { recursive: true });
await writeFile(outPath, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(summary, null, 2));
if (!summary.all_within_limit) process.exitCode = 1;
