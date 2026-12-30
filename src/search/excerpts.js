/**
 * Safe source excerpt selection (Phase 9).
 * - Uses only the published chunk text; never synthesizes or rewrites text.
 * - Returns a complete sentence (or null when no complete sentence fits).
 * - Preserves negations/qualifiers because the whole sentence is kept verbatim.
 */
import { open } from 'node:fs/promises';

export const EXCERPT_MAX_CODE_POINTS = 240;

const SENTENCE_SPLIT_RE = /[^.!?。！？؟\n]+(?:[.!?。！？؟]+|$)/gu;
const SENTENCE_END_RE = /[.!?。！？؟]["'”’»)\]]*\s*$/u;

export function splitCompleteSentences(text) {
  const raw = String(text ?? '');
  if (!raw.trim()) return [];
  const out = [];
  const matches = raw.match(SENTENCE_SPLIT_RE) || [];
  for (const piece of matches) {
    const trimmed = piece.trim();
    if (!trimmed) continue;
    // Require complete sentence punctuation; a bare trailing fragment is not shown.
    if (!SENTENCE_END_RE.test(trimmed)) continue;
    out.push(trimmed);
  }
  return out;
}

/**
 * Pick the single complete sentence with the strongest query-token overlap.
 * @param {string} text published chunk text
 * @param {string[]} queryTokens tokenized query terms
 * @param {{maxCodePoints?: number}} [options]
 * @returns {string|null} verbatim sentence or null
 */
export function selectSafeExcerpt(text, queryTokens = [], { maxCodePoints = EXCERPT_MAX_CODE_POINTS } = {}) {
  const sentences = splitCompleteSentences(text);
  if (sentences.length === 0) return null;
  const tokens = [...new Set((Array.isArray(queryTokens) ? queryTokens : []).map((t) => String(t).toLowerCase()).filter(Boolean))];
  let best = null;
  let bestScore = 0;
  for (const sentence of sentences) {
    if (Array.from(sentence).length > maxCodePoints) continue;
    if (best === null) best = sentence;
    const lower = sentence.toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (lower.includes(token)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = sentence;
    }
  }
  if (best === null) return null;
  if (tokens.length > 0 && bestScore === 0) return null;
  return best;
}

/**
 * Read one chunk text lazily from the snapshot excerpts sidecar.
 * @param {{offsets: number[][], binPath?: string, buffer?: Buffer|Uint8Array}|null} excerpts
 * @param {number} chunkIndex
 */
export async function readExcerptChunk(excerpts, chunkIndex) {
  if (!excerpts || !Array.isArray(excerpts.offsets)) return null;
  const range = excerpts.offsets[chunkIndex];
  if (!Array.isArray(range) || range.length !== 2) return null;
  const [offset, length] = range;
  if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0) return null;
  if (excerpts.buffer) {
    if (offset + length > excerpts.buffer.length) return null;
    return Buffer.from(excerpts.buffer).subarray(offset, offset + length).toString('utf8');
  }
  if (excerpts.binPath) {
    let handle;
    try {
      handle = await open(excerpts.binPath, 'r');
      const buf = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buf, 0, length, offset);
      if (bytesRead !== length) return null;
      return buf.toString('utf8');
    } catch {
      return null;
    } finally {
      if (handle) await handle.close().catch(() => {});
    }
  }
  if (Array.isArray(excerpts.texts)) return typeof excerpts.texts[chunkIndex] === 'string' ? excerpts.texts[chunkIndex] : null;
  return null;
}
