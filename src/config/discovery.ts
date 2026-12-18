import type { SourceKind, TopicId } from "../lib/types";

/**
 * Crawled sources (news sitemaps, sitemaps, section pages), verified 2026-12-16 by the
 * discovery-research agent. robots.txt allowing a path is NOT consent: a source whose terms
 * forbid automated access stays `enabled: false` until the publisher gives written permission.
 * src/config/feeds.ts turns enabled entries into feeds; disabled ones are never fetched.
 */
export interface DiscoverySource {
  enabled: boolean;
  id: string;
  name: string;
  kind: Exclude<SourceKind, "rss">;
  url: string;
  homepage: string;
  topics: TopicId[];
  scope: "team" | "broad";
  /** Where the headline comes from: the sitemap, JSON-LD, the link text, or (placeholder only) the URL slug. */
  titleFrom: "news:title" | "jsonld" | "anchor" | "url-slug";
  /** Whether new article pages may be fetched for their <head>; "blocked" means the site returns 403 to bots. */
  articleMeta: "allowed" | "disallowed" | "blocked";
  crawlDelaySec: number | null;
  /** Publisher terms allow only headline, link and date. */
  headlineOnly?: boolean;
  termsNote: string;
  termsCheckedAt: string;
}

// Terms permit (robots-tied) or are silent on automated access.
export const DISCOVERY_SOURCES: DiscoverySource[] = [
  {
    enabled: true,
    id: "ouraustin-news",
    name: "Our Austin",
    kind: "news-sitemap",
    url: "https://ouraustin.org/news-sitemap/0.xml",
    homepage: "https://ouraustin.org",
    topics: ["westlake", "texas-football"],
    scope: "broad",
    titleFrom: "news:title",
    articleMeta: "allowed",
    crawlDelaySec: null,
    termsNote:
      'ouraustin.org/terms: "Scrape, crawl, or harvest content or member data except as permitted by our robots.txt." robots.txt: Allow: /',
    termsCheckedAt: "2026-12-16",
  },
  {
    enabled: true,
    id: "ouraustin-stories",
    name: "Our Austin (stories sitemap)",
    kind: "sitemap",
    url: "https://ouraustin.org/sitemap/stories-0.xml",
    homepage: "https://ouraustin.org",
    topics: ["westlake", "texas-football"],
    scope: "broad",
    titleFrom: "url-slug",
    articleMeta: "allowed",
    crawlDelaySec: null,
    termsNote: "Same terms as ouraustin-news; lastmod backfill, poll a few times a day.",
    termsCheckedAt: "2026-12-16",
  },
  {
    enabled: true,
    id: "sportskeeda-news",
    name: "Sportskeeda",
    kind: "news-sitemap",
    url: "https://www.sportskeeda.com/news-sitemap.xml",
    homepage: "https://www.sportskeeda.com",
    topics: ["texas-football"],
    scope: "broad",
    titleFrom: "news:title",
    articleMeta: "disallowed",
    crawlDelaySec: null,
    headlineOnly: true,
    termsNote:
      'ToS silent on automated access; says files "may not be used to construct any kind of database". Store only headline+link+date.',
    termsCheckedAt: "2026-12-16",
  },
];

