import type { WestlakeGame } from "../../config/westlake-schedule";
import { buildClusters, type Cluster, displayLead, trendingScore } from "../cluster";
import { central } from "../dates";
import type { ScheduleGame } from "../entities";
import type { Article, TopicId } from "../types";
import type { Alert, AlertGame } from "./types";

const HOUR_MS = 60 * 60 * 1000;

/**
 * When alerts go out. Final scores always do (one per game). News alerts are capped so a phone
 * only buzzes for the day's biggest stories.
 */
export const ALERT_CONFIG = {
  /** Distinct outlets a story needs before it can be an alert. Westlake gets far less coverage. */
  minOutlets: { "texas-football": 3, "texas-athletics": 3, westlake: 2 } satisfies Record<TopicId, number>,
  /** The story's newest report must be this recent, so an alert is news, not a recap of the day. */
  maxNewestAgeHours: 3,
  /** And its first report this recent. */
  maxLeadAgeHours: 24,
  /** Stories offered to the model per run, best trending score first. */
  maxCandidates: 5,
  maxNewsPerDay: 3,
  minNewsGapHours: 2,
  /** No news alerts from 10 p.m. to 7 a.m. Central. Final scores still go out. */
  quietStartHour: 22,
  quietEndHour: 7,
  /** A final score is alerted only this long after kickoff (or the game day, when there is no kickoff time). */
  scoreWindowHours: 18,
  /** Alerts older than this leave data/alerts.json and their pages are no longer built. */
  keepDays: 30,
} as const;

/** "W 38-17", "L 24-27 (OT)": the team's score first. */
const RESULT = /^([WLT])\s+(\d+)\s*-\s*(\d+)\s*(.*)$/;

/** The headline for a final score: winner first, as a desk would write it. */
export function scoreHeadline(team: string, opponent: string, result: string): string | undefined {
  const m = RESULT.exec(result.trim());
  if (!m) return undefined;
  const [, outcome, ours, theirs] = m;
  if (outcome === "W") return `${team} beats ${opponent} ${ours}-${theirs}`;
  if (outcome === "L") return `${opponent} beats ${team} ${theirs}-${ours}`;
  return `${team} ties ${opponent} ${ours}-${theirs}`;
}

/** "Final", "Final (OT)", "Final · CFP First Round". */
export function scoreBody(result: string, event?: string): string {
  const extra = RESULT.exec(result.trim())?.[4]?.trim();
  const final = extra ? `Final ${extra}` : "Final";
  return event ? `${final} · ${event}` : final;
}

function centralHour(date: Date): number {
  const { hour, pm } = central(date);
  return (hour % 12) + (pm ? 12 : 0);
}

function recentlyPlayed(game: { date: string; kickoff?: string }, now: Date): boolean {
  if (game.kickoff) {
    const since = now.getTime() - Date.parse(game.kickoff);
    return since >= 0 && since <= ALERT_CONFIG.scoreWindowHours * HOUR_MS;
  }
  // Date only: the game day or the day after, in Austin.
  const today = central(now).dayNumber;
  const day = Date.parse(`${game.date}T00:00:00Z`) / (24 * HOUR_MS);
  return today - day >= 0 && today - day <= 1;
}

/** One alert per newly final game, for Texas football and Westlake. */
export function scoreAlerts(
  input: { texas: readonly ScheduleGame[]; westlake: readonly WestlakeGame[] },
  stored: readonly Alert[],
  now: Date,
): Alert[] {
  const sent = new Set(stored.map((a) => a.id));
  const games: (AlertGame & { topic: TopicId })[] = [
    ...input.texas.map((g) => ({ ...g, team: "Texas" as const, topic: "texas-football" as const })),
    ...input.westlake.map((g) => ({ ...g, team: "Westlake" as const, topic: "westlake" as const })),
  ].flatMap((g) =>
    g.result
      ? [
          {
            team: g.team,
            topic: g.topic,
            opponent: g.opponent,
            date: g.date,
            result: g.result,
            ...("kickoff" in g && g.kickoff ? { kickoff: g.kickoff } : {}),
            ...(g.event ? { event: g.event } : {}),
          },
        ]
      : [],
  );
  const alerts: Alert[] = [];
  for (const { topic, ...game } of games) {
    const id = `${game.team.toLowerCase()}-${game.date}`;
    if (sent.has(id) || !recentlyPlayed(game, now)) continue;
    const title = scoreHeadline(game.team, game.opponent, game.result);
    if (!title) continue;
    alerts.push({
      id,
      kind: "score",
      title,
      body: scoreBody(game.result, game.event),
      topic,
      createdAt: now.toISOString(),
      articleIds: [],
      game,
    });
  }
  return alerts;
}

