import type { Feed } from "../types";
import type { SourceContext } from "./context";
import type { SourceResult } from "./http";
import { fetchHtml } from "./html";
import { fetchRss } from "./rss";
import { fetchNewsSitemap, fetchSitemap } from "./sitemap";

export type { SourceContext } from "./context";
export type { ChildSitemapState, FetchState, FetchStats, SourceResult } from "./http";
export { hashBody } from "./http";
export { compactRobots, PoliteClient, type RobotsCacheEntry, RobotsDisallowedError } from "./polite";

/** Runs the adapter for the feed's source kind. Add a case here for each new Source kind. */
export function fetchSource(feed: Feed, context: SourceContext): Promise<SourceResult> {
  switch (feed.source.kind) {
    case "rss":
      return fetchRss(feed, context);
    case "news-sitemap":
      return fetchNewsSitemap(feed, context);
    case "sitemap":
      return fetchSitemap(feed, context);
    case "html":
      return fetchHtml(feed, context);
  }
}
