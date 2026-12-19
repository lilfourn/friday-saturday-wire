import { readFile, writeFile } from "node:fs/promises";
import { FEEDS } from "../src/config/feeds";
import { REMOVED_URLS } from "../src/config/removals";
import { DEFAULT_SITE_URL } from "../src/config/site";
import type { CalendarData } from "../src/lib/calendar";
import { serializeArticles } from "../src/lib/articles";
import { TEXAS_SCHEDULE, TEXAS_TEAM, westlakeEntities } from "../src/lib/entity-data";
import { PoliteClient } from "../src/lib/sources";
import { userAgentFor } from "../src/lib/sources/http";
import {
  INGEST_CONCURRENCY,
  parseIngestState,
  runIngest,
  serializeIngestState,
} from "../src/lib/sources/pipeline";
import type { MaterialStore } from "../src/lib/summarize/types";
import type { Article, TopicId } from "../src/lib/types";
import { TOPIC_IDS } from "../src/lib/types";

const ARTICLES_PATH = new URL("../data/articles.json", import.meta.url);
const STATE_PATH = new URL("../data/feed-state.json", import.meta.url);
const ENTITIES_PATH = new URL("../data/entities.json", import.meta.url);
const CALENDAR_PATH = new URL("../data/calendar.json", import.meta.url);
const SCHEDULE_PATH = new URL("../data/schedule.json", import.meta.url);
/** Gitignored model input for scripts/summarize.ts: the publisher's own feed text, never page bodies. */
const MATERIAL_PATH = new URL("../data/source-material.json", import.meta.url);
const SITE_URL = process.env.SITE_URL || DEFAULT_SITE_URL;
const FORCE = process.env.INGEST_FORCE === "1" || process.env.INGEST_FORCE === "true";

async function readJson<T>(path: URL, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}

async function writeIfChanged(path: URL, content: string): Promise<boolean> {
  const current = await readFile(path, "utf8").catch(() => null);
  if (current === content) return false;
  await writeFile(path, content);
  return true;
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function warn(message: string): void {
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : `warning: ${message}`);
}

async function main(): Promise<void> {
  const started = performance.now();
  const now = new Date();
  const userAgent = userAgentFor(SITE_URL);
  const agentToken = userAgent.split("/")[0]!;

  const [existing, rawState, previousMaterial] = await Promise.all([
    readJson<Article[]>(ARTICLES_PATH, []),
    readJson<unknown>(STATE_PATH, {}),
    readJson<MaterialStore>(MATERIAL_PATH, {}),
  ]);
  const previousState = parseIngestState(rawState, agentToken);

  const client = new PoliteClient({
    userAgent,
    concurrency: INGEST_CONCURRENCY,
    robotsCache: previousState.robots,
    now: () => Date.now(),
  });

  const calendar = await readJson<CalendarData>(CALENDAR_PATH, { events: [], rosters: {}, pros: {} });
  const result = await runIngest({
    existingCalendar: calendar,
    feeds: FEEDS,
    existing,
    previousState,
    previousMaterial,
    existingTeam: TEXAS_TEAM,
    existingSchedule: TEXAS_SCHEDULE,
    westlake: westlakeEntities(),
    removedUrls: REMOVED_URLS,
    client,
    now,
    force: FORCE,
    warn,
  });

  if (result.calendar) {
    const { events, rosters, pros } = result.calendar;
    const games = Object.values(pros).reduce((total, league) => total + league.events.length, 0);
    console.log(`calendar: ${Object.keys(rosters).length} additional Texas rosters, ${events.length} Texas events, ${games} pro events`);
  }
  if (result.teamChanged) {
    await Promise.all([
      writeIfChanged(ENTITIES_PATH, json(result.team)),
      writeIfChanged(SCHEDULE_PATH, json(result.schedule)),
    ]);
  }
  console.log(
    `entities: ${result.team.players.length} players, ${result.team.coaches.length} coaches, ${result.team.opponents.length} opponents` +
      (result.teamSkipped ? " (cached)" : result.teamChanged ? " (updated)" : " (unchanged)"),
  );
  console.log(
    `article-meta: ${result.stats.metaCandidates} candidates, ${result.stats.metaChosen} fetched, ${result.stats.metaOk} ok, ` +
      `${result.stats.metaFailed} failed, ${result.stats.metaDisallowed} disallowed by robots.txt` +
      (result.stats.metaSkippedRecentFail ? `, ${result.stats.metaSkippedRecentFail} skipped (recent fail)` : ""),
  );
  for (const feed of FEEDS) console.log(`${feed.id}: ${result.status.get(feed.id)}`);

  const [articlesChanged] = await Promise.all([
    writeIfChanged(ARTICLES_PATH, serializeArticles(result.merged)),
    writeIfChanged(CALENDAR_PATH, json(result.calendar ?? calendar)),
    writeIfChanged(STATE_PATH, serializeIngestState(result.nextState, FEEDS.map((f) => f.id))),
    writeIfChanged(MATERIAL_PATH, json(result.material)),
  ]);

  const counts = TOPIC_IDS.map((id: TopicId) => `${id}=${result.merged.filter((a) => a.topics.includes(id)).length}`);
  const clusterSizes = new Map<string, number>();
  for (const a of result.merged) clusterSizes.set(a.clusterId!, (clusterSizes.get(a.clusterId!) ?? 0) + 1);
  const multi = [...clusterSizes.values()].filter((n) => n > 1).length;
  const tagged = result.merged.filter((a) => a.entities?.length).length;
  const requests = [...client.requests.values()].reduce((a, b) => a + b, 0);
  const elapsedSec = ((performance.now() - started) / 1000).toFixed(1);
  const kb = (client.bytesRead / 1024).toFixed(0);
  console.log(
    `${result.merged.length} articles (${counts.join(", ")}); ${tagged} with entity tags; ${multi} multi-article clusters; ` +
      `${articlesChanged ? "data/articles.json updated" : "no changes"}; ${result.stats.feedsFailed}/${FEEDS.length} sources failed; ` +
      `${result.stats.feedsSkippedPoll} poll-cached, ${result.stats.feedsNotModified} not-modified; ` +
      `${requests} requests (${client.robotsCacheHits} robots cache hits, ${client.notModified} 304s, ${kb} KB) to ${client.requests.size} hosts in ${elapsedSec}s; ` +
      `source material for ${Object.keys(result.material).length} articles`,
  );
}

await main();
