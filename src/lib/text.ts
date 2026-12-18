const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
  eacute: "é",
  Eacute: "É",
  aacute: "á",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  ntilde: "ñ",
  Ntilde: "Ñ",
  uuml: "ü",
};

const ENTITY_RE = /&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi;
const WHITESPACE_RE = /\s+/g;
const SCRIPT_STYLE_RE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const COMMENT_RE = /<!--[\s\S]*?-->/g;
const TAG_RE = /<\/?[a-z][^>]*>/gi;
const TRAILING_PUNCT_RE = /[\s,;:.\-–—]+$/u;
const WORD_BEFORE_DOT_RE = /([\p{L}.]+)$/u;
const COMBINING_MARK_RE = /\p{M}/gu;
const APOSTROPHES_RE = /['’‘`]/g;
const NON_WORD_RUN_RE = /[^\p{L}\p{N}]+/gu;

/** Decodes one layer of HTML entities. Unknown entities are left as written. */
export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(ENTITY_RE, (match, body: string) => {
    if (body.charCodeAt(0) === 35 /* # */) {
      const c1 = body.charCodeAt(1);
      const hex = c1 === 120 /* x */ || c1 === 88 /* X */;
      const codePoint = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      const valid = codePoint > 0 && codePoint <= 0x10ffff && (codePoint < 0xd800 || codePoint > 0xdfff);
      return valid ? String.fromCodePoint(codePoint) : match;
    }
    return NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

export function collapseWhitespace(text: string): string {
  return text.replace(WHITESPACE_RE, " ").trim();
}

/** HTML fragment to one line of plain text. */
export function htmlToText(html: string): string {
  if (!html.includes("<")) return collapseWhitespace(decodeEntities(html));
  let withoutMarkup = html;
  if (withoutMarkup.includes("<s") || withoutMarkup.includes("<S")) {
    withoutMarkup = withoutMarkup.replace(SCRIPT_STYLE_RE, " ");
  }
  if (withoutMarkup.includes("<!--")) {
    withoutMarkup = withoutMarkup.replace(COMMENT_RE, " ");
  }
  withoutMarkup = withoutMarkup.replace(TAG_RE, " ");
  return collapseWhitespace(decodeEntities(withoutMarkup));
}

/** Feed title as displayed: entities decoded, markup and surrounding whitespace removed, wording unchanged. */
export function cleanTitle(raw: string): string {
  return htmlToText(raw);
}

const ABBREVIATIONS = new Set([
  "no", "nos", "vs", "dr", "mr", "mrs", "ms", "jr", "sr", "st", "mt", "ft", "gov", "sen", "rep",
  "lt", "col", "gen", "sgt", "capt", "coach", "prof", "inc", "co", "corp", "ltd", "ave", "blvd",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec", "etc", "approx",
]);

const SENTENCE_END = /[.!?]+["'”’)\]]*(?=\s+["'“‘(\[]?[\p{Lu}\p{N}])/gu;

/** The text up to and including the first sentence end. Initials and common abbreviations do not end a sentence. */
export function firstSentence(text: string): string {
  SENTENCE_END.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SENTENCE_END.exec(text)) !== null) {
    const idx = match.index;
    const end = idx + match[0].length;
    if (match[0].charCodeAt(0) === 46 /* . */) {
      let start = idx;
      let hasDot = false;
      let nonAscii = false;
      while (start > 0) {
        const c = text.charCodeAt(start - 1);
        if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
          start--;
        } else if (c === 46) {
          hasDot = true;
          start--;
        } else if (c >= 128) {
          nonAscii = true;
          break;
        } else {
          break;
        }
      }
      if (nonAscii) {
        const word = WORD_BEFORE_DOT_RE.exec(text.slice(0, idx))?.[1] ?? "";
        const isInitials = word.replace(/\./g, "").length === 1 || word.includes(".");
        if (isInitials || ABBREVIATIONS.has(word.toLowerCase())) continue;
      } else {
        const len = idx - start;
        if (hasDot || len === 1) continue;
        if (len > 1 && len <= 6 && ABBREVIATIONS.has(text.slice(start, idx).toLowerCase())) continue;
      }
    }
    return text.slice(0, end);
  }
  return text;
}

/** Cuts at a word boundary so the result, ellipsis included, is at most `max` characters. */
export function truncateWords(text: string, max: number): string {
  if (text.length <= max) return text;
  const room = text.slice(0, max);
  const lastSpace = room.lastIndexOf(" ");
  const cut = lastSpace > max / 2 ? room.slice(0, lastSpace) : room.slice(0, max - 1);
  return `${cut.replace(TRAILING_PUNCT_RE, "")}…`;
}

export const SNIPPET_MAX = 160;

/** About one sentence of the feed's own description, never more than SNIPPET_MAX characters. */
export function makeSnippet(descriptionHtml: string | undefined, max = SNIPPET_MAX): string | undefined {
  if (!descriptionHtml) return undefined;
  const text = htmlToText(descriptionHtml);
  if (!text) return undefined;
  return truncateWords(firstSentence(text), max);
}

/**
 * ASCII fast-path lookup for normalizeTitle:
 * 0 = separator, 1 = keep as-is (a-z, 0-9), 2 = uppercase ASCII (add 32), 3 = drop (' or `).
 */
const NORM_ASCII = new Uint8Array(128);
for (let c = 48; c <= 57; c++) NORM_ASCII[c] = 1; // 0-9
for (let c = 65; c <= 90; c++) NORM_ASCII[c] = 2; // A-Z
for (let c = 97; c <= 122; c++) NORM_ASCII[c] = 1; // a-z
NORM_ASCII[39] = 3; // '
NORM_ASCII[96] = 3; // `

/** Dedupe key: lowercase letters and digits only, accents and punctuation removed. */
export function normalizeTitle(title: string): string {
  const len = title.length;
  if (len === 0) return "";
  const codes: number[] = [];
  let pendingSpace = false;
  for (let i = 0; i < len; i++) {
    const c = title.charCodeAt(i);
    if (c < 128) {
      const kind = NORM_ASCII[c]!;
      if (kind === 1) {
        if (pendingSpace) {
          codes.push(32);
          pendingSpace = false;
        }
        codes.push(c);
      } else if (kind === 2) {
        if (pendingSpace) {
          codes.push(32);
          pendingSpace = false;
        }
        codes.push(c + 32);
      } else if (kind === 0) {
        if (codes.length > 0) pendingSpace = true;
      }
      // kind === 3 (' or `): drop without affecting pendingSpace
    } else if (c === 0x2019 || c === 0x2018) {
      // Curly apostrophes ’ ‘: drop just like ' and `
    } else if (c === 0x00a0 || c === 0x2013 || c === 0x2014 || c === 0x201c || c === 0x201d || c === 0x2026) {
      // Common non-ASCII punctuation / nbsp: word separator
      if (codes.length > 0) pendingSpace = true;
    } else {
      // Non-ASCII letters, combining marks, etc.: exact Unicode NFKD path.
      return title
        .normalize("NFKD")
        .replace(COMBINING_MARK_RE, "")
        .toLowerCase()
        .replace(APOSTROPHES_RE, "")
        .replace(NON_WORD_RUN_RE, " ")
        .trim();
    }
  }
  if (codes.length === 0) return "";
  if (codes.length <= 4096) return String.fromCharCode(...codes);
  let out = "";
  for (let i = 0; i < codes.length; i += 4096) {
    out += String.fromCharCode(...codes.slice(i, i + 4096));
  }
  return out;
}

/**
 * Shared Unicode-aware word-span utilities for fast whole-word phrase matching
 * (`topic-match.ts` and `entities.ts`), matching JS `[\p{L}\p{N}]` boundaries exactly.
 *
 * `ASCII_WORD[c] === 1` iff ASCII char `c` is in `[\p{L}\p{N}]` (0-9, A-Z, a-z).
 */
export const ASCII_WORD = new Uint8Array(128);
for (let c = 48; c <= 57; c++) ASCII_WORD[c] = 1;
for (let c = 65; c <= 90; c++) ASCII_WORD[c] = 1;
for (let c = 97; c <= 122; c++) ASCII_WORD[c] = 1;

const UNICODE_WORD_RE = /^[\p{L}\p{N}]$/u;
const unicodeCodeCache = new Map<number, -1 | 0 | 1>();

/**
 * BMP code points where JS `/iu` simple Unicode case folding differs from `toLowerCase()`
 * or expands/contracts UTF-16 length. Everything outside this set is 100% exact under `toLowerCase()`.
 */
const EXOTIC_FOLD_CODES = new Set([
  0x00b5, // µ (micro sign -> μ)
  0x00df, // ß
  0x0130, // İ (expands length under toLowerCase)
  0x0131, // ı
  0x017f, // ſ (long s -> s)
  0x0345, // combining ypogegrammeni
  0x0390,
  0x03a3, // Σ
  0x03b0,
  0x03c2, // ς (final sigma)
  0x03c3, // σ
  0x03d0, 0x03d1, 0x03d5, 0x03d6,
  0x03f0, 0x03f1, 0x03f5,
  0x1e9b, 0x1e9e,
  0x1fbe,
  0x2126, // Ω (ohm sign)
  0x212a, // K (kelvin sign)
  0x212b, // Å (angstrom sign)
]);

/**
 * Classifies a BMP UTF-16 code unit for fast-path Unicode word-boundary + /iu case-folding safety:
 * - 1: safe word char ([\p{L}\p{N}], 1-to-1 toLowerCase() matches JS /iu case folding)
 * - 0: safe non-word char (never [\p{L}\p{N}], invariant under case folding)
 * - -1: exotic Unicode (surrogates, special case-folding chars) -> caller falls back to regex
 */
export function classifyWordCode(c: number): -1 | 0 | 1 {
  if (c < 128) return ASCII_WORD[c] as 0 | 1;
  // Fast inline checks for the most frequent editorial punctuation
  if (
    c === 0x00a0 ||
    c === 0x00ab ||
    c === 0x00b7 ||
    c === 0x00bb ||
    (c >= 0x2010 && c <= 0x2027)
  ) {
    return 0;
  }
  // Standard Latin-1 letters (excluding × 0xD7, ß 0xDF, ÷ 0xF7, ÿ 0xFF)
  if (c >= 0x00c0 && c <= 0x00fe && c !== 0x00d7 && c !== 0x00df && c !== 0x00f7) {
    return 1;
  }
  // Surrogates are handled as code-point pairs in scanWordSpans
  if (c >= 0xd800 && c <= 0xdfff) return -1;

  const cached = unicodeCodeCache.get(c);
  if (cached !== undefined) return cached;

  let result: -1 | 0 | 1;
  if (EXOTIC_FOLD_CODES.has(c)) {
    result = -1;
  } else {
    const ch = String.fromCharCode(c);
    // Any non-Latin-1 letter/digit (>= 0x0100) falls back to exact /iu regex so exotic Unicode
    // case-folding tables never diverge; all non-word symbols/emojis/punctuation stay on fast path 0.
    result = !UNICODE_WORD_RE.test(ch) && ch.toLowerCase() === ch && ch.toUpperCase() === ch ? 0 : -1;
  }
  if (unicodeCodeCache.size >= 1024) unicodeCodeCache.clear();
  unicodeCodeCache.set(c, result);
  return result;
}

/** Whether `text[index]` is a `[\p{L}\p{N}]` word character (only valid for non-exotic strings). */
export function isSafeWordCharAt(text: string, index: number): boolean {
  const c = text.charCodeAt(index);
  // Any surrogate pair that passed scanWordSpans without setting exotic is guaranteed non-word (emoji/symbol).
  if (c >= 0xd800 && c <= 0xdfff) return false;
  return classifyWordCode(c) === 1;
}

export interface WordSpans {
  raw: string;
  lower: string;
  /** True when the string contains characters outside the fast safe set (caller uses exact regex). */
  exotic: boolean;
  /** Start offsets of each maximal [\p{L}\p{N}] span. */
  starts: number[];
  /** End offsets (exclusive) of each maximal [\p{L}\p{N}] span. */
  ends: number[];
  /** Lowercased word text for each span (same length as starts/ends). */
  wordsLower: string[];
}

/** Scans all maximal [\p{L}\p{N}] word spans in one linear pass. */
export function scanWordSpans(raw: string): WordSpans {
  const len = raw.length;
  const starts: number[] = [];
  const ends: number[] = [];
  let inWord = false;
  let wordStart = 0;
  for (let i = 0; i < len; i++) {
    const c = raw.charCodeAt(i);
    let cls: -1 | 0 | 1;
    if (c < 128) {
      cls = ASCII_WORD[c] as 0 | 1;
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < len) {
      const c2 = raw.charCodeAt(i + 1);
      if (c2 >= 0xdc00 && c2 <= 0xdfff) {
        const cp = ((c - 0xd800) << 10) + (c2 - 0xdc00) + 0x10000;
        const ch = String.fromCodePoint(cp);
        if (!UNICODE_WORD_RE.test(ch) && ch.toLowerCase() === ch && ch.toUpperCase() === ch) {
          if (inWord) {
            starts.push(wordStart);
            ends.push(i);
            inWord = false;
          }
          i++; // skip low surrogate of non-word astral char (e.g., emoji)
          continue;
        }
      }
      return { raw, lower: "", exotic: true, starts: [], ends: [], wordsLower: [] };
    } else {
      cls = classifyWordCode(c);
    }
    if (cls === -1) {
      return { raw, lower: "", exotic: true, starts: [], ends: [], wordsLower: [] };
    }
    if (cls === 1) {
      if (!inWord) {
        inWord = true;
        wordStart = i;
      }
    } else if (inWord) {
      starts.push(wordStart);
      ends.push(i);
      inWord = false;
    }
  }
  if (inWord) {
    starts.push(wordStart);
    ends.push(len);
  }
  const lower = raw.toLowerCase();
  const wordsLower = new Array<string>(starts.length);
  for (let i = 0; i < starts.length; i++) {
    wordsLower[i] = lower.slice(starts[i]!, ends[i]!);
  }
  return { raw, lower, exotic: false, starts, ends, wordsLower };
}
