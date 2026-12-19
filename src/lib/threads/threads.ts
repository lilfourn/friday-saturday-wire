import { decodeEntities } from "../text";
import type { TopicId } from "../types";

/**
 * Trending threads on Surly Horns (surlyhorns.com), the Longhorns fan board that replaced
 * Shaggy Bevo. Its robots.txt allows forum listings and its terms say nothing about automated
 * access. We read only each forum's first listing page (title, link, counts, times) and link to
 * the thread; posts are never fetched or shown.
 */
export const THREAD_FORUMS = [
  { id: "2-football", name: "Football", topics: ["texas-football"] },
  { id: "24-ut-sports", name: "UT Sports", topics: ["texas-athletics"] },
  { id: "3-basketball", name: "Basketball", topics: ["texas-athletics"] },
  { id: "4-baseball", name: "Baseball", topics: ["texas-athletics"] },
] as const satisfies readonly { id: string; name: string; topics: readonly TopicId[] }[];

export const THREADS_BASE = "https://surlyhorns.com/board/";
/** The board asks nothing specific; this matches the crawl gap used for other forum-like sources. */
export const THREADS_CRAWL_GAP_MS = 10_000;

export type ThreadForum = (typeof THREAD_FORUMS)[number]["name"];

export interface ListedThread {
  id: string;
  title: string;
  url: string;
  startedAt: string;
  lastPostAt: string;
  /** As the board shows it: exact below 1,000, then "2.2k". */
  replies: number;
  /** The board's own "trending right now" badge. */
  hot: boolean;
  pinned: boolean;
}

/** "110" -> 110, "2.2k" -> 2200, "1,204" -> 1204. */
export function parseCount(value: string): number | undefined {
  const m = /^([\d.,]+)\s*([km]?)$/i.exec(value.trim());
  if (!m) return undefined;
  const n = Number(m[1]!.replace(/,/g, ""));
  if (!Number.isFinite(n)) return undefined;
  return Math.round(n * (m[2]?.toLowerCase() === "k" ? 1000 : m[2]?.toLowerCase() === "m" ? 1_000_000 : 1));
}

const ROW = /<li\b[^>]*data-ips-hook="topicRow"([^>]*)>([\s\S]*?)(?=<li\b[^>]*data-ips-hook="topicRow"|<\/ol>)/g;

/** Topic rows from an Invision Community forum listing. Rows missing a title, link or time are skipped. */
export function parseForumListing(html: string): ListedThread[] {
  const threads: ListedThread[] = [];
  for (const [, attrs, body] of html.matchAll(ROW)) {
    const id = /data-rowid="(\d+)"/.exec(attrs!)?.[1];
    const link = /<h4[^>]*>\s*<a href="(https:\/\/surlyhorns\.com\/board\/topic\/[^"?#]+)"[^>]*>\s*<span>([\s\S]*?)<\/span>/.exec(body!);
    const times = [...body!.matchAll(/<time datetime='([^']+)'/g)].map((m) => m[1]!);
    const replies = /data-stattype="forums_comments"\s*>\s*<span[^>]*data-stat-value="([^"]+)"/.exec(body!)?.[1];
    if (!id || !link || times.length === 0) continue;
    const title = decodeEntities(link[2]!.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
    if (!title) continue;
    threads.push({
      id,
      title,
      url: link[1]!,
      startedAt: new Date(times[0]!).toISOString(),
      lastPostAt: new Date(times[times.length - 1]!).toISOString(),
      replies: (replies ? parseCount(replies) : undefined) ?? 0,
      hot: /\bipsHotTopic\b/.test(attrs!),
      pinned: /ipsBadge--pinned/.test(body!),
    });
  }
  return threads;
}

/**
 * Titles with these are left out: the site is a family-friendly news page. Words that are also
 * names or ordinary words match whole only ("dick", not Dickinson; "cock", not cocktail). The
 * slurs are matched in any form.
 */
const PROFANITY =
  /\b(fuck\w*|f\*+k\w*|shit\w*|bullshit\w*|dicks?|dickhead\w*|cocks?|cocksucker\w*|cunts?|puss(y|ies)|bitch\w*|assholes?|dumbass\w*|jackass\w*|bastards?|mf(er|ers)?|motherf\w*|whores?|sluts?|tits|porn\w*|pron|retard\w*|fag\w*|dyke\w*|tranny|trannies|nigg\w*|spic|spics|wetback\w*|kike\w*|chink\w*|gooks?|beaners?|raghead\w*|towelhead\w*)\b/i;

export function isClean(title: string): boolean {
  return !PROFANITY.test(title);
}

/** Reply counts seen at earlier runs, so trending reflects new replies, not lifetime size. */
export type Sample = [at: string, replies: number];

