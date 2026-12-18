import { XMLParser } from "fast-xml-parser";
import { parseFeedDate } from "../dates";
import { cleanTitle, decodeEntities } from "../text";
import type { ArticleImage, Feed, RawItem } from "../types";
import { httpsUrl } from "../url";
import type { SourceContext } from "./context";
import type { ChildSitemapState, FetchState, SourceResult } from "./http";

const ACCEPT = "application/xml, text/xml;q=0.9, */*;q=0.5";

/** Child sitemaps read from a sitemap index, newest lastmod first. */
const MAX_CHILD_SITEMAPS = 3;

type XmlNode = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: true,
  // Publishers spell the news and image namespaces with different prefixes.
  removeNSPrefix: true,
  parseTagValue: false,
  htmlEntities: true,
  isArray: (name) => name === "url" || name === "sitemap" || name === "image",
});

export interface SitemapEntry {
  loc: string;
  lastmod?: Date;
  /** news:title */
  title?: string;
  /** news:publication_date */
  publishedAt?: Date;
  /** First image:loc */
  image?: string;
}

export type SitemapDocument =
  | { type: "index"; sitemaps: { loc: string; lastmod?: Date }[] }
  | { type: "urlset"; urls: SitemapEntry[] };

function text(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return text(value[0]);
  if (value && typeof value === "object") return text((value as XmlNode)["#text"]);
  return "";
}

function nodes(value: unknown): XmlNode[] {
  const list = Array.isArray(value) ? value : value === undefined ? [] : [value];
  return list.filter((v): v is XmlNode => typeof v === "object" && v !== null);
}

/** Parses a sitemap index or a urlset, including the Google News and image extensions. */
export function parseSitemap(xml: string): SitemapDocument {
  const doc = parser.parse(xml) as XmlNode;
  const index = doc.sitemapindex as XmlNode | undefined;
  if (index) {
    return {
      type: "index",
      sitemaps: nodes(index.sitemap)
        .map((s) => ({ loc: text(s.loc), lastmod: parseFeedDate(text(s.lastmod)) }))
        .filter((s) => s.loc),
    };
  }
  const urlset = doc.urlset as XmlNode | undefined;
  if (!urlset) throw new Error("Not a sitemap");
  const urls = nodes(urlset.url).flatMap((u): SitemapEntry[] => {
    const loc = text(u.loc);
    if (!loc) return [];
    const news = nodes(u.news)[0];
    const title = news ? cleanTitle(text(news.title)) : "";
    const publishedAt = news ? parseFeedDate(text(news.publication_date)) : undefined;
    const image = nodes(u.image).map((i) => text(i.loc)).find(Boolean);
    const lastmod = parseFeedDate(text(u.lastmod));
    return [
      {
        loc: decodeEntities(loc),
        ...(lastmod ? { lastmod } : {}),
        ...(title ? { title } : {}),
        ...(publishedAt ? { publishedAt } : {}),
        ...(image ? { image: decodeEntities(image) } : {}),
      },
    ];
  });
  return { type: "urlset", urls };
}

