import { TOPICS } from "../config/topics";
import { classifyWordCode, isSafeWordCharAt, scanWordSpans, type WordSpans } from "./text";
import type { Feed, FeedScope, Topic, TopicId } from "./types";
import { TOPIC_IDS } from "./types";

const phraseCache = new Map<string, RegExp>();

/** Whole-phrase, case-insensitive fallback regex for exotic Unicode or non-word-start phrases. */
function phraseRegex(phrase: string): RegExp {
  let regex = phraseCache.get(phrase);
  if (!regex) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    regex = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu");
    phraseCache.set(phrase, regex);
  }
  regex.lastIndex = 0;
  return regex;
}

interface MultiPhrase {
  lower: string;
  len: number;
  index: number;
}

interface CompiledPhraseSet {
  empty: boolean;
  /** True if any phrase contains a newline (prevents splitting title/snippet checks). */
  hasNewline: boolean;
  /** True if blanking one phrase could ever interact with spaces or non-word starts. */
  hasComplexBlank: boolean;
  /** Single-word lowercased phrases -> first index in source array. */
  singleWords: Map<string, number>;
  /** Multi-char phrases starting with a safe word -> grouped by lowercased first word. */
  multiByFirstWord: Map<string, MultiPhrase[]>;
  /** Phrases that are empty, start with non-word chars, or contain exotic Unicode. */
  fallback: { phrase: string; index: number }[];
  source: readonly string[];
}

const EMPTY_SET: CompiledPhraseSet = {
  empty: true,
  hasNewline: false,
  hasComplexBlank: false,
  singleWords: new Map(),
  multiByFirstWord: new Map(),
  fallback: [],
  source: [],
};

const compiledSetCache = new WeakMap<readonly string[], CompiledPhraseSet>();

function compilePhrases(phrases: readonly string[] | undefined): CompiledPhraseSet {
  if (!phrases || phrases.length === 0) return EMPTY_SET;
  let compiled = compiledSetCache.get(phrases);
  if (compiled && compiled.source.length === phrases.length) return compiled;

  const singleWords = new Map<string, number>();
  const multiByFirstWord = new Map<string, MultiPhrase[]>();
  const fallback: { phrase: string; index: number }[] = [];
  let hasNewline = false;
  let hasComplexBlank = false;

  for (let idx = 0; idx < phrases.length; idx++) {
    const p = phrases[idx]!;
    if (p.length === 0) {
      fallback.push({ phrase: p, index: idx });
      hasComplexBlank = true;
      continue;
    }
    if (p.includes("\n")) hasNewline = true;
    let exotic = false;
    for (let i = 0; i < p.length; i++) {
      if (classifyWordCode(p.charCodeAt(i)) === -1) {
        exotic = true;
        break;
      }
    }
    if (exotic || classifyWordCode(p.charCodeAt(0)) !== 1) {
      fallback.push({ phrase: p, index: idx });
      hasComplexBlank = true;
      continue;
    }
    if (p.charCodeAt(p.length - 1) === 32 || p.includes("  ")) {
      hasComplexBlank = true;
    }
    let firstEnd = 1;
    while (firstEnd < p.length && classifyWordCode(p.charCodeAt(firstEnd)) === 1) firstEnd++;
    const lower = p.toLowerCase();
    if (firstEnd === p.length) {
      if (!singleWords.has(lower)) singleWords.set(lower, idx);
    } else {
      const firstWord = lower.slice(0, firstEnd);
      let list = multiByFirstWord.get(firstWord);
      if (!list) {
        list = [];
        multiByFirstWord.set(firstWord, list);
      }
      list.push({ lower, len: lower.length, index: idx });
    }
  }

  compiled = { empty: false, hasNewline, hasComplexBlank, singleWords, multiByFirstWord, fallback, source: phrases };
  compiledSetCache.set(phrases, compiled);
  return compiled;
}

