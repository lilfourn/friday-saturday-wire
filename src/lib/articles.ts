import { TOPICS } from "../config/topics";
import { assignClusters } from "./cluster";
import { type EntityIndex, tagEntities } from "./entities";
import { ENTITY_INDEX } from "./entity-data";
import { deniedImage } from "./images";
import { matchTrackedPeople } from "./people";
import { makeSnippet } from "./text";
import { matchTopics } from "./topic-match";
import type { Article, Feed, RawItem, Topic, TopicId } from "./types";
import { articleId, canonicalizeUrl } from "./url";

/** Current and former UT athletes named in a story. `topics` is empty when deciding whether to keep a people-only story. */
export type AthleteMatcher = (feed: Feed, title: string, snippet: string | undefined, topics: readonly TopicId[]) => string[];

const DAY_MS = 24 * 60 * 60 * 1000;
/** Tolerated publisher clock skew. Items dated further ahead are skipped until their time comes. */
const MAX_FUTURE_MS = 60 * 60 * 1000;

/**
 * The shared pipeline step after every source adapter: canonicalizes the URL, cuts the
 * snippet to one sentence and applies topic rules. Returns null when the item has no
 * usable link, headline or date, or matches no topic and names no tracked person. An item that
 * matches no topic but names a tracked person (src/config/people.ts) is kept with no topics: a
 * people-only story. Every stored field comes from the source, so the stored list is a pure
 * function of what the sources say.
 */
export function toArticle(
  feed: Feed,
  item: RawItem,
  now: Date,
  topics: Record<TopicId, Topic> = TOPICS,
  athletes?: AthleteMatcher,
): Article | null {
  const publishedAt = item.publishedAt ?? item.updatedAt;
  if (!item.title || !publishedAt) return null;
  if (publishedAt.getTime() > now.getTime() + MAX_FUTURE_MS) return null;
  const url = canonicalizeUrl(item.url, feed.homepage);
  if (!url) return null;
  const snippet = makeSnippet(item.snippet);
  const matched = matchTopics(feed, item.title, snippet, topics, url);
  if (matched.length === 0 && matchTrackedPeople(item.title, snippet, false).length === 0 &&
    !athletes?.(feed, item.title, snippet, []).length) return null;

  const article: Article = {
    id: articleId(url),
    title: item.title,
    url,
    source: item.sourceName,
  } as Article;
  if (feed.homepage) article.sourceHomepage = feed.homepage;
  article.kind = feed.kind;
  article.publishedAt = publishedAt.toISOString();
  if (!feed.headlineOnly) {
    if (snippet) article.snippet = snippet;
    if (item.image && !deniedImage(item.image.url, feed.imageDenyPatterns)) {
      article.image = { ...item.image };
    }
  }
  article.topics = matched;
  article.feedId = feed.id;
  return article;
}

export interface MergeOptions {
  now: Date;
  /** In priority order: when two feeds carry the same URL, the earlier feed's copy is kept. */
  feeds: Feed[];
  removedUrls?: string[];
  maxAgeDays?: number;
  /** Most articles kept, newest first. Westlake stories are kept on top of it. */
  limit?: number;
  topics?: Record<TopicId, Topic>;
  entityIndex?: EntityIndex;
  athletes?: AthleteMatcher;
}

function byNewest(a: Article, b: Article): number {
  return b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id);
}

/**
 * Merges freshly fetched articles into the stored history, one entry per canonical URL.
 * The same feed's latest fields win; between feeds, the higher-priority feed's copy wins, so
 * a conditional GET answering 304 for one feed never flips which copy is stored. A snippet or
 * image missing from the winner is taken from the other copy (e.g. one article-meta supplied
 * on an earlier run). Re-applies the current feed, topic, entity and removal config to every
 * item and recomputes story clusters, so merging the same input again returns the same list.
 */