// robots.txt allows these and they return 200, but the ToS prohibits automated access
// without consent. Enable an entry only after written permission from the publisher.
export const PERMISSION_REQUIRED_SOURCES: DiscoverySource[] = [
  {
    enabled: false,
    id: "statesman-news",
    name: "Austin American-Statesman",
    kind: "news-sitemap",
    url: "https://www.statesman.com/sitemap/news/local.xml",
    homepage: "https://www.statesman.com",
    topics: ["texas-football", "texas-athletics", "westlake"],
    scope: "broad",
    titleFrom: "news:title",
    articleMeta: "allowed",
    crawlDelaySec: null,
    termsNote:
      'Hearst terms: "You may also not use any software robots, spider, crawlers, or other data gathering or extraction tools ... to access ... scrape or aggregate". One Hearst request covers Statesman/HC/DMN/Express-News.',
    termsCheckedAt: "2026-12-16",
  },
  {
    enabled: false,
    id: "houstonchronicle-news",
    name: "Houston Chronicle",
    kind: "news-sitemap",
    url: "https://www.houstonchronicle.com/sitemap/news/local.xml",
    homepage: "https://www.houstonchronicle.com",
    topics: ["texas-football", "texas-athletics"],
    scope: "broad",
    titleFrom: "news:title",
    articleMeta: "allowed",
    crawlDelaySec: null,
    termsNote: "Hearst terms prohibit robots/spiders/crawlers (same clause as statesman-news).",
    termsCheckedAt: "2026-12-16",
  },
  {
    enabled: false,
    id: "dallasnews-news",
    name: "Dallas Morning News",
    kind: "news-sitemap",
    url: "https://www.dallasnews.com/sitemap/news/local.xml",
    homepage: "https://www.dallasnews.com",
    topics: ["texas-football", "texas-athletics"],
    scope: "broad",
    titleFrom: "news:title",
    articleMeta: "allowed",
    crawlDelaySec: null,
    termsNote: "Hearst terms (rev. 2026-04-01) prohibit robots/spiders/crawlers.",
    termsCheckedAt: "2026-12-16",
  },
  {
    enabled: false,
    id: "expressnews-news",
    name: "San Antonio Express-News",
    kind: "news-sitemap",
    url: "https://www.expressnews.com/sitemap/news/local.xml",
    homepage: "https://www.expressnews.com",
    topics: ["texas-football", "texas-athletics"],
    scope: "broad",
    titleFrom: "news:title",
    articleMeta: "allowed",
    crawlDelaySec: null,
    termsNote: "Hearst terms prohibit robots/spiders/crawlers.",
    termsCheckedAt: "2026-12-16",
  },
  {
    enabled: false,
    id: "cbssports-news",
    name: "CBS Sports",
    kind: "news-sitemap",
    url: "https://www.cbssports.com/news-sitemap.xml",
    homepage: "https://www.cbssports.com",
    topics: ["texas-football"],
    scope: "broad",
    titleFrom: "news:title",
    articleMeta: "allowed",
    crawlDelaySec: null,
    termsNote:
      'CBSi terms: no "unauthorized spidering, \'scraping,\' data mining ... or use any other unauthorized automated means to gather data".',
    termsCheckedAt: "2026-12-16",
  },
  {
    enabled: false,
    id: "foxsports-news",
    name: "FOX Sports",
    kind: "news-sitemap",
    url: "https://www.foxsports.com/sitemap.xml?type=news",
    homepage: "https://www.foxsports.com",
    topics: ["texas-football"],
    scope: "broad",
    titleFrom: "news:title",
    articleMeta: "allowed",
    crawlDelaySec: null,
    termsNote:
      'Fox terms: no "automated system such as scripts, spiders, offline readers or bots in order to collect ... data". og:title sits ~66KB into the page.',
    termsCheckedAt: "2026-12-16",
  },
  {
    enabled: false,
    id: "sds-news",
    name: "Saturday Down South",
    kind: "news-sitemap",
    url: "https://www.saturdaydownsouth.com/news-sitemap.xml",
    homepage: "https://www.saturdaydownsouth.com",
    topics: ["texas-football"],
    scope: "broad",
    titleFrom: "news:title",
    articleMeta: "allowed",
    crawlDelaySec: null,
    termsNote: 'Sportradar terms: "Use any robot, spider, or other automatic device ... to access the Website for any purpose".',
    termsCheckedAt: "2026-12-16",
  },
  {
    enabled: false,
    id: "kxan-news",
    name: "KXAN",
    kind: "news-sitemap",
    url: "https://www.kxan.com/news-sitemap.xml",
    homepage: "https://www.kxan.com",
    topics: ["texas-football", "westlake"],
    scope: "broad",
    titleFrom: "news:title",
    articleMeta: "blocked",
    crawlDelaySec: null,
    termsNote:
      'Nexstar terms: "Scrape, data-mine or data-crawl the Properties ... for any purpose." Article pages return a PerimeterX 403; /tag/ is disallowed in robots.txt.',
    termsCheckedAt: "2026-12-16",
  },
  {
    enabled: false,
    id: "kvue-news",
    name: "KVUE",
    kind: "news-sitemap",
    url: "https://www.kvue.com/feeds/googlenews",
    homepage: "https://www.kvue.com",
    topics: ["texas-football", "westlake"],
    scope: "broad",
    titleFrom: "news:title",
    articleMeta: "blocked",
    crawlDelaySec: null,
    termsNote:
      "TEGNA terms ban automated scripts that 'strip, scrape, or mine data'; the only exception is public search engines under robots.txt. Article pages return an Akamai 403.",
    termsCheckedAt: "2026-12-16",
  },
  {
    enabled: false,
    id: "fox7-fastchanging",
    name: "FOX 7 Austin",
    kind: "sitemap",
    url: "https://www.fox7austin.com/sitemap.xml?type=fastchanging",
    homepage: "https://www.fox7austin.com",
    topics: ["texas-football", "westlake"],
    scope: "broad",
    titleFrom: "url-slug",
    articleMeta: "allowed",
    crawlDelaySec: null,
    termsNote: "Fox Television Stations terms are the same as Fox Sports (bots/spiders prohibited).",
    termsCheckedAt: "2026-12-16",
  },
  {
    enabled: false,
    id: "davecampbells-news",
    name: "Dave Campbell's Texas Football",
    kind: "news-sitemap",
    url: "https://www.davecampbells.com/news-sitemap.xml",
    homepage: "https://www.davecampbells.com",
    topics: ["westlake", "texas-football"],
    scope: "broad",
    titleFrom: "news:title",
    articleMeta: "allowed",
    crawlDelaySec: null,
    termsNote:
      'Terms (2026-12-05): "Do not use bots, scripts, or other automated tools to ... collect content." The clause sits under fan submissions, so it is ambiguous. texasfootball.com 301-redirects here.',
    termsCheckedAt: "2026-12-16",
  },
];
