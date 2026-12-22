import type { Feed, FeedKind, FeedScope, Source, TopicId } from "../lib/types";
import { DISCOVERY_SOURCES, type DiscoverySource } from "./discovery";

// RSS feeds verified 2026-12-16 by the feed-research agents: HTTP 200, valid XML, robots-allowed
// for the FridaySaturdayWire User-Agent. Aggregators that forbid reuse (Google News) are excluded;
// YouTube feeds are excluded because robots.txt disallows /feeds/videos.xml.
//
// `weight` is the outlet's ranking weight (src/lib/rank.ts): 1 for the official team site, about
// 0.8 for beat outlets, about 0.6 for national outlets and aggregators, lower for student media,
// fan blogs and podcasts.

const T = "2026-12-16";

/**
 * What we checked about a publisher's terms, and whether ingest may fetch its article pages for
 * <head> metadata (src/lib/sources/article-meta.ts): "disallowed" when the terms bar robots,
 * spiders or scraping (the RSS feed is the channel the publisher offers), "blocked" when the
 * pages answer bots with a 403.
 */
interface Terms {
  note: string;
  articleMeta: NonNullable<Feed["articleMeta"]>;
}
const pagesAllowed = (note: string): Terms => ({ note, articleMeta: "allowed" });
const noPages = (note: string): Terms => ({ note, articleMeta: "disallowed" });
const pagesBlocked = (note: string): Terms => ({ note, articleMeta: "blocked" });

const SIDEARM = pagesAllowed(
  "FLAG personal, non-commercial: SIDEARM/Learfield ToS lists RSS & API as covered Services; content 'intended for your personal, noncommercial use'.",
);
const PMC = noPages(
  "FLAG personal, non-commercial: PMC ToU s.19 Content Feeds: use headlines as provided, unmodified; link directly to full article (no interstitial); attribute site. Services for personal, non-commercial use. ToU bars robots, spiders and crawlers except public search engines.",
);
const ON3 = pagesBlocked(
  "FLAG personal, non-commercial: On3 ToS licenses content for 'personal, non-commercial, lawful use only'. No RSS clause. on3.com answers bots with a 403.",
);
const MINUTE = noPages(
  "Minute Media ToU (SI, FanSided): may include content in outgoing RSS feeds to third parties; bars 'any automatic use ... designed to gather information' (bots, crawlers, spiders).",
);
const NEXSTAR = noPages(
  "FLAG personal, non-commercial: Nexstar ToU: 'for your personal and non-commercial use only'. No RSS clause. Bars scraping and data-crawling; article pages return a PerimeterX 403.",
);
const TEGNA = noPages(
  "FLAG personal, non-commercial: TEGNA ToS: license 'solely for your personal, noncommercial use'. No RSS clause. Bars automated scripts that scrape or mine data.",
);
const FOX = noPages(
  "FLAG personal, non-commercial: Fox Local ToU: 'for your personal, non-commercial use'. No RSS clause. Bars scraping Content.",
);
const SINCLAIR = noPages(
  "FLAG personal, non-commercial: Sinclair T&C: display/print 'for your personal, non-commercial use'. No RSS clause. Bars mining, scraping and data-extraction tools.",
);
const AUDACY = noPages(
  "FLAG personal, non-commercial: Audacy T&C: 'only for your own personal, non-commercial Use'. No RSS clause. Bars unauthorized spidering and scraping.",
);
const YAHOO = pagesAllowed(
  "Yahoo permits feed display without modification, with attribution and a link to the full article on Yahoo. Each item's <source> is shown as the publisher; the link stays on Yahoo.",
);
const ESPN = noPages(
  "FLAG personal, non-commercial: ESPN RSS Terms: display only as provided, link to espn.com URLs, attribute ESPN, no ads in RSS content, no modification of headlines/summaries/URLs. Disney ToU personal noncommercial; bars robots, spiders and scripts.",
);
const NYT = pagesBlocked(
  "FLAG personal, non-commercial: NYT RSS page allows its feeds 'for personal use in a news reader or as part of a non-commercial blog'; NYT ToS covers The Athletic and its RSS feeds. Article pages return 403 to bots.",
);
const CBS = noPages(
  "FLAG personal, non-commercial: CBSi ToU: content for 'personal, non-commercial purposes'; bars unauthorized spidering and scraping. The news sitemap stays disabled.",
);
const IHEART = pagesAllowed(
  "FLAG personal, non-commercial: iHeart ToU: 'private, non-commercial use'; lists RSS feeds as a service. Show feed hosted on Spreaker for podcast apps.",
);
const MEGAPHONE = "Hosted on Megaphone (Spotify ToS: personal, non-commercial use); the podcast RSS is published for podcast apps.";
const NO_TERMS = (where: string) => pagesAllowed(`None found (${where}).`);

