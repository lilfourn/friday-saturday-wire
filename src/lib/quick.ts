import { TOPICS } from "../config/topics";
import { otherOutletArticles } from "./cluster";
import { FEED_CONFIG, paginate, type StreamItem } from "./feed";
import { type ImageSources, imageSources } from "./images";
import { storyLabel } from "./labels";
import { BUILD_TIME, slugFor, stream, type StreamKey } from "./streams";
import { type StorySummary, summaryFor } from "./summarize/load";
import type { Article, TopicId } from "./types";

const HOUR_MS = 60 * 60 * 1000;

export const QUICK_CONFIG = {
  /** Quick is a digest: at most this many stories per deck. */
  maxStories: 60,
  /** A deck shows at least this many, older than staleAfterHours if it must (Westlake out of season). */
  minStories: 10,
  pageSize: 12,
  /** Full-screen pictures: responsive widths shared with stream lead images (eliminates 1600w-2400w fetches). */
  imageWidth: 1200,
  imageWidths: [720, 960, 1200] as const,
};

export interface QuickCard {
  /** Cluster id: one card per story. */
  id: string;
  /** Position in the whole deck, from 0. */
  index: number;
  article: Article;
  label: string;
  summary?: StorySummary;
  /** One article from each other outlet covering the story, oldest first. */
  also: Article[];
  image?: ImageSources;
  /** Newest coverage of the story, for "new since your last visit". */
  updatedAt: number;
}

export interface QuickPage {
  key: StreamKey;
  number: number;
  /** Stories in the whole deck. */
  total: number;
  cards: QuickCard[];
  /** Full page and fragment of the next page, when there is one. */
  next?: { page: string; fragment: string };
}

export function quickUrls(key: StreamKey, n: number): { page: string; fragment: string } {
  const slug = slugFor(key);
  const base = slug ? `/quick/${slug}/` : "/quick/";
  return { page: n === 1 ? base : `${base}page/${n}/`, fragment: `/feed/quick/${slug ?? "all"}/${n}/` };
}

/** The topic a card's "More" button and kicker fall back to. */
function primaryTopic(article: Article): TopicId {
  if (article.topics.includes("westlake")) return "westlake";
  if (article.topics.includes("texas-football")) return "texas-football";
  return "texas-athletics";
}

/**
 * Quick shows the 30-sec read on the card, so when the stream's lead has none it shows the
 * earliest article in the story (in the deck's topic, articles before video and podcasts) that
 * has one. A summary always sits beside the article it was written from.
 */
export function quickArticle(item: StreamItem, topic?: TopicId): { article: Article; summary?: StorySummary } {
  const own = summaryFor(item.article);
  if (own) return { article: item.article, summary: own };
  const articles = item.cluster.articles;
  if (articles.length <= 1) return { article: item.article };

  // Articles first (oldest to newest), then non-article items (oldest to newest), zero allocations.
  for (let i = articles.length - 1; i >= 0; i--) {
    const a = articles[i]!;
    if (a.kind !== "article" || (topic && !a.topics.includes(topic))) continue;
    const summary = summaryFor(a);
    if (summary) return { article: a, summary };
  }
  for (let i = articles.length - 1; i >= 0; i--) {
    const a = articles[i]!;
    if (a.kind === "article" || (topic && !a.topics.includes(topic))) continue;
    const summary = summaryFor(a);
    if (summary) return { article: a, summary };
  }
  return { article: item.article };
}

const quickImageCache = new Map<string, ImageSources>();

function quickImageSources(url: string): ImageSources {
  let cached = quickImageCache.get(url);
  if (!cached) {
    cached = imageSources(url, QUICK_CONFIG.imageWidth, QUICK_CONFIG.imageWidths);
    if (quickImageCache.size >= 2048) quickImageCache.clear();
    quickImageCache.set(url, cached);
  }
  return cached;
}

/**
 * One card. `peopleOnlyLabel` is the kicker for a people-only story (no topic, from a person's
 * deck): it belongs to no section.
 */
export function quickCard(item: StreamItem, key: StreamKey, index: number, peopleOnlyLabel?: string): QuickCard {
  const topic = key === "all" ? undefined : key;
  const { article, summary } = quickArticle(item, topic);
  const primary = primaryTopic(article);
  const peopleOnly = article.topics.length === 0;
  return {
    id: item.cluster.id,
    index,
    article,
    label:
      storyLabel(article, "all") ??
      (peopleOnly && peopleOnlyLabel ? peopleOnlyLabel : primary === "texas-football" ? "Texas football" : TOPICS[primary].label),
    ...(summary ? { summary } : {}),
    also: article === item.article ? item.also : otherOutletArticles(item.cluster, article),
    ...(article.image ? { image: quickImageSources(article.image.url) } : {}),
    updatedAt: item.cluster.newestAt,
  };
}

/** The deck: the ranked stream's stories from the last week, topped up to minStories with older ones. */
export function quickItems(key: StreamKey, now = BUILD_TIME): StreamItem[] {
  const items = stream(key);
  const cutoff = now.getTime() - FEED_CONFIG.staleAfterHours * HOUR_MS;
  const maxStories = QUICK_CONFIG.maxStories;
  let fresh = 0;
  for (let i = 0; i < items.length; i++) {
    if (items[i]!.cluster.newestAt >= cutoff) {
      fresh++;
      if (fresh >= maxStories) break;
    }
  }
  return items.slice(0, Math.min(maxStories, Math.max(fresh, QUICK_CONFIG.minStories)));
}

const pagesCache = new Map<StreamKey, QuickPage[]>();

export function quickPages(key: StreamKey): QuickPage[] {
  let cached = pagesCache.get(key);
  if (!cached) {
    const cards = quickItems(key).map((item, i) => quickCard(item, key, i));
    const pages = paginate(cards, QUICK_CONFIG.pageSize);
    cached = pages.map((page) => ({
      key,
      number: page.number,
      total: cards.length,
      cards: page.items,
      ...(page.number < pages.length ? { next: quickUrls(key, page.number + 1) } : {}),
    }));
    pagesCache.set(key, cached);
  }
  return cached;
}