/** "texas-longhorns-beat-ohio-state-24-23" → "texas longhorns beat ohio state 24 23". */
export function slugText(url: string): string {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return "";
  }
  const segment = (path.split("/").filter(Boolean).at(-1) ?? "").replace(/\.[a-z]{3,4}$/i, "");
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    decoded = segment;
  }
  return decoded
    .replace(/[-_+]+/g, " ")
    .replace(/\b\d{6,}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function image(url: string | undefined): ArticleImage | undefined {
  const safe = url ? httpsUrl(url) : null;
  return safe ? { url: safe } : undefined;
}

export function entryToItem(entry: SitemapEntry, sourceName: string): RawItem {
  const img = image(entry.image);
  return {
    title: entry.title ?? "",
    url: entry.loc,
    sourceName,
    ...(entry.publishedAt ? { publishedAt: entry.publishedAt } : {}),
    ...(entry.lastmod ? { updatedAt: entry.lastmod } : {}),
    ...(img ? { image: img } : {}),
    slugText: slugText(entry.loc),
  };
}

function childFetchState(loc: string, prev: ChildSitemapState | undefined): FetchState | undefined {
  if (!prev || (!prev.etag && !prev.lastModified)) return undefined;
  return {
    url: loc,
    ...(prev.etag ? { etag: prev.etag } : {}),
    ...(prev.lastModified ? { lastModified: prev.lastModified } : {}),
  };
}

async function readUrlset(feed: Feed, context: SourceContext): Promise<SourceResult> {
  const minGapMs = feed.crawlDelaySec ? feed.crawlDelaySec * 1000 : undefined;
  const response = await context.client.get(feed.url, ACCEPT, {
    purpose: "crawl",
    previous: context.previous,
    ...(minGapMs ? { minGapMs } : {}),
    ...(context.trackContentHash ? { trackContentHash: true } : {}),
  });
  if (response.status === "not-modified") return response;
  const doc = parseSitemap(response.body);
  if (doc.type === "urlset") {
    return { status: "ok", items: doc.urls.map((u) => entryToItem(u, feed.name)), state: response.state };
  }
  const children = [...doc.sitemaps]
    .sort((a, b) => (b.lastmod?.getTime() ?? 0) - (a.lastmod?.getTime() ?? 0) || a.loc.localeCompare(b.loc))
    .slice(0, MAX_CHILD_SITEMAPS);
  const prevChildren = context.previous?.url === feed.url ? context.previous.children : undefined;
  const nextChildren: Record<string, ChildSitemapState> = {};

  interface PendingChild {
    index: number;
    loc: string;
    lastmod?: string;
    prev?: ChildSitemapState;
  }
  const toFetch: PendingChild[] = [];
  children.forEach((child, index) => {
    const lastmod = child.lastmod?.toISOString();
    const prev = prevChildren?.[child.loc];
    // Skip re-fetching any child sitemap whose index <lastmod> hasn't changed since the last run.
    if (lastmod && prev?.lastmod === lastmod) {
      nextChildren[child.loc] = { ...prev };
      return;
    }
    toFetch.push({ index, loc: child.loc, ...(lastmod ? { lastmod } : {}), ...(prev ? { prev } : {}) });
  });

  // Pre-warm robots.txt for any child sitemap hosted on a different origin than the index.
  const parentOrigin = new URL(feed.url).origin;
  const extraOrigins = toFetch.filter((c) => {
    try {
      return new URL(c.loc).origin !== parentOrigin;
    } catch {
      return false;
    }
  });
  if (extraOrigins.length > 0) await context.client.preloadRobots(extraOrigins.map((c) => c.loc));

  const perChildItems: RawItem[][] = Array.from({ length: children.length }, () => []);
  await Promise.all(
    toFetch.map(async (child) => {
      const childResponse = await context.client.get(child.loc, ACCEPT, {
        purpose: "crawl",
        previous: childFetchState(child.loc, child.prev),
        ...(minGapMs ? { minGapMs } : {}),
      });
      if (childResponse.status === "not-modified") {
        nextChildren[child.loc] = {
          ...(child.prev ?? {}),
          ...(child.lastmod ? { lastmod: child.lastmod } : {}),
        };
        return;
      }
      nextChildren[child.loc] = {
        ...(child.lastmod ? { lastmod: child.lastmod } : {}),
        ...(childResponse.state.etag ? { etag: childResponse.state.etag } : {}),
        ...(childResponse.state.lastModified ? { lastModified: childResponse.state.lastModified } : {}),
      };
      const childDoc = parseSitemap(childResponse.body);
      if (childDoc.type === "urlset") {
        perChildItems[child.index] = childDoc.urls.map((u) => entryToItem(u, feed.name));
      }
    }),
  );

  const items: RawItem[] = [];
  for (const list of perChildItems) items.push(...list);
  return { status: "ok", items, state: { ...response.state, children: nextChildren } };
}

/** Google News sitemap: headline, publication date and image come with each URL, so no page fetch is needed. */
export function fetchNewsSitemap(feed: Feed, context: SourceContext): Promise<SourceResult> {
  return readUrlset(feed, context);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Plain sitemap: URL and lastmod only, limited to recently modified URLs. Items have no
 * headline until article-meta supplies one; items it cannot complete are dropped.
 */
export async function fetchSitemap(feed: Feed, context: SourceContext, now = new Date()): Promise<SourceResult> {
  const result = await readUrlset(feed, context);
  if (result.status !== "ok") return result;
  const maxAgeDays = feed.source.kind === "sitemap" ? (feed.source.maxAgeDays ?? 3) : 3;
  const cutoff = now.getTime() - maxAgeDays * DAY_MS;
  return { ...result, items: result.items.filter((item) => (item.updatedAt?.getTime() ?? 0) >= cutoff) };
}
