/**
 * Deterministic paragraph/sentence-based chunking for E5 input limits.
 * Chunks stay well below the 512-token model limit for all supported scripts
 * (CJK uses a smaller character budget because one character is often one token).
 */
const SENTENCE_SPLIT = /(?<=[.!?。！？।])\s+/u;

function splitLongParagraph(paragraph, maxChars) {
  const sentences = paragraph.split(SENTENCE_SPLIT).flatMap((s) => (s.length > maxChars ? hardSlice(s, maxChars) : [s]));
  return sentences;
}

function hardSlice(text, maxChars) {
  const parts = [];
  for (let i = 0; i < text.length; i += maxChars) parts.push(text.slice(i, i + maxChars));
  return parts;
}

/**
 * @param {string} text normalized plain text (newline separated paragraphs)
 * @param {{maxChars?: number, maxChunks?: number}} [options]
 * @returns {string[]}
 */
export function chunkText(text, { maxChars = 700, maxChunks = 5 } = {}) {
  if (!text || !text.trim()) return [];
  const units = [];
  for (const rawLine of text.split(/\r?\n+/)) {
    const line = rawLine.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (line.length <= maxChars) units.push(line);
    else units.push(...splitLongParagraph(line, maxChars));
  }

  const chunks = [];
  let current = '';
  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };
  for (const unit of units) {
    if (!current) {
      current = unit;
    } else if (current.length + 1 + unit.length <= maxChars) {
      current += (/\p{Script=Han}/u.test(current) ? '' : ' ') + unit;
    } else {
      flush();
      current = unit;
    }
  }
  flush();
  return chunks.slice(0, maxChunks);
}
