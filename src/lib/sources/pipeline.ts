import { createHash } from "node:crypto";
import { pollIntervalMs } from "../../config/feeds";
import { buildTopics } from "../../config/topics";
import { athleteMatcher, type CalendarData } from "../calendar";
import { refreshCalendar, type CalendarCache } from "./calendar";
import { mergeArticles, toArticle } from "../articles";
import { buildEntityIndex, type ScheduleGame, type TeamEntities, type WestlakeEntities } from "../entities";
import { deniedImage } from "../images";
import type { MaterialStore, SourceMaterial } from "../summarize/types";
import { htmlToText, truncateWords } from "../text";
import { matchTopics } from "../topic-match";
import type { Article, Feed, RawItem, Topic, TopicId } from "../types";
import { articleId, canonicalizeUrl } from "../url";
import { type ArticleMeta, fetchArticleMeta } from "./article-meta";
import type { FetchState, SourceResult } from "./http";
import { fetchSource } from "./index";
import { PoliteClient, type RobotsCacheEntry, RobotsDisallowedError } from "./polite";
import { fetchTeam, type SidearmCache } from "./sidearm";

const MATERIAL_MAX_CHARS = 4000;
/** Article pages fetched for <head> metadata per run, newest first. */
export const META_LIMIT = 60;
/**
 * Wall-clock budget per host (including time already spent crawling its feeds) so no single host
 * stalls a 30-min run; with a 10 s crawl gap a fast host fetches up to 6 pages per run, while up
 * to META_LIMIT=60 pages still run concurrently across hosts.
 */
export const META_HOST_BUDGET_MS = 60_000;
/** Hard cap on article-meta pages fetched from a single host in one run so one host never monopolizes META_LIMIT. */
export const MAX_META_PER_HOST = 6;
/** Max early-pipelined article-meta fetches per host while slower hosts are still finishing feeds. */
const EARLY_META_HOST_CAP = 4;
/**
 * Wall-clock limit for the calendar refresh, measured from the start of the run. The refresh job
 * has 15 minutes for install, ingest, summaries, build, tests and deploy.
 */
export const CALENDAR_BUDGET_MS = 6 * 60_000;
/** Failed/unusable article-meta URLs are not retried for this long. */
export const FAILED_META_TTL_MS = 6 * 60 * 60 * 1000;
/** Matches mergeArticles default 60-day retention: never fetch article-meta for items guaranteed to be dropped. */
const MAX_ARTICLE_AGE_MS = 60 * 24 * 60 * 60 * 1000;
/** Default global request concurrency across distinct hosts (each host stays strictly 1 at a time). */
export const INGEST_CONCURRENCY = 16;

export interface IngestState {
  feeds: Record<string, FetchState>;
  robots: Record<string, RobotsCacheEntry>;
  robotsAgent?: string;
  sidearm?: SidearmCache;
  calendar?: CalendarCache;
  /** Canonical article URL -> ISO expiry timestamp for URLs whose article-meta recently failed. */
  failedMeta: Record<string, string>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isFetchState(value: unknown): value is FetchState {
  return isObject(value) && typeof value.url === "string";
}

/**
 * Parses data/feed-state.json, seamlessly handling both the legacy flat Record<feedId, FetchState>
 * layout and the extended layout with `_robots`, `_sidearm` and `_failedMeta` caches.
 */
export function parseIngestState(raw: unknown, currentAgentToken?: string): IngestState {
  const empty: IngestState = { feeds: {}, robots: {}, failedMeta: {} };
  if (!isObject(raw)) return empty;

  const feeds: Record<string, FetchState> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key.startsWith("_")) continue;
    if (isFetchState(value)) feeds[key] = value;
  }

  const robotsAgent = typeof raw._robotsAgent === "string" ? raw._robotsAgent : undefined;
  const robots: Record<string, RobotsCacheEntry> = {};
  if (isObject(raw._robots) && (!currentAgentToken || !robotsAgent || robotsAgent === currentAgentToken)) {
    for (const [origin, entry] of Object.entries(raw._robots)) {
      if (isObject(entry) && (entry.status === "ok" || entry.status === "allow-all")) {
        robots[origin] = entry as unknown as RobotsCacheEntry;
      }
    }
  }

  const sidearm = isObject(raw._sidearm) ? (raw._sidearm as SidearmCache) : undefined;

  const failedMeta: Record<string, string> = {};
  if (isObject(raw._failedMeta)) {
    for (const [url, expires] of Object.entries(raw._failedMeta)) {
      if (typeof expires === "string") failedMeta[url] = expires;
    }
  }

  return {
    feeds,
    robots,
    ...(robotsAgent ? { robotsAgent } : {}),
    ...(isObject(raw._calendar) ? { calendar: raw._calendar as CalendarCache } : {}),
    ...(sidearm ? { sidearm } : {}),
    failedMeta,
  };
}