export interface StoredThread extends ListedThread {
  forum: ThreadForum;
  topics: TopicId[];
  /** Hourly reply counts from the last day, oldest first. */
  samples: Sample[];
}

export interface ThreadStore {
  updatedAt: string;
  threads: StoredThread[];
}

const HOUR_MS = 60 * 60 * 1000;

export const THREAD_CONFIG = {
  /** Replies gained over this window decide the ranking. */
  windowHours: 12,
  /** A thread drops out once its last post is older than this. */
  maxIdleHours: 12,
  /** Recency half-life of the last post. */
  halfLifeHours: 3,
  /** The board's own Hot badge counts as this many new replies. */
  hotBonus: 60,
  sampleEveryHours: 1,
  keepSampleHours: 24,
};

/**
 * Replies gained in the window. A thread started inside the window gained all of them; otherwise
 * the difference from our oldest sample in the window. Until a sample is an hour old (a thread
 * we just started seeing), its lifetime reply rate over the window stands in.
 */
export function repliesGained(thread: StoredThread, now: Date): number {
  const from = now.getTime() - THREAD_CONFIG.windowHours * HOUR_MS;
  const started = Date.parse(thread.startedAt);
  if (started >= from) return thread.replies;
  const base = thread.samples.find(([at]) => Date.parse(at) >= from - THREAD_CONFIG.sampleEveryHours * HOUR_MS);
  if (base && now.getTime() - Date.parse(base[0]) >= THREAD_CONFIG.sampleEveryHours * HOUR_MS) {
    return Math.max(0, thread.replies - base[1]);
  }
  const ageHours = (now.getTime() - started) / HOUR_MS;
  return Math.round((thread.replies * THREAD_CONFIG.windowHours) / ageHours);
}

export function threadScore(thread: StoredThread, now: Date): number {
  const idle = (now.getTime() - Date.parse(thread.lastPostAt)) / HOUR_MS;
  if (idle > THREAD_CONFIG.maxIdleHours) return 0;
  const activity = repliesGained(thread, now) + (thread.hot ? THREAD_CONFIG.hotBonus : 0);
  return activity * 0.5 ** (Math.max(0, idle) / THREAD_CONFIG.halfLifeHours);
}

/**
 * Merges this run's listings into the store: new counts and titles, an hourly sample, and
 * threads idle for a day dropped. Forums that failed this run keep their stored threads.
 */
export function mergeThreads(
  previous: ThreadStore | undefined,
  listings: { forum: (typeof THREAD_FORUMS)[number]; threads: ListedThread[] }[],
  now: Date,
): ThreadStore {
  const old = new Map((previous?.threads ?? []).map((t) => [t.id, t]));
  const fresh = new Set(listings.map((l) => l.forum.name as string));
  const keepFrom = now.getTime() - THREAD_CONFIG.keepSampleHours * HOUR_MS;
  const merged = new Map<string, StoredThread>();
  for (const t of previous?.threads ?? []) if (!fresh.has(t.forum)) merged.set(t.id, t);
  for (const { forum, threads } of listings) {
    for (const listed of threads) {
      const prior = old.get(listed.id);
      const samples = (prior?.samples ?? []).filter(([at]) => Date.parse(at) >= keepFrom);
      const last = samples[samples.length - 1];
      if (!last || now.getTime() - Date.parse(last[0]) >= THREAD_CONFIG.sampleEveryHours * HOUR_MS - 5 * 60 * 1000) {
        samples.push([now.toISOString(), listed.replies]);
      }
      merged.set(listed.id, { ...listed, forum: forum.name, topics: [...forum.topics], samples });
    }
  }
  const threads = [...merged.values()]
    .filter((t) => Date.parse(t.lastPostAt) >= keepFrom)
    .sort((a, b) => b.lastPostAt.localeCompare(a.lastPostAt) || a.id.localeCompare(b.id));
  return { updatedAt: now.toISOString(), threads };
}

export interface TrendingThread {
  thread: StoredThread;
  gained: number;
  score: number;
}

/** The board's most active clean threads right now, optionally for one section. */
export function trendingThreads(store: ThreadStore | undefined, now: Date, options: { topic?: TopicId; limit?: number } = {}): TrendingThread[] {
  const { topic, limit = 5 } = options;
  return (store?.threads ?? [])
    .filter((t) => isClean(t.title) && (!topic || t.topics.includes(topic)))
    .map((thread) => ({ thread, gained: repliesGained(thread, now), score: threadScore(thread, now) }))
    .filter((t) => t.score > 0)
    .sort((a, b) => b.score - a.score || a.thread.id.localeCompare(b.thread.id))
    .slice(0, limit);
}
