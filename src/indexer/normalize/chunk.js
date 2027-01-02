/**
 * Deterministic adaptive content chunking (Phase 9 full-content index fix).
 *
 * - Dynamic chunk count based on cleaned main-text length (no fixed maxChunks:5 loss).
 * - Preserves paragraph, heading and sentence boundaries where possible; long
 *   sentences are split at word boundaries (or character boundaries for CJK)
 *   with controlled overlap only when a single unit must be split.
 * - Removes navigation/footer/CTA/boilerplate lines before indexing without
 *   stripping substantive article sentences.
 * - Honours an explicit safety cap; any residual truncation is reported in the
 *   returned metadata (never silent).
 * - Keeps the legacy chunkText() wrapper for backwards-compatible callers/tests.
 */

export const CHUNKING_VERSION = 'adaptive-full-v1';
export const CURRENT_CHUNKING_VERSION = CHUNKING_VERSION;
export const DEFAULT_MAX_CHARS = 700;
export const ZH_MAX_CHARS = 420;
export const DEFAULT_MAX_CHUNKS_SAFETY = 128;
export const DEFAULT_OVERLAP_CHARS = 80;

const SENTENCE_SPLIT_RE = /[^.!?。！？؟।॥]+(?:[.!?。！？؟।॥]+["'”’»)\]]*|$)/gu;
const SENTENCE_SPLIT_GLOBAL_RE = () => new RegExp(SENTENCE_SPLIT_RE.source, SENTENCE_SPLIT_RE.flags);

export function maxCharsForLocale(locale = 'en') {
  return locale === 'zh' ? ZH_MAX_CHARS : DEFAULT_MAX_CHARS;
}

// Common abbreviations/initials that must not end a sentence when followed by
// another sentence fragment (e.g. "U. S. Food and Drug Administration").
const ABBREV_END_RE = /(?:\b(?:U\.S|U\.K|Dr|Mr|Mrs|Ms|Prof|No|vs|etc|e\.g|i\.e|St|Jr|Sr)|[A-Z]|\d)\.$/u;

/**
 * Split text into complete sentence spans (10-locale punctuation). Abbreviation
 * splits such as "U.S." or "Dr." are merged back into the same span.
 * @param {string} text
 * @returns {Array<{text:string,start:number,end:number}>}
 */
export function splitSentenceSpans(text) {
  const s = String(text ?? '');
  const out = [];
  if (!s) return out;
  const re = SENTENCE_SPLIT_GLOBAL_RE();
  let m;
  while ((m = re.exec(s)) !== null) {
    const raw = m[0];
    if (!raw) {
      if (m.index === re.lastIndex) re.lastIndex++;
      continue;
    }
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    const start = m.index + lead;
    const end = start + trimmed.length;
    if (!trimmed) continue;
    const prev = out[out.length - 1];
    if (prev && ABBREV_END_RE.test(prev.text)) {
      // Merge abbreviation fragments (e.g. "U.S." / "Dr.") into the previous
      // span; keep the original source span so coverage stays exact.
      const merged = s.slice(prev.start, end).trim();
      prev.text = merged;
      prev.end = prev.start + merged.length;
      continue;
    }
    out.push({ text: trimmed, start, end });
  }
  return out;
}

const BRACKET_LINK_RE = /\s*\[(?:Read [Mm]ore|Learn More|Also Read|Related|Daha Fazlasını Okuyun|Daha fazla bilgi edinin|Bunu da Okuyun|Lire plus|En savoir plus|Mehr lesen|Leer más|Leia mais|Подробнее|Читать далее|اقرأ المزيد|और पढ़ें|阅读更多|相关阅读|推荐阅读|了解更多)[^\u005D]*\]/giu;
const SHARE_PHRASE_RE = /(?:Share via WhatsApp|Compartir por WhatsApp|Compartilhar pelo WhatsApp|Partager sur WhatsApp|Über WhatsApp teilen|WhatsApp ile Paylaş|WhatsApp पर साझा करें|通过 WhatsApp 分享|Поделиться в WhatsApp|المشاركة عبر واتساب)\s*/giu;
const NAV_LINE_RE = /^\s*(?:table of contents|contents|içindekiler|目录|目錄|अनुक्रमणिका|المحتويات|sommaire|inhalt|índice|contenido|содержание)\s*[-:]?\s*$/iu;
const FOLLOW_LINE_RE = /(?:^|\s)[-–—]?\s*(?:Follow Us|Bizi takip edin|Suivez-nous|Folgen Sie uns|Síguenos|Síganos|Siga-nos|Подписывайтесь|تابعنا|हमें फॉलो करें)\s*[-–—]?/giu;

// Anchored whole-sentence boilerplate (support CTA, social follow, related-link
// labels). Anchoring/limiting to these UI sentences avoids removing substantive
// article sentences that merely contain words such as "risk" or "donate".
const BOILERPLATE_LINE_RE = /^(?:[-–—]\s*)?(?:Support (?:Us|Our Mission|DMDWarrior|is voluntary)|Protect Our Independence|Keep our independence|Help us keep\b|Make a Donation|Donate(?: now)?\b|Follow Us|Our mission|Read [Mm]ore\b|Learn More\b|Also Read\b|Related\s*:|Lire plus\b|En savoir plus\b|Mehr lesen\b|Leer más\b|Leia mais\b|Подробнее\b|Читать далее\b|اقرأ المزيد\b|और पढ़ें\b|阅读更多\b|相关阅读\b|推荐阅读\b|了解更多\b|Destekleyin\b|Destek gönüllüdür\b|Misyonumuzu\b|Bağımsızlığımızı\b|Bizi takip edin\b|DMDWarrior'ı Destekleyin\b|Erişim her zaman ücretsizdir\b|Daha fazla bilgi edinin\s*:|Daha Fazlasını Okuyun\b|Bunu da Okuyun\b|Unterstützen\b|Unsere Mission\b|Spenden\b|Folgen Sie uns\b|Faites un don\b|Soutenez\b|Suivez-nous\b|Protégez notre indépendance\b|Apóyanos\b|Síguenos\b|Síganos\b|Apoya nuestra misión\b|Apoye nuestra misión\b|Protege nuestra independencia\b|Apoie\b|Siga-nos\b|Apoie nossa missão\b|Proteja nossa independência\b|Поддержите\b|Подписывайтесь\b|Пожертвовать\b|تبرع\b|ادعم\b|تابعنا\b|捐助\b|支持我们\b|关注我们\b|सहायता\b|स्वैच्छिक\b|हमें फॉलो\b|दान\b)/iu;

function compactCount(text) {
  return String(text ?? '').replace(/\s+/gu, '').length;
}

/**
 * Clean extracted main text before indexing: remove inline related-link
 * brackets, share widgets, navigation/contents headings and whole UI CTA/footer
 * lines while preserving all substantive article lines and sentences.
 * @param {string} rawText
 * @param {{locale?: string}} [options]
 */
export function cleanMainTextForIndexing(rawText, { locale = 'en' } = {}) {
  void locale;
  const raw = String(rawText ?? '');
  if (!raw.trim()) {
    return { text: '', raw_chars: raw.length, cleaned_chars: 0, removed_chars: 0, removed_lines: 0, removed_sentences: 0 };
  }
  const keptLines = [];
  let removedLines = 0;
  let removedSentences = 0;
  for (const rawLine of raw.split(/\r?\n+/u)) {
    const original = rawLine.trim();
    if (!original) continue;
    if (NAV_LINE_RE.test(original) || BOILERPLATE_LINE_RE.test(original)) {
      removedLines++;
      continue;
    }
    const line = original
      .replace(BRACKET_LINK_RE, ' ')
      .replace(SHARE_PHRASE_RE, ' ')
      .replace(FOLLOW_LINE_RE, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
    if (!line) {
      removedLines++;
      continue;
    }
    // Remove remaining CTA/related fragments only when the sentence itself is a
    // cleared boilerplate UI line after per-sentence checking.
    const sentences = splitSentenceSpans(line);
    if (sentences.length === 0) {
      removedLines++;
      continue;
    }
    const kept = [];
    for (const sentence of sentences) {
      const text = sentence.text;
      if (BOILERPLATE_LINE_RE.test(text)) {
        removedSentences++;
        continue;
      }
      kept.push(text);
    }
    if (kept.length === 0) {
      removedLines++;
      continue;
    }
    const isHan = /\p{Script=Han}/u.test(kept[0]);
    const rebuilt = kept.join(isHan ? '' : ' ').replace(/\s+/gu, ' ').trim();
    if (rebuilt) keptLines.push(rebuilt);
  }
  const cleaned = keptLines.join('\n').trim();
  // Never turn a non-empty page into an empty record because of a very short
  // or unusual template; preserve original text as a safety fallback.
  if (!cleaned && raw.trim()) {
    const fallback = raw.split(/\r?\n+/u).map((l) => l.trim()).filter(Boolean).join('\n');
    return { text: fallback, raw_chars: raw.length, cleaned_chars: fallback.length, removed_chars: 0, removed_lines: 0, removed_sentences: 0 };
  }
  return {
    text: cleaned,
    raw_chars: raw.length,
    cleaned_chars: cleaned.length,
    removed_chars: Math.max(0, raw.length - cleaned.length),
    removed_lines: removedLines,
    removed_sentences: removedSentences,
  };
}

function splitLongSegment(text, baseStart, maxChars, overlapChars) {
  const pieces = [];
  const len = text.length;
  let pos = 0;
  let overlapPrefix = '';
  while (pos < len) {
    let end = Math.min(len, pos + maxChars);
    if (end < len) {
      // Avoid splitting surrogate pairs.
      const code = text.charCodeAt(end - 1);
      if (code >= 0xD800 && code <= 0xDBFF) end--;
      if (end <= pos) end = Math.min(len, pos + maxChars);
    }
    if (end < len) {
      const windowStart = pos + Math.floor(maxChars * 0.55);
      const slice = text.slice(windowStart, end);
      const lastSpace = slice.search(/\s[^\s]*$/u);
      if (lastSpace >= 0 && /[^\p{Script=Han}]/u.test(slice)) {
        const boundary = windowStart + lastSpace;
        if (boundary > pos) end = boundary;
      }
    }
    const piece = text.slice(pos, end).trim();
    if (piece) {
      pieces.push({
        text: overlapPrefix + piece,
        start: baseStart + pos + (text.slice(pos, end).length - text.slice(pos, end).trimStart().length),
        end: baseStart + end,
      });
    }
    if (end >= len) break;
    if (overlapChars > 0) {
      const from = Math.max(pos, end - overlapChars);
      let tail = text.slice(from, end);
      const spaceIdx = tail.indexOf(' ');
      if (spaceIdx > 0 && spaceIdx < tail.length - 1) tail = tail.slice(spaceIdx + 1);
      overlapPrefix = tail.trim() ? `${tail.trim()} ` : '';
    }
    pos = end;
  }
  return pieces;
}

/**
 * Adaptive full-content chunking with source-span coverage metadata.
 * @param {string} text cleaned main text
 * @param {{maxChars?: number, maxChunksSafety?: number, overlapChars?: number, locale?: string}} [options]
 * @returns {{chunks: string[], metadata: object, spans: Array<{start:number,end:number}>}}
 */
export function chunkTextFull(text, {
  maxChars = DEFAULT_MAX_CHARS,
  maxChunksSafety = DEFAULT_MAX_CHUNKS_SAFETY,
  overlapChars = DEFAULT_OVERLAP_CHARS,
  locale = 'en',
} = {}) {
  const source = String(text ?? '');
  const safeMaxChars = Math.max(40, Math.trunc(Number(maxChars) || DEFAULT_MAX_CHARS));
  const safeMaxChunks = Math.max(1, Math.trunc(Number(maxChunksSafety) || DEFAULT_MAX_CHUNKS_SAFETY));
  const safeOverlap = Math.max(0, Math.min(Math.trunc(Number(overlapChars) || 0), Math.floor(safeMaxChars / 3)));
  const units = [];
  const lineRe = /[^\n]+/gu;
  let lm;
  while ((lm = lineRe.exec(source)) !== null) {
    const rawLine = lm[0];
    const lead = rawLine.length - rawLine.trimStart().length;
    const lineText = rawLine.trim();
    if (!lineText) continue;
    const lineStart = lm.index + lead;
    if (lineText.length <= safeMaxChars) {
      units.push({ text: lineText, start: lineStart, end: lineStart + lineText.length });
      continue;
    }
    const sentences = splitSentenceSpans(lineText);
    if (sentences.length === 0) {
      units.push(...splitLongSegment(lineText, lineStart, safeMaxChars, safeOverlap));
      continue;
    }
    for (const sentence of sentences) {
      const sStart = lineStart + sentence.start;
      if (sentence.text.length <= safeMaxChars) {
        units.push({ text: sentence.text, start: sStart, end: lineStart + sentence.end });
      } else {
        units.push(...splitLongSegment(sentence.text, sStart, safeMaxChars, safeOverlap));
      }
    }
  }
  const allChunks = [];
  const spans = [];
  let current = '';
  let currentStart = null;
  let currentEnd = null;
  const flush = () => {
    if (current.trim()) {
      allChunks.push(current.trim());
      spans.push({ start: currentStart ?? 0, end: currentEnd ?? 0 });
    }
    current = '';
    currentStart = null;
    currentEnd = null;
  };
  for (const unit of units) {
    if (!current) {
      current = unit.text;
      currentStart = unit.start;
      currentEnd = unit.end;
      continue;
    }
    const sep = /\p{Script=Han}/u.test(current) ? '' : ' ';
    if (current.length + sep.length + unit.text.length <= safeMaxChars) {
      current += sep + unit.text;
      currentEnd = Math.max(currentEnd, unit.end);
    } else {
      flush();
      current = unit.text;
      currentStart = unit.start;
      currentEnd = unit.end;
    }
  }
  flush();
  let truncated = false;
  let truncationReason = null;
  let chunks = allChunks;
  let keptSpans = spans;
  if (chunks.length > safeMaxChunks) {
    chunks = allChunks.slice(0, safeMaxChunks);
    keptSpans = spans.slice(0, safeMaxChunks);
    truncated = true;
    truncationReason = 'max_chunks_safety_limit';
  }
  // Union of covered source spans; count non-whitespace chars for coverage so
  // newline/separator normalization and controlled overlap never mislead it.
  const sorted = keptSpans.filter((s) => s.end > s.start).sort((a, b) => a.start - b.start);
  const merged = [];
  for (const span of sorted) {
    const last = merged[merged.length - 1];
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else merged.push({ start: span.start, end: span.end });
  }
  let indexedChars = 0;
  for (const span of merged) indexedChars += compactCount(source.slice(span.start, span.end));
  const contentChars = compactCount(source);
  const coverage = contentChars > 0 ? Math.min(100, Number(((indexedChars / contentChars) * 100).toFixed(2))) : 100;
  return {
    chunks,
    spans: keptSpans,
    metadata: {
      chunking_version: CHUNKING_VERSION,
      locale,
      main_text_chars: source.length,
      content_chars: contentChars,
      indexed_chars: indexedChars,
      coverage_percentage: coverage,
      chunk_count: chunks.length,
      chunk_truncated: truncated,
      truncation_reason: truncationReason,
      max_chars: safeMaxChars,
      max_chunks_safety: safeMaxChunks,
      overlap_chars: safeOverlap,
      chunk_text_chars_total: chunks.reduce((n, c) => n + c.length, 0),
    },
  };
}

/**
 * Legacy array-returning wrapper. Explicit maxChunks is treated as a caller
 * safety cap; production indexing uses chunkTextFull() with coverage metadata.
 * @param {string} text
 * @param {{maxChars?: number, maxChunks?: number, locale?: string}} [options]
 * @returns {string[]}
 */
export function chunkText(text, { maxChars = DEFAULT_MAX_CHARS, maxChunks = 5, locale = 'en' } = {}) {
  if (!String(text ?? '').trim()) return [];
  return chunkTextFull(text, {
    maxChars,
    maxChunksSafety: maxChunks,
    overlapChars: 0,
    locale,
  }).chunks;
}