/** Why no news alert may go out now, or undefined when one may. */
export function newsBlocked(stored: readonly Alert[], now: Date): string | undefined {
  const hour = centralHour(now);
  if (hour >= ALERT_CONFIG.quietStartHour || hour < ALERT_CONFIG.quietEndHour) return "quiet hours";
  const news = stored.filter((a) => a.kind === "news");
  const today = central(now).dayNumber;
  if (news.filter((a) => central(new Date(a.createdAt)).dayNumber === today).length >= ALERT_CONFIG.maxNewsPerDay) {
    return `already ${ALERT_CONFIG.maxNewsPerDay} news alerts today`;
  }
  const last = Math.max(0, ...news.map((a) => Date.parse(a.createdAt)));
  if (now.getTime() - last < ALERT_CONFIG.minNewsGapHours * HOUR_MS) return "last news alert was too recent";
  return undefined;
}

export interface Candidate {
  cluster: Cluster;
  /** The article the alert page leads with. */
  lead: Article;
  topic: TopicId;
  score: number;
}

/** The section an alert belongs to: football first, as on the home page. */
function primaryTopic(topics: readonly TopicId[]): TopicId {
  return topics.includes("texas-football") ? "texas-football" : topics.includes("westlake") ? "westlake" : topics[0]!;
}

/**
 * Stories big and fresh enough to be an alert, best first: enough outlets, recent, written
 * coverage, and nothing already alerted. Only articles with a topic count, as in the streams.
 */
export function newsCandidates(articles: readonly Article[], stored: readonly Alert[], now: Date): Candidate[] {
  const alertedArticles = new Set(stored.flatMap((a) => a.articleIds));
  const alertedClusters = new Set(stored.flatMap((a) => (a.clusterId ? [a.clusterId] : [])));
  const clusters = buildClusters(articles.filter((a) => a.topics.length > 0));
  const candidates: Candidate[] = [];
  for (const cluster of clusters) {
    if (alertedClusters.has(cluster.id) || cluster.articles.some((a) => alertedArticles.has(a.id))) continue;
    if (now.getTime() - cluster.newestAt > ALERT_CONFIG.maxNewestAgeHours * HOUR_MS) continue;
    if (now.getTime() - Date.parse(cluster.lead.publishedAt) > ALERT_CONFIG.maxLeadAgeHours * HOUR_MS) continue;
    if (!cluster.articles.some((a) => a.kind === "article")) continue;
    const topic = primaryTopic(cluster.topics);
    if (cluster.outlets.length < ALERT_CONFIG.minOutlets[topic]) continue;
    candidates.push({ cluster, lead: displayLead(cluster, topic), topic, score: trendingScore(cluster, now) });
  }
  candidates.sort((a, b) => b.score - a.score || a.cluster.id.localeCompare(b.cluster.id));
  return candidates.slice(0, ALERT_CONFIG.maxCandidates);
}

const TOPIC_BODY: Record<TopicId, string> = {
  "texas-football": "Longhorns football",
  "texas-athletics": "Texas sports",
  westlake: "Westlake football",
};

export function newsAlert(candidate: Candidate, title: string, now: Date): Alert {
  return {
    id: candidate.cluster.id,
    kind: "news",
    title,
    body: TOPIC_BODY[candidate.topic],
    topic: candidate.topic,
    createdAt: now.toISOString(),
    articleIds: candidate.cluster.articles.map((a) => a.id).sort(),
    clusterId: candidate.cluster.id,
  };
}

/** Alerts newer than keepDays, newest first. */
export function pruneAlerts(alerts: readonly Alert[], now: Date): Alert[] {
  const cutoff = now.getTime() - ALERT_CONFIG.keepDays * 24 * HOUR_MS;
  return alerts
    .filter((a) => Date.parse(a.createdAt) >= cutoff)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}

export function parseAlerts(raw: unknown): Alert[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (a): a is Alert =>
      a && typeof a === "object" && typeof a.id === "string" && /^[a-z0-9-]+$/.test(a.id) && typeof a.title === "string" && typeof a.createdAt === "string",
  );
}

export function serializeAlerts(alerts: readonly Alert[]): string {
  return `${JSON.stringify(alerts, null, 2)}\n`;
}