/** KXAN's stock team graphics (KXAN_Sports_Westlake_1920x1080.jpg is the Chaparrals logo). */
const KXAN_STOCK = ["/KXAN_Sports_", "/logos/", "logo."];

interface RssFeed {
  id: string;
  name: string;
  url: string;
  homepage: string;
  topics: TopicId[];
  needsFilter: boolean;
  scope: FeedScope;
  kind: FeedKind;
  hasImages: boolean;
  weight: number;
  terms: Terms;
  maxItems?: number;
  itemSource?: boolean;
  imageDenyPatterns?: string[];
  peopleOnly?: boolean;
}

/** Podcast feeds run to 12 MB; only the newest items are read. */
const PODCAST_ITEMS = 20;

function rss({ maxItems, itemSource, terms, ...feed }: RssFeed): Feed {
  const source: Source = {
    kind: "rss",
    ...(maxItems ? { maxItems } : feed.kind === "podcast" ? { maxItems: PODCAST_ITEMS } : {}),
    ...(itemSource ? { itemSource } : {}),
  };
  return {
    ...feed,
    source,
    ...(terms.articleMeta !== "allowed" ? { articleMeta: terms.articleMeta } : {}),
    termsNote: terms.note,
    termsCheckedAt: T,
  };
}

/** One official per-sport feed: every item belongs to texas-athletics. */
function official(path: string, sport: string): Feed {
  return rss({ id: `texaslonghorns-${path}`, name: "TexasLonghorns.com", url: `https://texaslonghorns.com/rss?path=${path}`, homepage: `https://texaslonghorns.com/sports/${sport}`, topics: ["texas-athletics"], needsFilter: false, scope: "team", kind: "article", hasImages: true, weight: 1, terms: SIDEARM, imageDenyPatterns: ["/logos/"] });
}

const UT_ALL: TopicId[] = ["texas-football", "texas-athletics"];
const LOCAL_ALL: TopicId[] = ["texas-football", "texas-athletics", "westlake"];

