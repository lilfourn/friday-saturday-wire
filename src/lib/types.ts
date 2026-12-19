export type TopicId = "texas-football" | "texas-athletics" | "westlake";

export const TOPIC_IDS: readonly TopicId[] = ["texas-football", "westlake", "texas-athletics"];

export type FeedKind = "article" | "video" | "podcast" | "discussion";

/**
 * Keyword rules for needsFilter feeds. Matching is case-insensitive and whole-word, on the
 * title and snippet after `ignore` phrases are blanked. An item belongs to the topic when:
 * - it is anchored: a feed with `scope: "team"` anchors every item; otherwise the text has an
 *   `include` phrase, or a `weak` anchor that passes the weak rules;
 * - it has at least one `require` phrase (when given): the sport check;
 * - it has no `exclude` phrase, and no `excludeUnless.phrases` phrase unless an
 *   `excludeUnless.unless` phrase is also present.
 * `policyExclude` vetoes the topic for every feed, filtered or not.
 */
export interface Topic {
  /** Short chip text. */
  label: string;
  /** Page heading. */
  title: string;
  slug: string;
  description: string;
  /** Strong anchors: one is enough, in the title or the snippet. */
  include: string[];
  /** Anchors that are ambiguous on their own ("Texas", "Westlake"). */
  weak?: WeakAnchors;
  require?: string[];
  exclude: string[];
  /** E.g. other sports veto football unless the text also says "football". */
  excludeUnless?: { phrases: string[]; unless: string[] };
  /** Vetoes for every feed, including feeds that need no filter (the Westlake minors policy). */
  policyExclude?: string[];
  /** Look-alike names removed before matching, e.g. "Texas A&M" so it never counts as "Texas". */
  ignore?: string[];
  /**
   * Adds the topic to items from any feed that name one of `names` together with one of `with`,
   * e.g. a UT player who went to Westlake, in a story that also says "Westlake".
   */
  crossover?: { names: string[]; with: string[] };
}

export interface WeakAnchors {
  phrases: string[];
  /** Only a title mention counts. */
  titleOnly?: boolean;
  /** Any of these vetoes a weak anchor (never a strong one). */
  exclude?: string[];
  /**
   * When set, a weak anchor on a broad feed also needs one of these phrases, or an article URL
   * path matching `urlPattern`.
   */
  context?: string[];
  urlPattern?: RegExp;
}

/** How a feed's items are fetched. Each kind has one adapter in src/lib/sources/. */
export type Source =
  | {
      kind: "rss";
      /** Keep only the first N items and stop reading after them (podcast feeds run to 12 MB). */
      maxItems?: number;
      /** Show each item's <source> element as the publisher (aggregator feeds such as Yahoo Sports). */
      itemSource?: boolean;
    }
  | { kind: "news-sitemap" }
  | {
      kind: "sitemap";
      /** Only URLs whose lastmod is this recent. */
      maxAgeDays?: number;
    }
  | { kind: "html" };

export type SourceKind = Source["kind"];

/**
 * - team: every item is about UT or Westlake; topic routing only checks the sport.
 * - broad: items cover other teams too; topic routing needs an anchor.
 */
export type FeedScope = "team" | "broad";

export interface Feed {
  id: string;
  /** Publisher name shown on every story. Several feeds can share one. */
  name: string;
  /** The endpoint the source adapter fetches. */
  url: string;
  homepage: string;
  source: Source;
  kind: FeedKind;
  /** Empty only on a people-only feed. */
  topics: TopicId[];
  /** No topic: keep an item only when it names a tracked person (src/config/people.ts). */
  peopleOnly?: boolean;
  /** true: an item must match a topic's keyword rules; false: every item belongs to `topics`. */
  needsFilter: boolean;
  scope: FeedScope;
  /** Whether the feed itself usually supplies images. */
  hasImages: boolean;
  /** Ranking weight of the outlet, about 0.2 (low) to 1 (the official team site). See src/lib/rank.ts. */
  weight: number;
  /** Image URLs containing any of these are dropped (stock photos, school logos). */
  imageDenyPatterns?: string[];
  /** Whether new article pages may be fetched for their <head> metadata. Defaults to "allowed". */
  articleMeta?: "allowed" | "disallowed" | "blocked";
  /** Publisher terms allow only headline, link and date: no snippet, no image, no page fetch. */
  headlineOnly?: boolean;
  /** Minimum seconds between requests to this feed's host when robots.txt sets none. */
  crawlDelaySec?: number | null;
  /** What we checked about the publisher's terms and robots.txt before listing the feed. */
  termsNote: string;
  /** ISO date of that check. */
  termsCheckedAt: string;
}

/** An image the feed or the article's own <head> supplied. Hotlinked from the publisher, never copied. */
export interface ArticleImage {
  url: string;
  width?: number;
  height?: number;
}

/** What every source adapter returns. The shared pipeline normalizes, filters, dedupes and merges it. */
export interface RawItem {
  /** Empty when the source has no headline (plain sitemaps); article-meta must then supply one. */
  title: string;
  /** May be relative; the pipeline resolves it against the feed homepage and canonicalizes it. */
  url: string;
  publishedAt?: Date;
  /** Sitemap lastmod: orders article-meta fetches and stands in for a date the page does not give. */
  updatedAt?: Date;
  /** Description text or HTML from the source, never the full article. The pipeline cuts it to about one sentence. */
  snippet?: string;
  image?: ArticleImage;
  sourceName: string;
  /** Words from the URL slug, used only to decide whether the page is worth an article-meta fetch. */
  slugText?: string;
  /**
   * The publisher's own feed text, for the summarizer's transient data/source-material.json only
   * (never stored in data/articles.json): the full description and, when the feed item carries
   * it, its content:encoded / Atom content.
   */
  material?: { description?: string; feedContent?: string };
}

export interface Article {
  /** Stable hash of the canonical URL. */
  id: string;
  /** Exactly as the publisher gives it, with entities decoded and whitespace trimmed. */
  title: string;
  url: string;
  source: string;
  sourceHomepage?: string;
  kind: FeedKind;
  publishedAt: string;
  /** About one sentence from the feed's own description or the page's meta description. */
  snippet?: string;
  image?: ArticleImage;
  /** Empty for a people-only story: no Texas or Westlake angle, but it names a tracked person. */
  topics: TopicId[];
  feedId: string;
  /** Players, coaches, opponents and tracked people (src/config/people.ts) named in the title or snippet. */
  entities?: string[];
  /** Current and former UT athletes named in the story. Only the calendar's Alumni news tab reads it. */
  athletes?: string[];
  /** Id of the earliest article about the same story (src/lib/cluster.ts). */
  clusterId?: string;
}