export function mergeArticles(existing: Article[], incoming: Article[], options: MergeOptions): Article[] {
  const { now, feeds, removedUrls = [], maxAgeDays = 60, limit = 1000, topics = TOPICS, entityIndex = ENTITY_INDEX } = options;

  const feedsById = new Map<string, Feed>();
  const priority = new Map<string, number>();
  for (let i = 0; i < feeds.length; i++) {
    const feed = feeds[i]!;
    feedsById.set(feed.id, feed);
    priority.set(feed.id, i);
  }

  const removed = new Set<string>();
  for (let i = 0; i < removedUrls.length; i++) {
    const canon = canonicalizeUrl(removedUrls[i]!);
    if (canon !== null) removed.add(articleId(canon));
  }
  const cutoff = now.getTime() - maxAgeDays * DAY_MS;

  const byId = new Map<string, Article>();
  const ingestOne = (article: Article) => {
    const current = byId.get(article.id);
    if (!current) {
      byId.set(article.id, article);
      return;
    }
    const nextWins = (priority.get(article.feedId) ?? Infinity) <= (priority.get(current.feedId) ?? Infinity);
    const winner = nextWins ? article : current;
    const other = nextWins ? current : article;
    if ((!winner.snippet && other.snippet) || (!winner.image && other.image)) {
      byId.set(article.id, {
        ...winner,
        ...(!winner.snippet && other.snippet ? { snippet: other.snippet } : {}),
        ...(!winner.image && other.image ? { image: other.image } : {}),
      });
    } else {
      byId.set(article.id, winner);
    }
  };
  for (let i = 0; i < existing.length; i++) ingestOne(existing[i]!);
  for (let i = 0; i < incoming.length; i++) ingestOne(incoming[i]!);

  const kept: Article[] = [];
  for (const article of byId.values()) {
    const feed = feedsById.get(article.feedId);
    if (!feed || removed.has(article.id) || Date.parse(article.publishedAt) < cutoff) continue;
    const matched = matchTopics(feed, article.title, article.snippet, topics, article.url);
    if (matched.length === 0 && matchTrackedPeople(article.title, article.snippet, false).length === 0 &&
      !options.athletes?.(feed, article.title, article.snippet, []).length) continue;

    const snippet = !feed.headlineOnly && article.snippet ? article.snippet : undefined;
    const image =
      !feed.headlineOnly && article.image && !deniedImage(article.image.url, feed.imageDenyPatterns) ? article.image : undefined;

    const clean: Article = {
      id: article.id,
      title: article.title,
      url: article.url,
      source: article.source,
    } as Article;
    if (article.sourceHomepage) clean.sourceHomepage = article.sourceHomepage;
    clean.kind = feed.kind;
    clean.publishedAt = article.publishedAt;
    if (snippet) clean.snippet = snippet;
    if (image) clean.image = { ...image };
    clean.topics = matched;
    clean.feedId = article.feedId;
    kept.push(clean);
  }

  kept.sort(byNewest);
  // Westlake gets a few stories a week and Texas dozens a day, so one shared cap would push
  // Westlake's season out within days. Only maxAgeDays removes a Westlake story.
  let others = 0;
  const limited = kept.length > limit ? kept.filter((a) => a.topics.includes("westlake") || ++others <= limit) : kept;

  // Tag entities only for articles surviving the limit cap: roster, staff and opponents, then
  // tracked people not already named.
  for (let i = 0; i < limited.length; i++) {
    const article = limited[i]!;
    const entities = tagEntities(entityIndex, article.title, article.snippet, article.topics);
    const people = matchTrackedPeople(article.title, article.snippet, article.topics.length > 0);
    for (let p = 0; p < people.length; p++) if (!entities.includes(people[p]!)) entities.push(people[p]!);
    if (entities.length > 0) article.entities = entities;
    // Kept apart from `entities`, which drives clustering, ranking, ring captions and search.
    const athletes = options.athletes?.(feedsById.get(article.feedId)!, article.title, article.snippet, article.topics);
    if (athletes?.length) article.athletes = athletes;
  }

  const clusters = assignClusters(limited);
  for (let i = 0; i < limited.length; i++) {
    const article = limited[i]!;
    article.clusterId = clusters.get(article.id)!;
  }
  return limited;
}

export function serializeArticles(articles: Article[]): string {
  return `${JSON.stringify(articles, null, 2)}\n`;
}