function containsAnyRegex(text: string, phrases: readonly string[]): boolean {
  for (let i = 0; i < phrases.length; i++) {
    if (phraseRegex(phrases[i]!).test(text)) return true;
  }
  return false;
}

function containsAnyInSpan(span: WordSpans, set: CompiledPhraseSet): boolean {
  if (set.empty) return false;
  if (span.exotic) return containsAnyRegex(span.raw, set.source);
  const { wordsLower, starts, lower } = span;
  const { singleWords, multiByFirstWord, fallback } = set;
  const textLen = lower.length;
  const hasSingle = singleWords.size > 0;
  const hasMulti = multiByFirstWord.size > 0;

  for (let i = 0; i < wordsLower.length; i++) {
    const w = wordsLower[i]!;
    if (hasSingle && singleWords.has(w)) return true;
    if (hasMulti) {
      const list = multiByFirstWord.get(w);
      if (list) {
        const pos = starts[i]!;
        for (let j = 0; j < list.length; j++) {
          const entry = list[j]!;
          const end = pos + entry.len;
          if (end <= textLen && lower.startsWith(entry.lower, pos) && (end === textLen || !isSafeWordCharAt(lower, end))) {
            return true;
          }
        }
      }
    }
  }
  if (fallback.length > 0) {
    for (let i = 0; i < fallback.length; i++) {
      if (phraseRegex(fallback[i]!.phrase).test(span.raw)) return true;
    }
  }
  return false;
}

function containsAnyPair(title: WordSpans, snippet: WordSpans | undefined, set: CompiledPhraseSet): boolean {
  if (set.empty) return false;
  if (snippet && set.hasNewline) {
    return containsAnyInSpan(scanWordSpans(`${title.raw}\n${snippet.raw}`), set);
  }
  if (containsAnyInSpan(title, set)) return true;
  return snippet ? containsAnyInSpan(snippet, set) : false;
}

/** Replaces all non-overlapping whole-word occurrences of a safe word-starting phrase with " ". */
function blankSafePhrase(raw: string, phraseLower: string): string {
  const lower = raw.toLowerCase();
  const len = phraseLower.length;
  const textLen = lower.length;
  let searchFrom = 0;
  let cursor = 0;
  let out = "";
  let changed = false;

  while (searchFrom <= textLen - len) {
    const pos = lower.indexOf(phraseLower, searchFrom);
    if (pos === -1) break;
    const end = pos + len;
    if ((pos === 0 || !isSafeWordCharAt(lower, pos - 1)) && (end === textLen || !isSafeWordCharAt(lower, end))) {
      out += raw.slice(cursor, pos);
      out += " ";
      cursor = end;
      searchFrom = end;
      changed = true;
    } else {
      searchFrom = pos + 1;
    }
  }
  if (!changed) return raw;
  return out + raw.slice(cursor);
}

