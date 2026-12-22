import { FEED_WEIGHTS } from "../config/feeds";
import { TRACKED_PEOPLE } from "../config/people";
import { TOPICS } from "../config/topics";
import { WESTLAKE_COACHES, WESTLAKE_SCHEDULE, type WestlakeGame } from "../config/westlake-schedule";
import { buildClusters, type Cluster, topTrendingFromClusters, type TrendingItem } from "./cluster";
import { ALL_ARTICLES, ARTICLES } from "./data";
import type { ScheduleGame } from "./entities";
import { TEXAS_SCHEDULE, TEXAS_TEAM } from "./entity-data";
import { focusGame, seasonRecord } from "./gameday";
import { orderStream, paginate, type StreamItem, streamUrls } from "./feed";
import { nextGame, type RankContext, rankClusters, rankContext } from "./rank";
import { SIDEARM_BASE } from "./sources/sidearm";
import type { TopicId } from "./types";
import { TOPIC_IDS } from "./types";

/** Every page of one build ranks against the same clock. */
export const BUILD_TIME = new Date();

/** "all" is the home stream; the others are topic pages. */
export type StreamKey = TopicId | "all";

export const STREAM_KEYS: readonly StreamKey[] = ["all", ...TOPIC_IDS];

let cachedClusters: Cluster[] | undefined;
let cachedAllClusters: Cluster[] | undefined;
let cachedContext: RankContext | undefined;

function getClusters(): Cluster[] {
  cachedClusters ??= buildClusters(ARTICLES);
  return cachedClusters;
}

/** Clusters over every article, people-only stories included: the source for people decks. */
export function allClusters(): Cluster[] {
  cachedAllClusters ??= buildClusters(ALL_ARTICLES);
  return cachedAllClusters;
}

export function rankingContext(): RankContext {
  return getContext();
}

function getContext(): RankContext {
  if (!cachedContext) {
    cachedContext = rankContext({
      now: BUILD_TIME,
      articles: ARTICLES,
      team: TEXAS_TEAM,
      schedule: TEXAS_SCHEDULE,
      westlakeCoaches: WESTLAKE_COACHES,
      trackedPeople: TRACKED_PEOPLE,
      feedWeights: FEED_WEIGHTS,
    });
  }
  return cachedContext;
}

const streams = new Map<StreamKey, StreamItem[]>();
const pagesCache = new Map<StreamKey, StreamPageData[]>();
const trendingCache = new Map<string, TrendingItem[]>();
const upcomingGameCache = new Map<StreamKey, UpcomingGame | undefined>();

export function stream(key: StreamKey): StreamItem[] {
  let items = streams.get(key);
  if (!items) {
    const topic = key === "all" ? undefined : key;
    items = orderStream(rankClusters(getClusters(), getContext(), topic), { now: BUILD_TIME, ...(topic ? { topic } : {}) });
    streams.set(key, items);
  }
  return items;
}

export function slugFor(key: StreamKey): string | undefined {
  return key === "all" ? undefined : TOPICS[key].slug;
}

export interface StreamPageData {
  key: StreamKey;
  number: number;
  total: number;
  items: StreamItem[];
  /** Full-page URLs for rel=prev/next. */
  prev?: string;
  next?: string;
  /** Fragment holding the next page's <li> items, for the infinite-scroll script. */
  nextFragment?: string;
}

export function streamPages(key: StreamKey): StreamPageData[] {
  let cached = pagesCache.get(key);
  if (!cached) {
    const pages = paginate(stream(key));
    const slug = slugFor(key);
    cached = pages.map((page) => ({
      key,
      number: page.number,
      total: pages.length,
      items: page.items,
      ...(page.number > 1 ? { prev: streamUrls(slug, page.number - 1).page } : {}),
      ...(page.number < pages.length
        ? { next: streamUrls(slug, page.number + 1).page, nextFragment: streamUrls(slug, page.number + 1).fragment }
        : {}),
    }));
    pagesCache.set(key, cached);
  }
  return cached;
}

export function trending(key: StreamKey, limit = 5): TrendingItem[] {
  const cacheKey = `${key}:${limit}`;
  let cached = trendingCache.get(cacheKey);
  if (!cached) {
    cached = topTrendingFromClusters(getClusters(), { now: BUILD_TIME, limit, ...(key === "all" ? {} : { topic: key }) });
    trendingCache.set(cacheKey, cached);
  }
  return cached;
}

export interface UpcomingGame {
  team: string;
  game: ScheduleGame;
  href?: string;
}

/** The next game shown above a stream: Texas football on home and Longhorns, Westlake on its page. */
export function upcomingGame(key: StreamKey): UpcomingGame | undefined {
  if (upcomingGameCache.has(key)) return upcomingGameCache.get(key);
  let result: UpcomingGame | undefined;
  if (key === "westlake") {
    const game = nextGame(WESTLAKE_SCHEDULE, BUILD_TIME);
    result = game && { team: "Westlake", game };
  } else if (key !== "texas-athletics") {
    const game = nextGame(TEXAS_SCHEDULE, BUILD_TIME);
    // Just after a game the guide still covers that one, so the next game links to the schedule.
    const href = focusGame(TEXAS_SCHEDULE, BUILD_TIME) === game ? "/gameday/" : `${SIDEARM_BASE}/sports/football/schedule`;
    result = game && { team: "Texas", game, href };
  }
  upcomingGameCache.set(key, result);
  return result;
}

export interface FinishedSeason {
  team: string;
  year: string;
  /** "13-2" */
  record: string;
  last: WestlakeGame;
  /** "Lost to C.E. King 30-27 in the state semifinal" */
  lastLine: string;
  games: readonly WestlakeGame[];
}

/** Westlake's season once every game on the schedule has a result, until the next schedule is entered. */
export function finishedSeason(games: readonly WestlakeGame[] = WESTLAKE_SCHEDULE): FinishedSeason | undefined {
  if (games.length === 0 || games.some((g) => !g.result)) return undefined;
  const last = [...games].sort((a, b) => b.date.localeCompare(a.date))[0]!;
  const [, outcome, ours, theirs] = /^([WLT]) (\d+)-(\d+)/.exec(last.result!) ?? [];
  // Results are typed by hand: show one in another form ("W (forfeit)") as entered.
  const score = !outcome
    ? `${last.opponent}, ${last.result}${last.event ? "," : ""}`
    : outcome === "L" ? `Lost to ${last.opponent} ${theirs}-${ours}` : `${outcome === "W" ? "Beat" : "Tied"} ${last.opponent} ${ours}-${theirs}`;
  return {
    team: "Westlake",
    year: last.date.slice(0, 4),
    record: seasonRecord(games),
    last,
    lastLine: last.event ? `${score} in the ${last.event.charAt(0).toLowerCase()}${last.event.slice(1)}` : score,
    games,
  };
}