const RSS_FEEDS: Feed[] = [
  // Official site: per-sport feeds before the all-sports feed. The all-sports feed spans about a day
  // and robots.txt asks for 30 s between requests, so other sports come from it alone.
  rss({ id: "texaslonghorns-football", name: "TexasLonghorns.com", url: "https://texaslonghorns.com/rss?path=football", homepage: "https://texaslonghorns.com/sports/football", topics: ["texas-football"], needsFilter: false, scope: "team", kind: "article", hasImages: true, weight: 1, terms: SIDEARM, imageDenyPatterns: ["/logos/"] }),
  official("mbball", "mens-basketball"),
  official("wbball", "womens-basketball"),
  official("baseball", "baseball"),
  official("softball", "softball"),
  official("wvball", "womens-volleyball"),
  rss({ id: "texaslonghorns-all", name: "TexasLonghorns.com", url: "https://texaslonghorns.com/rss", homepage: "https://texaslonghorns.com/", topics: UT_ALL, needsFilter: true, scope: "team", kind: "article", hasImages: true, weight: 1, terms: SIDEARM, imageDenyPatterns: ["/logos/"] }),

  // Longhorns beat outlets.
  rss({ id: "bon-football", name: "Burnt Orange Nation", url: "https://www.burntorangenation.com/rss/texas-longhorns-football/index.xml", homepage: "https://www.burntorangenation.com/", topics: ["texas-football"], needsFilter: false, scope: "team", kind: "article", hasImages: true, weight: 0.8, terms: PMC }),
  rss({ id: "bon-all", name: "Burnt Orange Nation", url: "https://www.burntorangenation.com/rss/index.xml", homepage: "https://www.burntorangenation.com/", topics: UT_ALL, needsFilter: true, scope: "team", kind: "article", hasImages: true, weight: 0.8, terms: PMC }),
  rss({ id: "on3-inside-texas", name: "Inside Texas", url: "https://www.on3.com/teams/texas-longhorns/feed/", homepage: "https://www.on3.com/teams/texas-longhorns/", topics: UT_ALL, needsFilter: true, scope: "team", kind: "article", hasImages: true, weight: 0.85, terms: ON3 }),
  rss({ id: "orangebloods", name: "Orangebloods", url: "https://www.orangebloods.com/feed/", homepage: "https://www.orangebloods.com/", topics: UT_ALL, needsFilter: true, scope: "team", kind: "article", hasImages: false, weight: 0.85, terms: pagesAllowed("FLAG personal, non-commercial: OrangeBlood Inc. ToU 'for your personal, non-commercial use only'. No RSS clause.") }),
  // The Athletic's Texas team feed also carries national stories that barely mention Texas, so it is filtered like a broad feed.
  rss({ id: "athletic-texas-football", name: "The Athletic", url: "https://www.nytimes.com/athletic/rss/college-football/texas-longhorns-college-football/", homepage: "https://www.nytimes.com/athletic/college-football/team/texas-longhorns-college-football/", topics: ["texas-football"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.75, terms: NYT }),
  rss({ id: "si-longhorns", name: "Longhorns On SI", url: "https://www.si.com/college/texas/feed", homepage: "https://www.si.com/college/texas", topics: UT_ALL, needsFilter: true, scope: "team", kind: "article", hasImages: true, weight: 0.65, terms: MINUTE }),
  rss({ id: "hookem-headlines", name: "Hook 'Em Headlines", url: "https://hookemheadlines.com/feed/", homepage: "https://hookemheadlines.com/", topics: UT_ALL, needsFilter: true, scope: "team", kind: "article", hasImages: true, weight: 0.5, terms: MINUTE }),
  rss({ id: "yardbarker-texas", name: "Yardbarker", url: "https://www.yardbarker.com/rss/school/61", homepage: "https://www.yardbarker.com/colleges/texas_longhorns/61", topics: UT_ALL, needsFilter: true, scope: "team", kind: "article", hasImages: false, weight: 0.45, terms: noPages("FLAG: Yardbarker ToU bars automated tools (robots, spiders) 'to use the Service or store, copy ... any Content'. The feed is the Texas team page's rel=alternate RSS.") }),
  rss({ id: "daily-texan-football", name: "The Daily Texan", url: "https://thedailytexan.com/category/sports/football/feed/", homepage: "https://thedailytexan.com/", topics: ["texas-football"], needsFilter: false, scope: "team", kind: "article", hasImages: false, weight: 0.5, terms: NO_TERMS("no terms page; footer links RSS") }),
  rss({ id: "daily-texan-sports", name: "The Daily Texan", url: "https://thedailytexan.com/category/sports/feed/", homepage: "https://thedailytexan.com/", topics: UT_ALL, needsFilter: true, scope: "team", kind: "article", hasImages: false, weight: 0.5, terms: NO_TERMS("no terms page; footer links RSS") }),
  rss({ id: "austin-horns-fan", name: "Austin Horns Fan", url: "https://austinhornsfan.com/feed/", homepage: "https://austinhornsfan.com/", topics: UT_ALL, needsFilter: true, scope: "team", kind: "article", hasImages: true, weight: 0.3, terms: NO_TERMS("fan blog; no terms page") }),
  rss({ id: "redcup-texas", name: "RedCup Texas", url: "https://redcuptexas.substack.com/feed", homepage: "https://redcuptexas.substack.com/", topics: UT_ALL, needsFilter: true, scope: "team", kind: "article", hasImages: true, weight: 0.3, terms: noPages("FLAG: Substack ToS bars crawling or scraping Substack pages; the newsletter's /feed RSS is offered to readers. Publication has no terms of its own.") }),

  // Austin TV and radio.
  rss({ id: "kxan-horns-report", name: "KXAN", url: "https://www.kxan.com/sports-general/horns-report/feed/", homepage: "https://www.kxan.com/sports-general/horns-report/", topics: UT_ALL, needsFilter: true, scope: "team", kind: "article", hasImages: true, weight: 0.8, terms: NEXSTAR, imageDenyPatterns: KXAN_STOCK }),
  rss({ id: "kvue-longhorns", name: "KVUE", url: "https://www.kvue.com/feeds/syndication/rss/sports/ncaa/longhorns", homepage: "https://www.kvue.com/longhorns", topics: UT_ALL, needsFilter: true, scope: "team", kind: "article", hasImages: true, weight: 0.75, terms: TEGNA }),
  rss({ id: "fox7-longhorns-football", name: "FOX 7 Austin", url: "https://www.fox7austin.com/rss/tags/ncaa-football,longhorns", homepage: "https://www.fox7austin.com/tag/ncaa-football/longhorns", topics: ["texas-football"], needsFilter: false, scope: "team", kind: "article", hasImages: true, weight: 0.7, terms: FOX }),
  rss({ id: "fox7-high-school", name: "FOX 7 Austin", url: "https://www.fox7austin.com/rss/tags/high-school", homepage: "https://www.fox7austin.com/tag/high-school", topics: ["westlake"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.7, terms: FOX }),
  rss({ id: "fox7-sports", name: "FOX 7 Austin", url: "https://www.fox7austin.com/rss/tags/sports", homepage: "https://www.fox7austin.com/sports", topics: LOCAL_ALL, needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.7, terms: FOX }),
  rss({ id: "keye-sports", name: "CBS Austin", url: "https://cbsaustin.com/sports.rss", homepage: "https://cbsaustin.com/sports", topics: LOCAL_ALL, needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.7, terms: SINCLAIR }),
  rss({ id: "audacy-talk1370-sports", name: "Talk 1370", url: "https://www.audacy.com/feeds/talk1370/sports.rss", homepage: "https://www.audacy.com/talk1370/sports", topics: ["texas-football", "westlake"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.6, terms: AUDACY }),

  // National outlets.
  rss({ id: "espn-ncf", name: "ESPN", url: "https://www.espn.com/espn/rss/ncf/news", homepage: "https://www.espn.com/college-football/", topics: ["texas-football"], needsFilter: true, scope: "broad", kind: "article", hasImages: false, weight: 0.75, terms: ESPN }),
  rss({ id: "espn-ncb", name: "ESPN", url: "https://www.espn.com/espn/rss/ncb/news", homepage: "https://www.espn.com/mens-college-basketball/", topics: ["texas-athletics"], needsFilter: true, scope: "broad", kind: "article", hasImages: false, weight: 0.75, terms: ESPN }),
  rss({ id: "athletic-texas-mbb", name: "The Athletic", url: "https://www.nytimes.com/athletic/rss/college-basketball/texas-longhorns-college-basketball/", homepage: "https://www.nytimes.com/athletic/college-basketball/team/texas-longhorns-college-basketball/", topics: ["texas-athletics"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.75, terms: NYT }),
  rss({ id: "athletic-texas-wbb", name: "The Athletic", url: "https://www.nytimes.com/athletic/rss/womens-college-basketball/texas-longhorns/", homepage: "https://www.nytimes.com/athletic/womens-college-basketball/team/texas-longhorns/", topics: ["texas-athletics"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.75, terms: NYT }),
  rss({ id: "cbssports-cfb", name: "CBS Sports", url: "https://www.cbssports.com/rss/headlines/college-football/", homepage: "https://www.cbssports.com/college-football/", topics: ["texas-football"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.65, terms: CBS }),
  rss({ id: "cbssports-cbb", name: "CBS Sports", url: "https://www.cbssports.com/rss/headlines/college-basketball/", homepage: "https://www.cbssports.com/college-basketball/", topics: ["texas-athletics"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.65, terms: CBS }),
  rss({ id: "on3-national", name: "On3", url: "https://www.on3.com/feed/", homepage: "https://www.on3.com/", topics: UT_ALL, needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.6, terms: ON3 }),
  rss({ id: "bleacher-report", name: "Bleacher Report", url: "https://feeds.bleacherreport.com/articles", homepage: "https://bleacherreport.com/college-football", topics: UT_ALL, needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.55, terms: pagesAllowed("FLAG personal, non-commercial: Bleacher Report ToU: 'for your personal, noncommercial use only'. Footer links RSS. No automated-access clause found.") }),
  rss({ id: "saturday-down-south", name: "Saturday Down South", url: "https://www.saturdaydownsouth.com/feed/", homepage: "https://www.saturdaydownsouth.com/", topics: UT_ALL, needsFilter: true, scope: "broad", kind: "article", hasImages: false, weight: 0.55, terms: noPages("FLAG personal, non-commercial: Sportradar ToU: 'personal, non-commercial use only'; bars any robot or spider, so the news sitemap stays disabled and no pages are fetched.") }),
  rss({ id: "sporting-news", name: "Sporting News", url: "https://www.sportingnews.com/us/rss", homepage: "https://www.sportingnews.com/us/ncaa-football", topics: UT_ALL, needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.5, terms: noPages("FLAG: SN ToU bars bots and scrapers 'unless specifically and explicitly authorized'; the RSS feed is the channel SN publishes. Archive content personal, non-commercial.") }),
  rss({ id: "saturday-blitz", name: "Saturday Blitz", url: "https://saturdayblitz.com/feed", homepage: "https://saturdayblitz.com/", topics: ["texas-football"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.45, terms: MINUTE }),
  rss({ id: "college-football-news", name: "College Football News", url: "https://collegefootballnews.com/feed", homepage: "https://collegefootballnews.com/", topics: ["texas-football"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.45, terms: pagesBlocked("Not reviewed: the site, its terms page and article pages answer bots with a 403; only the RSS feed answers 200.") }),
  rss({ id: "yahoo-ncaaf", name: "Yahoo Sports", url: "https://sports.yahoo.com/ncaaf/rss/", homepage: "https://sports.yahoo.com/college-football/", topics: ["texas-football"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.55, terms: YAHOO, itemSource: true }),
  rss({ id: "yahoo-ncaab", name: "Yahoo Sports", url: "https://sports.yahoo.com/ncaab/rss/", homepage: "https://sports.yahoo.com/college-basketball/", topics: ["texas-athletics"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.55, terms: YAHOO, itemSource: true }),
  rss({ id: "yahoo-ncaaw", name: "Yahoo Sports", url: "https://sports.yahoo.com/ncaaw/rss/", homepage: "https://sports.yahoo.com/college-womens-basketball/", topics: ["texas-athletics"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.55, terms: YAHOO, itemSource: true }),
  rss({ id: "d1baseball", name: "D1Baseball", url: "https://d1baseball.com/feed/", homepage: "https://d1baseball.com/", topics: ["texas-athletics"], needsFilter: true, scope: "broad", kind: "article", hasImages: false, weight: 0.6, terms: noPages("FLAG: D1Baseball ToS bars any robot, spider or automated process to monitor, data mine or copy the site; the feed is its published RSS.") }),
  rss({ id: "swimswam", name: "SwimSwam", url: "https://swimswam.com/feed/", homepage: "https://swimswam.com/", topics: ["texas-athletics"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.5, terms: pagesAllowed("FLAG personal, non-commercial: SwimSwam terms: 'personal, non-commercial transitory viewing only'. Footer links RSS. No automated-access clause found.") }),
  rss({ id: "volleyball-mag", name: "Volleyball Magazine", url: "https://volleyballmag.com/feed/", homepage: "https://volleyballmag.com/", topics: ["texas-athletics"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.45, terms: pagesBlocked("Not reviewed: the site, its terms page and article pages answer bots with a 403; only the RSS feed answers 200.") }),
  rss({ id: "austin-chronicle-sports", name: "The Austin Chronicle", url: "https://www.austinchronicle.com/category/sports/feed/", homepage: "https://www.austinchronicle.com/sports/", topics: LOCAL_ALL, needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.55, terms: NO_TERMS("terms silent on feeds and automated access") }),

  // Westlake and Austin high schools.
  rss({ id: "featherduster-sports", name: "The Featherduster", url: "https://westlakefeatherduster.com/category/sports/feed/", homepage: "https://westlakefeatherduster.com/", topics: ["westlake"], needsFilter: true, scope: "team", kind: "article", hasImages: false, weight: 0.5, terms: NO_TERMS("SNO site; Policies page has no RSS/reuse terms") }),
  rss({ id: "audacy-westlake-football", name: "Talk 1370", url: "https://www.audacy.com/feeds/talk1370/sports/westlake-hs-football.rss", homepage: "https://www.audacy.com/talk1370/sports/westlake-hs-football", topics: ["westlake"], needsFilter: false, scope: "team", kind: "article", hasImages: true, weight: 0.8, terms: AUDACY }),
  rss({ id: "kxan-high-school", name: "KXAN", url: "https://www.kxan.com/sports-general/high-school-sports/feed/", homepage: "https://www.kxan.com/sports-general/high-school-sports/", topics: ["westlake"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.75, terms: NEXSTAR, imageDenyPatterns: KXAN_STOCK }),
  rss({ id: "kvue-high-school", name: "KVUE", url: "https://www.kvue.com/feeds/syndication/rss/sports/high-school", homepage: "https://www.kvue.com/sports", topics: ["westlake"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.75, terms: TEGNA }),
  rss({ id: "vype-austin", name: "VYPE Austin", url: "https://www.vype.com/feeds/texas/austin.rss", homepage: "https://www.vype.com/texas/austin", topics: ["westlake"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.6, terms: NO_TERMS("footer 'Terms of Use' link is empty") }),
  rss({ id: "community-impact-ltw", name: "Community Impact", url: "https://communityimpact.com/rss/lake-travis-westlake/", homepage: "https://communityimpact.com/lake-travis-westlake/", topics: ["westlake"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.6, terms: pagesAllowed("ToS: may share links and quote brief excerpts with attribution; no republishing substantial portions. No RSS clause."), imageDenyPatterns: ["/img/logo"] }),
  rss({ id: "si-high-school", name: "SI High School", url: "https://www.si.com/high-school/feed", homepage: "https://www.si.com/high-school", topics: ["westlake"], needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.5, terms: MINUTE }),
  rss({ id: "texashsfootball", name: "TexasHSFootball.com", url: "https://texashsfootball.com/feed/", homepage: "https://texashsfootball.com/", topics: ["westlake"], needsFilter: true, scope: "broad", kind: "article", hasImages: false, weight: 0.55, terms: NO_TERMS("no terms page") }),

  // Texas TV all-sports feeds, after each station's section feeds.
  rss({ id: "kxan-sports", name: "KXAN", url: "https://www.kxan.com/sports/feed/", homepage: "https://www.kxan.com/sports/", topics: LOCAL_ALL, needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.8, terms: NEXSTAR, imageDenyPatterns: KXAN_STOCK }),
  rss({ id: "kvue-sports", name: "KVUE", url: "https://www.kvue.com/feeds/syndication/rss/sports", homepage: "https://www.kvue.com/sports", topics: LOCAL_ALL, needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.75, terms: TEGNA }),
  rss({ id: "kcen-sports", name: "KCEN", url: "https://www.kcentv.com/feeds/syndication/rss/sports", homepage: "https://www.kcentv.com/sports", topics: UT_ALL, needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.6, terms: TEGNA }),
  rss({ id: "fox4-college-sports", name: "FOX 4 Dallas-Fort Worth", url: "https://www.fox4news.com/rss/tags/college-sports", homepage: "https://www.fox4news.com/tag/college-sports", topics: UT_ALL, needsFilter: true, scope: "broad", kind: "article", hasImages: true, weight: 0.6, terms: FOX }),

  // Podcasts.
  rss({ id: "pod-inside-texas-football", name: "Inside Texas Football", url: "https://feeds.simplecast.com/RDJ7SGEI", homepage: "https://www.on3.com/teams/texas-longhorns/", topics: ["texas-football"], needsFilter: false, scope: "team", kind: "podcast", hasImages: true, weight: 0.45, terms: ON3 }),
  rss({ id: "pod-on-texas-football", name: "On Texas Football", url: "https://feeds.simplecast.com/oflDcJp_", homepage: "https://www.on3.com/teams/texas-longhorns/", topics: ["texas-football"], needsFilter: false, scope: "team", kind: "podcast", hasImages: false, weight: 0.4, terms: ON3 }),
  rss({ id: "pod-horns247", name: "Horns247 Podcast", url: "https://rss.amperwave.net/v2/feed/audacynetwork/longhornblitz", homepage: "https://247sports.com/college/texas/", topics: UT_ALL, needsFilter: true, scope: "team", kind: "podcast", hasImages: true, weight: 0.45, terms: { ...AUDACY, note: `Distributed by Audacy. ${AUDACY.note}` } }),
  rss({ id: "pod-on-second-thought", name: "On Second Thought", url: "https://feeds.megaphone.fm/SFO7094900311", homepage: "https://www.statesman.com/sports/longhorns/", topics: UT_ALL, needsFilter: true, scope: "broad", kind: "podcast", hasImages: false, weight: 0.45, terms: pagesAllowed(`Austin American-Statesman podcast. ${MEGAPHONE} Statesman pages stay off limits (Hearst terms bar crawlers).`) }),
  rss({ id: "pod-longhorns-sports-zone", name: "Longhorns Sports Zone", url: "https://www.spreaker.com/show/5969771/episodes/feed", homepage: "https://www.iheart.com/podcast/124919598/", topics: UT_ALL, needsFilter: true, scope: "team", kind: "podcast", hasImages: true, weight: 0.4, terms: IHEART }),
  rss({ id: "pod-the-stampede", name: "The Stampede", url: "https://feeds.megaphone.fm/thestampede", homepage: "https://cbsaustin.com/sports", topics: ["texas-football"], needsFilter: false, scope: "team", kind: "podcast", hasImages: false, weight: 0.4, terms: SINCLAIR }),
  rss({ id: "pod-hear-me-out", name: "Hear Me Out", url: "https://feeds.megaphone.fm/SFO1550596012", homepage: "https://www.houstonchronicle.com/sports/", topics: ["texas-football"], needsFilter: true, scope: "broad", kind: "podcast", hasImages: false, weight: 0.4, terms: pagesAllowed(`Hearst Texas Newspapers podcast. ${MEGAPHONE} Hearst pages stay off limits (terms bar crawlers).`) }),
  rss({ id: "pod-locked-on-longhorns", name: "Locked On Longhorns", url: "https://feeds.simplecast.com/S6lYsUlD", homepage: "https://lockedonpodcasts.com/podcasts/locked-on-longhorns/", topics: UT_ALL, needsFilter: true, scope: "team", kind: "podcast", hasImages: true, weight: 0.35, terms: pagesAllowed("FLAG personal, non-commercial: Locked On ToS: 'solely for your personal, noncommercial use'.") }),
  rss({ id: "pod-3rd-and-longhorn", name: "3rd & Longhorn", url: "https://rss.buzzsprout.com/2270061.rss", homepage: "https://www.buzzsprout.com/2270061", topics: UT_ALL, needsFilter: true, scope: "team", kind: "podcast", hasImages: false, weight: 0.35, terms: NO_TERMS("Buzzsprout-hosted; show site has no terms") }),
  rss({ id: "pod-morning-kickoff", name: "The Morning Kick-Off", url: "https://www.spreaker.com/show/6009644/episodes/feed", homepage: "https://www.iheart.com/podcast/128170448/", topics: UT_ALL, needsFilter: true, scope: "broad", kind: "podcast", hasImages: true, weight: 0.35, terms: IHEART }),
  rss({ id: "pod-craig-way", name: "The Craig Way Show", url: "https://www.spreaker.com/show/5941719/episodes/feed", homepage: "https://www.iheart.com/podcast/121980059/", topics: UT_ALL, needsFilter: true, scope: "broad", kind: "podcast", hasImages: true, weight: 0.35, terms: IHEART }),
  rss({ id: "pod-dctf-college", name: "Dave Campbell's College Football Podcast", url: "https://feeds.megaphone.fm/TSITC5469506700", homepage: "https://www.davecampbells.com/", topics: ["texas-football"], needsFilter: true, scope: "broad", kind: "podcast", hasImages: true, weight: 0.35, terms: pagesAllowed(`${MEGAPHONE} The site's bots clause (see davecampbells-news) keeps its pages off limits.`) }),
  rss({ id: "pod-joel-klatt", name: "The Joel Klatt Show", url: "https://feeds.megaphone.fm/breaking-the-huddle", homepage: "https://www.foxsports.com/", topics: ["texas-football"], needsFilter: true, scope: "broad", kind: "podcast", hasImages: true, weight: 0.35, terms: pagesAllowed(`FOX Sports podcast. ${MEGAPHONE}`) }),
  rss({ id: "pod-longhorn-huddle", name: "The Longhorn Huddle", url: "https://anchor.fm/s/108cbec34/podcast/rss", homepage: "https://thelonghornhuddle.substack.com/", topics: UT_ALL, needsFilter: true, scope: "team", kind: "podcast", hasImages: true, weight: 0.3, terms: NO_TERMS("Spotify for Creators-hosted fan podcast") }),
  rss({ id: "pod-longhorn-republic", name: "The Longhorn Republic", url: "https://anchor.fm/s/dd950320/podcast/rss", homepage: "https://www.burntorangenation.com/", topics: UT_ALL, needsFilter: true, scope: "team", kind: "podcast", hasImages: true, weight: 0.3, terms: NO_TERMS("Spotify for Creators-hosted; also on the Dave Campbell's network") }),
  rss({ id: "pod-voice-of-cfb-texas", name: "Texas at The Voice of College Football", url: "https://feeds.simplecast.com/CTrDOdN1", homepage: "https://bleav.com/shows/texas-at-the-voice-of-college-football/", topics: ["texas-football"], needsFilter: true, scope: "team", kind: "podcast", hasImages: false, weight: 0.3, terms: NO_TERMS("Bleav terms have no clause on feeds or automated access") }),
  rss({ id: "pod-bucky-and-bk", name: "Bucky & BK", url: "https://feeds.simplecast.com/geZ_6X0f", homepage: "https://www.youtube.com/@TexasSportsUnfiltered", topics: ["texas-football"], needsFilter: true, scope: "broad", kind: "podcast", hasImages: false, weight: 0.3, terms: NO_TERMS("Simplecast-hosted; no show terms") }),
  rss({ id: "pod-locked-on-sec", name: "Locked On SEC", url: "https://rss.pdrl.fm/1d9767/feeds.simplecast.com/GHj4UQQY", homepage: "https://lockedonpodcasts.com/", topics: ["texas-football"], needsFilter: true, scope: "broad", kind: "podcast", hasImages: true, weight: 0.3, terms: pagesAllowed("FLAG personal, non-commercial: Locked On ToS: 'solely for your personal, noncommercial use'.") }),
  rss({ id: "pod-westlake-nation", name: "The Westlake Nation Podcast", url: "https://radio.securenetsystems.net/dx/get_podcasts_connect.cfm?stationCallSign=WLATX", homepage: "https://westlakechaps.com/", topics: ["westlake"], needsFilter: true, scope: "team", kind: "podcast", hasImages: true, weight: 0.4, terms: NO_TERMS("Westlake football program's podcast; SecureNet hosting terms silent on feeds") }),
  rss({ id: "pod-texas-hs-football", name: "Texas HS Football Podcast", url: "https://rss.buzzsprout.com/2022857.rss", homepage: "https://texashsfootball.com/", topics: ["westlake"], needsFilter: true, scope: "broad", kind: "podcast", hasImages: false, weight: 0.35, terms: NO_TERMS("Buzzsprout-hosted") }),
  rss({ id: "pod-4th-and-var", name: "4th and Var", url: "https://waterloo-rss.streamguys1.com/4th-and-var/4th-and-var-itunes.xml", homepage: "https://www.1027espnaustin.com/", topics: ["westlake"], needsFilter: true, scope: "broad", kind: "podcast", hasImages: true, weight: 0.4, terms: NO_TERMS("station terms page empty when fetched") }),
  // People-only pro feeds (2026-12-18). No topic: an item is kept only when it names a tracked
  // person (src/config/people.ts), such as a former Longhorn. Same publishers and terms as their
  // college feeds above. Listed last so a topical copy of the same URL always wins the merge.
  ...["nfl", "nba", "mlb", "golf"].map((sport) =>
    rss({
      id: `cbssports-${sport}`, name: "CBS Sports", url: `https://www.cbssports.com/rss/headlines/${sport}/`,
      homepage: `https://www.cbssports.com/${sport}/`, topics: [], peopleOnly: true, needsFilter: true,
      scope: "broad", kind: "article", hasImages: true, weight: 0.6, terms: CBS,
    }),
  ),
  ...["nfl", "nba", "wnba", "mlb", "golf", "tennis", "soccer"].map((sport) =>
    rss({
      id: `yahoo-${sport}`, name: "Yahoo Sports", url: `https://sports.yahoo.com/${sport}/rss/`,
      homepage: `https://sports.yahoo.com/${sport}/`, topics: [], peopleOnly: true, needsFilter: true,
      scope: "broad", kind: "article", hasImages: true, weight: 0.55, terms: YAHOO, itemSource: true,
    }),
  ),
];

/** Ranking weight for crawled sources, by id; others get the default. */
const DISCOVERY_WEIGHTS: Record<string, number> = { "ouraustin-news": 0.5, "ouraustin-stories": 0.5, "sportskeeda-news": 0.3 };

/** A crawled source as a feed. Disabled sources (terms forbid automated access) are refused. */
export function discoveryFeed(source: DiscoverySource): Feed {
  if (!source.enabled) throw new Error(`${source.id} is disabled: its terms require the publisher's permission`);
  return {
    id: source.id,
    name: source.name.replace(/\s*\(.*\)$/, ""),
    url: source.url,
    homepage: source.homepage,
    source: { kind: source.kind },
    kind: "article",
    topics: source.topics,
    needsFilter: true,
    scope: source.scope,
    hasImages: source.titleFrom === "news:title",
    weight: DISCOVERY_WEIGHTS[source.id] ?? 0.4,
    articleMeta: source.articleMeta,
    ...(source.headlineOnly ? { headlineOnly: true } : {}),
    ...(source.crawlDelaySec ? { crawlDelaySec: source.crawlDelaySec } : {}),
    termsNote: source.termsNote,
    termsCheckedAt: source.termsCheckedAt,
  };
}

/**
 * Every source ingest fetches, in priority order: when two feeds list the same URL, the earlier
 * feed's copy is kept, so the more specific feed comes first.
 */
export const FEEDS: Feed[] = [...RSS_FEEDS, ...DISCOVERY_SOURCES.filter((s) => s.enabled).map(discoveryFeed)];

/** Ranking weight by feed id. */
export const FEED_WEIGHTS: ReadonlyMap<string, number> = new Map(FEEDS.map((f) => [f.id, f.weight]));

/**
 * Minimum minutes between polls for low-frequency or backfill feeds:
 * - `texaslonghorns-all` polls every run and carries breaking stories across all sports, so the
 *   five non-football per-sport feeds (on a host with Crawl-delay: 30s) only need periodic backfill.
 * - `ouraustin-stories` is documented as a lastmod backfill sitemap (`ouraustin-news` polls every run).
 * - Podcast feeds publish daily/weekly rather than every 30 minutes.
 */
export const FEED_POLL_MINUTES: Readonly<Record<string, number>> = {
  "texaslonghorns-mbball": 360,
  "texaslonghorns-wbball": 360,
  "texaslonghorns-baseball": 360,
  "texaslonghorns-softball": 360,
  "texaslonghorns-wvball": 360,
  "ouraustin-stories": 240,
};

export const PODCAST_POLL_MINUTES = 120;

/** Minimum interval between polls for a feed, in milliseconds (0 means poll every run). */
export function pollIntervalMs(feed: Pick<Feed, "id" | "kind">): number {
  const minutes = FEED_POLL_MINUTES[feed.id] ?? (feed.kind === "podcast" ? PODCAST_POLL_MINUTES : 0);
  return minutes * 60 * 1000;
}