/** Blanks all phrases in `set` from `span`, preserving exact sequential phrase order. */
function blankSpan(span: WordSpans, set: CompiledPhraseSet): WordSpans {
  if (set.empty) return span;
  if (span.exotic || set.hasComplexBlank) {
    let remaining = span.raw;
    for (let i = 0; i < set.source.length; i++) {
      remaining = remaining.replace(phraseRegex(set.source[i]!), " ");
    }
    return remaining === span.raw ? span : scanWordSpans(remaining);
  }

  // Fast scan: find which ignore phrases actually occur in `span` (almost always 0).
  const { wordsLower, starts, lower } = span;
  const { singleWords, multiByFirstWord } = set;
  const textLen = lower.length;
  const hasSingle = singleWords.size > 0;
  const hasMulti = multiByFirstWord.size > 0;

  let firstMatchIdx = -1;
  let matchedIndices: number[] | undefined;

  for (let i = 0; i < wordsLower.length; i++) {
    const w = wordsLower[i]!;
    if (hasSingle) {
      const idx = singleWords.get(w);
      if (idx !== undefined) {
        if (firstMatchIdx === -1) {
          firstMatchIdx = idx;
        } else if (firstMatchIdx !== idx) {
          if (!matchedIndices) matchedIndices = [firstMatchIdx];
          if (!matchedIndices.includes(idx)) matchedIndices.push(idx);
        }
      }
    }
    if (hasMulti) {
      const list = multiByFirstWord.get(w);
      if (list) {
        const pos = starts[i]!;
        for (let j = 0; j < list.length; j++) {
          const entry = list[j]!;
          const end = pos + entry.len;
          if (end <= textLen && lower.startsWith(entry.lower, pos) && (end === textLen || !isSafeWordCharAt(lower, end))) {
            const idx = entry.index;
            if (firstMatchIdx === -1) {
              firstMatchIdx = idx;
            } else if (firstMatchIdx !== idx) {
              if (!matchedIndices) matchedIndices = [firstMatchIdx];
              if (!matchedIndices.includes(idx)) matchedIndices.push(idx);
            }
          }
        }
      }
    }
  }

  if (firstMatchIdx === -1) return span;

  let remaining = span.raw;
  if (!matchedIndices) {
    remaining = blankSafePhrase(remaining, set.source[firstMatchIdx]!.toLowerCase());
  } else {
    matchedIndices.sort((a, b) => a - b);
    for (let k = 0; k < matchedIndices.length; k++) {
      remaining = blankSafePhrase(remaining, set.source[matchedIndices[k]!]!.toLowerCase());
    }
  }
  return remaining === span.raw ? span : scanWordSpans(remaining);
}

interface CompiledTopic {
  ignore: CompiledPhraseSet;
  policyExclude: CompiledPhraseSet;
  include: CompiledPhraseSet;
  require: CompiledPhraseSet | undefined;
  exclude: CompiledPhraseSet;
  excludeUnlessPhrases: CompiledPhraseSet | undefined;
  excludeUnlessUnless: CompiledPhraseSet | undefined;
  weakPhrases: CompiledPhraseSet | undefined;
  weakExclude: CompiledPhraseSet | undefined;
  weakContext: CompiledPhraseSet | undefined;
  weakTitleOnly: boolean;
  weakUrlPattern: RegExp | undefined;
  crossoverNames: CompiledPhraseSet | undefined;
  crossoverWith: CompiledPhraseSet | undefined;
  /** True when `crossoverWith` can safely short-circuit before running `ignore` blanking. */
  crossoverFastWith: boolean;
  /** Pure-ASCII case-insensitive substring prefilter for `crossoverWith` (avoids scanning text when absent). */
  crossoverQuickRe: RegExp | undefined;
}

const compiledTopicCache = new WeakMap<Topic, CompiledTopic>();