/** Deterministic JSON serialization preserving feed priority order and sorted metadata keys. */
export function serializeIngestState(state: IngestState, feedOrder: readonly string[]): string {
  const out: Record<string, unknown> = {};
  const seen = new Set<string>();
  for (const id of feedOrder) {
    if (state.feeds[id]) {
      out[id] = state.feeds[id];
      seen.add(id);
    }
  }
  for (const id of Object.keys(state.feeds).sort()) {
    if (!seen.has(id)) out[id] = state.feeds[id];
  }
  if (Object.keys(state.robots).length > 0) {
    if (state.robotsAgent) out._robotsAgent = state.robotsAgent;
    out._robots = Object.fromEntries(Object.keys(state.robots).sort().map((k) => [k, state.robots[k]]));
  }
  if (state.sidearm && (state.sidearm.sports || state.sidearm.schedule || state.sidearm.roster)) {
    out._sidearm = state.sidearm;
  }
  if (state.calendar) out._calendar = state.calendar;
  if (Object.keys(state.failedMeta).length > 0) {
    out._failedMeta = Object.fromEntries(Object.keys(state.failedMeta).sort().map((k) => [k, state.failedMeta[k]]));
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** Short signature of a feed's topic/filtering config so config changes invalidate cached skips/304s. */
export function filterSignature(feed: Pick<Feed, "topics" | "needsFilter" | "scope" | "headlineOnly" | "imageDenyPatterns">): string {
  return createHash("sha256")
    .update(JSON.stringify([feed.topics, feed.needsFilter, feed.scope, Boolean(feed.headlineOnly), feed.imageDenyPatterns ?? []]))
    .digest("hex")
    .slice(0, 8);
}

/** Whether a previous FetchState entry can safely be used for conditional GETs / poll skipping. */
export function canUseFeedState(
  feed: Feed,
  prev: FetchState | undefined,
  sig: string,
  hasExistingArticles: boolean,
  force: boolean,
): prev is FetchState {
  if (force || !hasExistingArticles || !prev || prev.url !== feed.url) return false;
  if (prev.filterSig && prev.filterSig !== sig) return false;
  return true;
}

/** True when a low-frequency or backfill feed was checked recently enough to skip this run. */
export function shouldSkipPoll(
  feed: Feed,
  prev: FetchState | undefined,
  sig: string,
  nowMs: number,
  hasExistingArticles: boolean,
  force: boolean,
  getIntervalMs: (feed: Feed) => number = pollIntervalMs,
): boolean {
  if (!canUseFeedState(feed, prev, sig, hasExistingArticles, force)) return false;
  const interval = getIntervalMs(feed);
  if (interval <= 0 || !prev.checkedAt) return false;
  const checkedMs = Date.parse(prev.checkedAt);
  return !Number.isNaN(checkedMs) && nowMs - checkedMs < interval;
}

function cachedCrawlDelayMs(origin: string, robots: Record<string, RobotsCacheEntry>): number {
  const rules = robots[origin]?.rules;
  if (!rules) return 0;
  let delay = 0;
  for (const line of rules.split("\n")) {
    const match = /^crawl-delay\s*:\s*([0-9.]+)/i.exec(line.trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > 0) delay = n * 1000;
    }
  }
  return delay;
}

/**
 * Orders due feeds longest-processing-time-first (LPT) by host so multi-feed and long-crawl-delay
 * hosts begin at t=0 rather than tail-stalling at the end. Preserves feed priority order within each host.
 */
export function orderFeedsForLaunch(feeds: readonly Feed[], robots: Record<string, RobotsCacheEntry>): Feed[] {
  const hostCost = new Map<string, number>();
  for (const feed of feeds) {
    const parsed = new URL(feed.url);
    const delayMs = cachedCrawlDelayMs(parsed.origin, robots);
    const feedMin = (feed.crawlDelaySec ?? 0) * 1000;
    const baseGap = feed.source.kind === "rss" ? 1_000 : 10_000;
    const stepCost = Math.max(baseGap, delayMs, feedMin);
    hostCost.set(parsed.host, (hostCost.get(parsed.host) ?? 0) + stepCost);
  }
  return feeds
    .map((feed, index) => ({ feed, index, cost: hostCost.get(new URL(feed.url).host) ?? 0 }))
    .sort((a, b) => b.cost - a.cost || a.index - b.index)
    .map((entry) => entry.feed);
}

interface MetaCandidate {
  feed: Feed;
  item: RawItem;
  url: string;
  host: string;
  time: number;
}

function needsMeta(feed: Feed, item: RawItem): boolean {
  const imageMissing = !item.image || deniedImage(item.image.url, feed.imageDenyPatterns);
  return !item.title || !item.publishedAt || !item.snippet || imageMissing;
}

function fillFromMeta(feed: Feed, item: RawItem, meta: ArticleMeta): RawItem {
  const image = item.image && !deniedImage(item.image.url, feed.imageDenyPatterns) ? item.image : meta.image;
  const snippet = item.snippet ?? meta.description;
  const publishedAt = item.publishedAt ?? meta.publishedAt;
  return {
    ...item,
    title: item.title || meta.title || "",
    ...(publishedAt ? { publishedAt } : {}),
    ...(snippet ? { snippet } : {}),
    ...(image ? { image } : {}),
  };
}

function plain(text: string | undefined): string | undefined {
  const out = text ? truncateWords(htmlToText(text), MATERIAL_MAX_CHARS) : "";
  return out || undefined;
}

function materialFor(feed: Feed, item: RawItem): SourceMaterial | undefined {
  if (feed.headlineOnly) return undefined;
  const description = plain(item.material?.description ?? item.snippet);
  const feedContent = plain(item.material?.feedContent);
  if (!description && !feedContent) return undefined;
  return { ...(description ? { description } : {}), ...(feedContent ? { feedContent } : {}) };
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface RunIngestOptions {
  feeds: readonly Feed[];
  existing: Article[];
  previousState: IngestState;
  previousMaterial: MaterialStore;
  existingTeam: TeamEntities;
  existingCalendar?: CalendarData;
  existingSchedule: ScheduleGame[];
  westlake: WestlakeEntities;
  removedUrls: string[];
  client: PoliteClient;
  now?: Date;
  force?: boolean;
  /** Override SIDEARM base URL (useful for deterministic tests). */
  sidearmBaseUrl?: string;
  /** Override poll interval lookup (defaults to pollIntervalMs). */
  getPollIntervalMs?: (feed: Feed) => number;
  /** Override per-host article-meta wall-clock budget (defaults to META_HOST_BUDGET_MS). */
  metaHostBudgetMs?: number;
  /** Override the calendar refresh's wall-clock budget (defaults to CALENDAR_BUDGET_MS). */
  calendarBudgetMs?: number;
  warn?: (message: string) => void;
}

export interface RunIngestResult {
  calendar?: CalendarData;
  team: TeamEntities;
  schedule: ScheduleGame[];
  teamChanged: boolean;
  teamSkipped: boolean;
  merged: Article[];
  nextState: IngestState;
  material: MaterialStore;
  status: Map<string, string>;
  stats: {
    feedsTotal: number;
    feedsSkippedPoll: number;
    feedsNotModified: number;
    feedsFetched: number;
    feedsFailed: number;
    metaCandidates: number;
    metaChosen: number;
    metaOk: number;
    metaFailed: number;
    metaDisallowed: number;
    metaSkippedRecentFail: number;
  };
}

/**
 * Full ingest pipeline: non-blocking SIDEARM team refresh, LPT-scheduled feed fetches with
 * persisted robots/conditional/content-hash/poll-interval caching, pipelined article-meta
 * fetching with parallel robots pre-warming and negative caching, and deterministic merge.
 */
export async function runIngest(options: RunIngestOptions): Promise<RunIngestResult> {
  const {
    feeds,
    existing,
    previousState,
    previousMaterial,
    existingTeam,
    existingSchedule,
    westlake,
    removedUrls,
    client,
    now = new Date(),
    force = false,
    sidearmBaseUrl,
    getPollIntervalMs = pollIntervalMs,
    metaHostBudgetMs = META_HOST_BUDGET_MS,
    calendarBudgetMs = CALENDAR_BUDGET_MS,
    warn = () => undefined,
  } = options;

  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const hasExistingArticles = existing.length > 0;
  const knownIds = new Set(existing.map((a) => a.id));
  const hasStoredTeam = existingTeam.players.length > 0 || existingTeam.coaches.length > 0;

  // Prune expired failedMeta entries; honor active ones unless force=true.
  const activeFailedMeta = new Map<string, string>();
  if (!force) {
    for (const [url, expires] of Object.entries(previousState.failedMeta)) {
      if (Date.parse(expires) > nowMs) activeFailedMeta.set(url, expires);
    }
  }

  // 1. Start SIDEARM team/schedule refresh concurrently so it never blocks other hosts.
  let team: TeamEntities = existingTeam;
  let schedule: ScheduleGame[] = existingSchedule;
  let teamChanged = false;
  let teamSkipped = false;
  let nextSidearm: SidearmCache | undefined = previousState.sidearm;
  const teamPromise = fetchTeam(client, "football", {
    previous: previousState.sidearm,
    existingTeam,
    existingSchedule,
    now,
    force,
    ...(sidearmBaseUrl ? { baseUrl: sidearmBaseUrl } : {}),
  }).then(
    (res) => {
      team = res.entities;
      schedule = res.schedule;
      teamChanged = res.changed;
      teamSkipped = res.skipped;
      nextSidearm = res.state;
    },
    (error) => {
      warn(`entities: ${reason(error)} (keeping data/entities.json)`);
    },
  );

  const calendarCache = force ? {} : { ...previousState.calendar };
  // The refresh updates this copy source by source, so step 4 never has to wait for slow hosts.
  const calendarData = options.existingCalendar && structuredClone(options.existingCalendar);
  const calendarPromise = calendarData &&
    refreshCalendar(client, calendarData, calendarCache, now, warn, AbortSignal.timeout(calendarBudgetMs));

  // Build speculative topics immediately from stored roster/schedule so fast hosts can pipeline article-meta.
  const speculativeTopics: Record<TopicId, Topic> | undefined = hasStoredTeam
    ? buildTopics(existingTeam, westlake.opponents)
    : undefined;

  // 2. Partition feeds into fresh-cached skips vs due fetches, then launch due feeds in LPT order.
  const feedSigs = new Map<string, string>();
  const dueFeeds: Feed[] = [];
  const skippedFeeds = new Set<string>();
  const status = new Map<string, string>();
  const nextFeedsState: Record<string, FetchState> = {};

  for (const feed of feeds) {
    const sig = filterSignature(feed);
    feedSigs.set(feed.id, sig);
    const prev = previousState.feeds[feed.id];
    if (shouldSkipPoll(feed, prev, sig, nowMs, hasExistingArticles, force, getPollIntervalMs)) {
      skippedFeeds.add(feed.id);
      status.set(feed.id, "OK cached");
      if (prev) nextFeedsState[feed.id] = prev;
    } else {
      dueFeeds.push(feed);
    }
  }

  const pendingFeedsByHost = new Map<string, number>();
  const hostFeedSpentMs = new Map<string, number>();
  for (const feed of dueFeeds) {
    const host = new URL(feed.url).host;
    pendingFeedsByHost.set(host, (pendingFeedsByHost.get(host) ?? 0) + 1);
  }

  // Pipelined article-meta state shared between early per-host triggers and final global sweep.
  const seenCandidateUrls = new Set<string>();
  const chosenMetaUrls = new Set<string>();
  const perHostMeta = new Map<string, number>();
  const metaByUrl = new Map<string, ArticleMeta>();
  const metaFailedUrls = new Set<string>();
  const metaPromises: Promise<void>[] = [];
  const deferredCandidates: MetaCandidate[] = [];
  let metaCandidateCount = 0;
  let metaChosen = 0;
  let metaFailed = 0;
  let metaDisallowed = 0;
  let metaSkippedRecentFail = 0;
  let metaSelectTail: Promise<void> = Promise.resolve();

  const ageCutoffMs = nowMs - MAX_ARTICLE_AGE_MS;

  const collectCandidates = (feed: Feed, items: RawItem[], topics: Record<TopicId, Topic>): MetaCandidate[] => {
    if (feed.kind !== "article" || feed.headlineOnly || (feed.articleMeta ?? "allowed") !== "allowed") return [];
    const found: MetaCandidate[] = [];
    for (const item of items) {
      const itemTime = (item.publishedAt ?? item.updatedAt)?.getTime();
      if (itemTime !== undefined && itemTime < ageCutoffMs) continue;
      const url = canonicalizeUrl(item.url, feed.homepage);
      if (!url || knownIds.has(articleId(url)) || !needsMeta(feed, item)) continue;
      const probeTitle = item.title || item.slugText || "";
      if (!probeTitle || matchTopics(feed, probeTitle, item.snippet, topics, url).length === 0) continue;
      found.push({
        feed,
        item,
        url,
        host: new URL(url).host,
        time: itemTime ?? 0,
      });
    }
    return found;
  };

  const scheduleMetaBatch = (batch: MetaCandidate[], isFinalSweep: boolean): Promise<void> => {
    if (batch.length === 0) return Promise.resolve();
    const sorted = [...batch].sort((a, b) => b.time - a.time || a.url.localeCompare(b.url));
    const ready: MetaCandidate[] = [];
    for (const c of sorted) {
      if (activeFailedMeta.has(c.url)) {
        if (!seenCandidateUrls.has(c.url)) {
          seenCandidateUrls.add(c.url);
          metaSkippedRecentFail++;
        }
        continue;
      }
      if (!isFinalSweep && (pendingFeedsByHost.get(c.host) ?? 0) > 0) {
        deferredCandidates.push(c);
        continue;
      }
      ready.push(c);
    }
    if (ready.length === 0) return Promise.resolve();

    // Pre-warm robots.txt for all unique candidate origins in parallel BEFORE selection.
    const preload = client.preloadRobots(ready.map((c) => c.url));
    const select = (metaSelectTail = metaSelectTail.then(async () => {
      await preload;
      for (const candidate of ready) {
        if (seenCandidateUrls.has(candidate.url)) continue;
        if (metaChosen >= META_LIMIT) {
          if (!isFinalSweep) deferredCandidates.push(candidate);
          continue;
        }
        const allowed = await client.allowed(candidate.url);
        if (!allowed) {
          seenCandidateUrls.add(candidate.url);
          metaDisallowed++;
          continue;
        }
        const gap = await client
          .gapMs(candidate.url, "crawl", (candidate.feed.crawlDelaySec ?? 0) * 1000)
          .catch(() => Infinity);
        const hostSpentMs = hostFeedSpentMs.get(candidate.host) ?? 0;
        const remainingBudgetMs = Math.max(gap, metaHostBudgetMs - hostSpentMs);
        const fullCap = Math.min(MAX_META_PER_HOST, Math.max(1, Math.floor(remainingBudgetMs / gap)));
        const cap = isFinalSweep ? fullCap : Math.min(fullCap, EARLY_META_HOST_CAP);
        if ((perHostMeta.get(candidate.host) ?? 0) >= cap) {
          if (!isFinalSweep && (perHostMeta.get(candidate.host) ?? 0) < fullCap) {
            deferredCandidates.push(candidate);
          }
          continue;
        }
        seenCandidateUrls.add(candidate.url);
        chosenMetaUrls.add(candidate.url);
        perHostMeta.set(candidate.host, (perHostMeta.get(candidate.host) ?? 0) + 1);
        metaChosen++;
        metaPromises.push(
          fetchArticleMeta(candidate.url, client, (candidate.feed.crawlDelaySec ?? 0) * 1000).then(
            (meta) => {
              metaByUrl.set(candidate.url, meta);
            },
            (err) => {
              if (err instanceof RobotsDisallowedError) metaDisallowed++;
              else {
                metaFailed++;
                metaFailedUrls.add(candidate.url);
              }
            },
          ),
        );
      }
    }));
    return select;
  };

  const launchOrder = orderFeedsForLaunch(dueFeeds, previousState.robots);
  const outcomes = new Map<string, PromiseSettledResult<SourceResult>>();
  const hostCollected = new Map<string, MetaCandidate[]>();
  const earlyTriggers: Promise<void>[] = [];

  await Promise.all(
    launchOrder.map(async (feed) => {
      const sig = feedSigs.get(feed.id)!;
      const prev = previousState.feeds[feed.id];
      const usablePrev = canUseFeedState(feed, prev, sig, hasExistingArticles, force) ? prev : undefined;
      const host = new URL(feed.url).host;
      try {
        const value = await fetchSource(feed, {
          client,
          previous: usablePrev,
          trackContentHash: true,
        });
        outcomes.set(feed.id, { status: "fulfilled", value });
        if (value.status === "ok" && speculativeTopics) {
          const batch = collectCandidates(feed, value.items, speculativeTopics);
          if (batch.length > 0) {
            metaCandidateCount += batch.length;
            const list = hostCollected.get(host) ?? [];
            list.push(...batch);
            hostCollected.set(host, list);
          }
        }
      } catch (reasonErr) {
        outcomes.set(feed.id, { status: "rejected", reason: reasonErr });
      } finally {
        const remaining = (pendingFeedsByHost.get(host) ?? 1) - 1;
        pendingFeedsByHost.set(host, remaining);
        if (remaining === 0) {
          hostFeedSpentMs.set(host, client.hostActiveMs(host));
          if (speculativeTopics) {
            const batch = hostCollected.get(host);
            if (batch && batch.length > 0) {
              hostCollected.delete(host);
              earlyTriggers.push(scheduleMetaBatch(batch, false));
            }
          }
        }
      }
    }),
  );

  await teamPromise;
  const topics = buildTopics(team, westlake.opponents);
  const entityIndex = buildEntityIndex(team, westlake);

  // Collect results in exact FEEDS priority order so downstream merge tie-breaking is invariant.
  const fetched: { feed: Feed; items: RawItem[] }[] = [];
  let feedsNotModified = 0;
  let feedsFailed = 0;

  for (const feed of feeds) {
    if (skippedFeeds.has(feed.id)) continue;
    const result = outcomes.get(feed.id)!;
    const sig = feedSigs.get(feed.id)!;
    const prev = previousState.feeds[feed.id];
    if (result.status === "rejected") {
      feedsFailed++;
      status.set(feed.id, `FAIL ${reason(result.reason)}`);
      warn(`${feed.id}: ${reason(result.reason)}`);
      if (prev) nextFeedsState[feed.id] = prev;
      continue;
    }
    if (result.value.status === "not-modified") {
      feedsNotModified++;
      status.set(feed.id, "OK not modified");
      if (prev) nextFeedsState[feed.id] = { ...prev, checkedAt: nowIso, filterSig: sig };
      continue;
    }
    fetched.push({ feed, items: result.value.items });
    nextFeedsState[feed.id] = { ...result.value.state, checkedAt: nowIso, filterSig: sig };
  }

  // Final article-meta sweep: pick up deferred candidates and any newly-matching items if team changed.
  await Promise.all(earlyTriggers);
  if (!speculativeTopics || teamChanged) {
    for (const { feed, items } of fetched) {
      const batch = collectCandidates(feed, items, topics);
      for (const c of batch) {
        if (!seenCandidateUrls.has(c.url)) {
          if (!speculativeTopics) metaCandidateCount++;
          deferredCandidates.push(c);
        }
      }
    }
  }
  await scheduleMetaBatch(deferredCandidates, true);
  await Promise.all(metaPromises);

  // 4. Normalize, filter and merge. Athlete names come from the calendar as refreshed so far:
  // the pro directories are quick, and a roster still queued behind Texas Athletics' crawl delay
  // uses its stored names until the next run.
  const athletes = calendarData && athleteMatcher(calendarData);
  const incoming: Article[] = [];
  const freshMaterial: MaterialStore = {};
  for (const { feed, items } of fetched) {
    const articles = items
      .map((item) => {
        const url = canonicalizeUrl(item.url, feed.homepage);
        const meta = url ? metaByUrl.get(url) : undefined;
        const filled = meta ? fillFromMeta(feed, item, meta) : item;
        const article = toArticle(feed, filled, now, topics, athletes);
        if (article) {
          const material = materialFor(feed, filled);
          if (material) freshMaterial[article.id] = material;
        }
        return article;
      })
      .filter((a) => a !== null);
    status.set(feed.id, `OK ${items.length} items, ${articles.length} on topic`);
    incoming.push(...articles);
  }

  const merged = mergeArticles(existing, incoming, { now, feeds: [...feeds], removedUrls, topics, entityIndex, athletes });
  const mergedIds = new Set(merged.map((a) => a.id));

  // Negative-cache article-meta URLs that failed OR were dropped by filtering/age retention
  // so they aren't re-fetched on every 30-min run.
  const nextFailedMeta: Record<string, string> = Object.fromEntries(activeFailedMeta);
  const failExpiry = new Date(nowMs + FAILED_META_TTL_MS).toISOString();
  for (const url of metaFailedUrls) nextFailedMeta[url] = failExpiry;
  for (const url of metaByUrl.keys()) {
    if (!mergedIds.has(articleId(url))) nextFailedMeta[url] = failExpiry;
  }

  // Carry over source material for feeds that were cached/304.
  const material: MaterialStore = {};
  for (const id of merged.map((a) => a.id).sort()) {
    const entry = freshMaterial[id] ?? previousMaterial[id];
    if (entry) material[id] = entry;
  }

  // The calendar may still be working through slow hosts. Its budget bounds this wait.
  const calendar = await calendarPromise;

  const nextState: IngestState = {
    feeds: nextFeedsState,
    ...(calendar ? { calendar: calendarCache } : {}),
    robots: client.exportRobotsCache(),
    robotsAgent: client.userAgent.split("/")[0]!,
    ...(nextSidearm ? { sidearm: nextSidearm } : {}),
    failedMeta: nextFailedMeta,
  };

  return {
    ...(calendar ? { calendar } : {}),
    team,
    schedule,
    teamChanged,
    teamSkipped,
    merged,
    nextState,
    material,
    status,
    stats: {
      feedsTotal: feeds.length,
      feedsSkippedPoll: skippedFeeds.size,
      feedsNotModified,
      feedsFetched: fetched.length,
      feedsFailed,
      metaCandidates: metaCandidateCount,
      metaChosen,
      metaOk: metaByUrl.size,
      metaFailed,
      metaDisallowed,
      metaSkippedRecentFail,
    },
  };
}