function compileTopic(topic: Topic): CompiledTopic {
  let ct = compiledTopicCache.get(topic);
  if (ct) return ct;

  const ignore = compilePhrases(topic.ignore);
  const weak = topic.weak;
  const crossover = topic.crossover;
  const crossoverWith = crossover && crossover.names.length > 0 ? compilePhrases(crossover.with) : undefined;
  const crossoverFastWith = Boolean(
    crossoverWith &&
      !ignore.hasComplexBlank &&
      crossoverWith.singleWords.size > 0 &&
      crossoverWith.multiByFirstWord.size === 0 &&
      crossoverWith.fallback.length === 0,
  );
  let crossoverQuickRe: RegExp | undefined;
  if (crossoverFastWith && crossoverWith) {
    let allAscii = true;
    const escaped: string[] = [];
    for (const w of crossoverWith.singleWords.keys()) {
      for (let i = 0; i < w.length; i++) {
        if (w.charCodeAt(i) >= 128) {
          allAscii = false;
          break;
        }
      }
      if (!allAscii) break;
      escaped.push(w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    }
    if (allAscii && escaped.length > 0) {
      crossoverQuickRe = new RegExp(escaped.join("|"), "iu");
    }
  }

  ct = {
    ignore,
    policyExclude: compilePhrases(topic.policyExclude),
    include: compilePhrases(topic.include),
    require: topic.require ? compilePhrases(topic.require) : undefined,
    exclude: compilePhrases(topic.exclude),
    excludeUnlessPhrases: topic.excludeUnless ? compilePhrases(topic.excludeUnless.phrases) : undefined,
    excludeUnlessUnless: topic.excludeUnless ? compilePhrases(topic.excludeUnless.unless) : undefined,
    weakPhrases: weak ? compilePhrases(weak.phrases) : undefined,
    weakExclude: weak ? compilePhrases(weak.exclude) : undefined,
    weakContext: weak?.context ? compilePhrases(weak.context) : undefined,
    weakTitleOnly: Boolean(weak?.titleOnly),
    weakUrlPattern: weak?.urlPattern,
    crossoverNames: crossover && crossover.names.length > 0 ? compilePhrases(crossover.names) : undefined,
    crossoverWith,
    crossoverFastWith,
    crossoverQuickRe,
  };
  compiledTopicCache.set(topic, ct);
  return ct;
}

function urlPath(url: string | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
}

export interface MatchContext {
  /** Missing means broad: the item needs an anchor. */
  scope?: FeedScope;
  /** Article URL, for weak anchors that accept a high-school URL path. */
  url?: string;
}

function weakAnchorCompiled(
  ct: CompiledTopic,
  cleanTitle: WordSpans,
  cleanSnippet: WordSpans | undefined,
  context: MatchContext,
): boolean {
  if (!ct.weakPhrases) return false;
  const hasWeak = ct.weakTitleOnly
    ? containsAnyInSpan(cleanTitle, ct.weakPhrases)
    : containsAnyPair(cleanTitle, cleanSnippet, ct.weakPhrases);
  if (!hasWeak) return false;
  if (ct.weakExclude && containsAnyPair(cleanTitle, cleanSnippet, ct.weakExclude)) return false;
  if (!ct.weakContext && !ct.weakUrlPattern) return true;
  if (ct.weakContext && containsAnyPair(cleanTitle, cleanSnippet, ct.weakContext)) return true;
  return ct.weakUrlPattern ? ct.weakUrlPattern.test(urlPath(context.url)) : false;
}

function matchesTopicScanned(
  ct: CompiledTopic,
  cleanTitle: WordSpans,
  cleanSnippet: WordSpans | undefined,
  context: MatchContext,
): boolean {
  if (containsAnyPair(cleanTitle, cleanSnippet, ct.policyExclude)) return false;
  const anchored =
    context.scope === "team" ||
    containsAnyPair(cleanTitle, cleanSnippet, ct.include) ||
    weakAnchorCompiled(ct, cleanTitle, cleanSnippet, context);
  if (!anchored) return false;
  if (ct.require && !containsAnyPair(cleanTitle, cleanSnippet, ct.require)) return false;
  if (containsAnyPair(cleanTitle, cleanSnippet, ct.exclude)) return false;
  if (
    ct.excludeUnlessPhrases &&
    containsAnyPair(cleanTitle, cleanSnippet, ct.excludeUnlessPhrases) &&
    !containsAnyPair(cleanTitle, cleanSnippet, ct.excludeUnlessUnless!)
  ) {
    return false;
  }
  return true;
}

/** Whether a needsFilter item belongs to the topic (rules documented on `Topic`). */
export function matchesTopic(topic: Topic, title: string, snippet?: string, context: MatchContext = {}): boolean {
  const ct = compileTopic(topic);
  const titleSpan = blankSpan(scanWordSpans(title), ct.ignore);
  const snippetSpan = snippet ? blankSpan(scanWordSpans(snippet), ct.ignore) : undefined;
  return matchesTopicScanned(ct, titleSpan, snippetSpan, context);
}

function crossesOverScanned(ct: CompiledTopic, rawTitle: WordSpans, rawSnippet: WordSpans | undefined): boolean {
  if (!ct.crossoverNames || !ct.crossoverWith) return false;
  if (ct.crossoverFastWith && !containsAnyPair(rawTitle, rawSnippet, ct.crossoverWith)) return false;
  let cleanTitle: WordSpans;
  let cleanSnippet: WordSpans | undefined;
  if (rawSnippet && ct.ignore.hasNewline) {
    cleanTitle = blankSpan(scanWordSpans(`${rawTitle.raw}\n${rawSnippet.raw}`), ct.ignore);
    cleanSnippet = undefined;
  } else {
    cleanTitle = blankSpan(rawTitle, ct.ignore);
    cleanSnippet = rawSnippet ? blankSpan(rawSnippet, ct.ignore) : undefined;
  }
  return (
    containsAnyPair(cleanTitle, cleanSnippet, ct.crossoverWith) &&
    containsAnyPair(cleanTitle, cleanSnippet, ct.crossoverNames) &&
    !containsAnyPair(cleanTitle, cleanSnippet, ct.policyExclude) &&
    !containsAnyPair(cleanTitle, cleanSnippet, ct.exclude)
  );
}

/**
 * Topics an item belongs to: the feed's matching topics in the feed's order, then any topic
 * reached through `crossover` (a UT player from Westlake in a story that says "Westlake").
 */
export function matchTopics(
  feed: Pick<Feed, "topics" | "needsFilter"> & Partial<Pick<Feed, "scope">>,
  title: string,
  snippet: string | undefined,
  topics: Record<TopicId, Topic> = TOPICS,
  url?: string,
): TopicId[] {
  let rawTitle: WordSpans | undefined;
  let rawSnippet: WordSpans | undefined;
  const getTitle = () => (rawTitle ??= scanWordSpans(title));
  const getSnippet = () => (snippet ? (rawSnippet ??= scanWordSpans(snippet)) : undefined);
  const matched: TopicId[] = [];

  if (feed.needsFilter) {
    const context: MatchContext = feed.scope ? { scope: feed.scope, url } : { url };
    const tScan = getTitle();
    const sScan = getSnippet();
    let lastIgnore: CompiledPhraseSet | undefined;
    let lastCleanTitle: WordSpans | undefined;
    let lastCleanSnippet: WordSpans | undefined;

    for (let i = 0; i < feed.topics.length; i++) {
      const id = feed.topics[i]!;
      const ct = compileTopic(topics[id]);
      let cleanTitle: WordSpans;
      let cleanSnippet: WordSpans | undefined;
      if (ct.ignore === lastIgnore && lastCleanTitle !== undefined) {
        cleanTitle = lastCleanTitle;
        cleanSnippet = lastCleanSnippet;
      } else {
        cleanTitle = blankSpan(tScan, ct.ignore);
        cleanSnippet = sScan ? blankSpan(sScan, ct.ignore) : undefined;
        lastIgnore = ct.ignore;
        lastCleanTitle = cleanTitle;
        lastCleanSnippet = cleanSnippet;
      }
      if (matchesTopicScanned(ct, cleanTitle, cleanSnippet, context)) {
        matched.push(id);
      }
    }
  } else {
    for (let i = 0; i < feed.topics.length; i++) {
      const id = feed.topics[i]!;
      const ct = compileTopic(topics[id]);
      if (ct.policyExclude.empty || !containsAnyPair(getTitle(), getSnippet(), ct.policyExclude)) {
        matched.push(id);
      }
    }
  }

  for (let i = 0; i < TOPIC_IDS.length; i++) {
    const id = TOPIC_IDS[i]!;
    if (!matched.includes(id)) {
      const ct = compileTopic(topics[id]);
      if (!ct.crossoverNames) continue;
      if (ct.crossoverQuickRe && !ct.crossoverQuickRe.test(title) && (!snippet || !ct.crossoverQuickRe.test(snippet))) {
        continue;
      }
      if (crossesOverScanned(ct, getTitle(), getSnippet())) {
        matched.push(id);
      }
    }
  }
  return matched;
}
