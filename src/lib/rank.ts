import { type Cluster, outletKey, titleTokens } from "./cluster";
import type { TrackedPerson } from "../config/people";
import type { ScheduleGame, TeamEntities } from "./entities";
import type { FeedKind, TopicId } from "./types";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Every ranking coefficient in one place. A cluster (a single article is a cluster of one) scores
 *
 *   decay × (1 + outlets·log2(distinct outlets) + source·sourceWeight + entity·entityImportance
 *            + kind·kindFactor − lowInfo − nearDuplicate)
 *
 * where decay = 0.5^(age of the newest item / halfLife). The bracket stays positive (at least
 * 1 − kind − lowInfo − nearDuplicate = 0.25), so a newer copy of a story never ranks below an
 * older one and every term can only raise the score when coverage is added.
 */
export const RANK_CONFIG = {
  /** Hours for the score to halve. Westlake publishes less, so its stories stay up longer. */
  halfLifeHours: { "texas-football": 10, westlake: 24, "texas-athletics": 14 } satisfies Record<TopicId, number>,
  /** a: weight of log2(distinct outlets). 2 outlets add a, 4 outlets add 2a. */
  outlets: 0.6,
  /** b: weight of the best outlet's feed `weight` (0.2 to 1, set per feed in src/config/feeds.ts). */
  source: 0.5,
  /** c: weight of entity importance (sum over the cluster's entities, capped at maxEntityImportance). */
  entity: 0.4,
  maxEntityImportance: 2,
  /** Importance of the head coach and coordinators, and of the starting quarterback position. */
  keyPersonImportance: 1,
  /** Importance of any other player: base plus a share scaled by mentions in the last 14 days. */
  playerBaseImportance: 0.2,
  playerMentionImportance: 0.6,
  mentionWindowDays: 14,
  /** The next opponent on data/schedule.json, plus a boost inside game week (7 days before kickoff). */
  nextOpponentImportance: 0.6,
  gameWeekBoost: 1,
  gameWeekDays: 7,
  otherOpponentImportance: 0.1,
  westlakeCoachImportance: 0.5,
  /** Tracked people (src/config/people.ts): Texas coaches and leaders, then legends and former players. */
  trackedLeaderImportance: 0.5,
  trackedLegendImportance: 0.3,
  /** d: weight of the kind factor: 0 with any article coverage, −1 for audio/video-only stories. */
  kind: 0.3,
  /** Audio or video is not penalized when nothing else covered the topic in this many hours. */
  onlyCoverageHours: 72,
  /** Penalty when no item in the cluster has a snippet or an image. */
  lowInfo: 0.15,
  /** Penalty when a higher-ranked cluster tells nearly the same story. */
  nearDuplicate: 0.3,
  /** Headline token overlap (weighted Jaccard) and time window for "nearly the same story". */
  nearDuplicateSimilarity: 0.25,
  nearDuplicateWindowHours: 72,
};

const MIN_HALF_LIFE = Math.min(...Object.values(RANK_CONFIG.halfLifeHours));

export interface RankContext {
  now: Date;
  /** Feed weight by feed id. */
  feedWeights: ReadonlyMap<string, number>;
  /** Importance by entity name. */
  importance: Map<string, number>;
  /** Topics that had article (not audio/video) coverage in the last onlyCoverageHours. */
  topicsWithArticles: Set<TopicId>;
}

export interface ScoreBreakdown {
  ageHours: number;
  halfLifeHours: number;
  decay: number;
  outlets: number;
  outletTerm: number;
  sourceWeight: number;
  sourceTerm: number;
  entityImportance: number;
  entityTerm: number;
  kindFactor: number;
  kindTerm: number;
  lowInfoPenalty: number;
  nearDuplicatePenalty: number;
  /** The higher-ranked cluster this one repeats, if any. */
  nearDuplicateOf?: string;
}

export interface RankedCluster {
  cluster: Cluster;
  score: number;
  breakdown: ScoreBreakdown;
}

/** The first unplayed game whose kickoff is not more than 4 hours past; a game without a kickoff time lasts through its day. */
export function nextGame(schedule: ScheduleGame[], now: Date): ScheduleGame | undefined {
  const nowMs = now.getTime();
  let best: ScheduleGame | undefined;
  let bestStart = Infinity;
  for (let i = 0; i < schedule.length; i++) {
    const g = schedule[i]!;
    if (g.result) continue;
    // Without a kickoff, 18:00 UTC stands in (noon CST, 1 p.m. CDT); +12 hours is the end of that day.
    const start = Date.parse(g.kickoff ?? `${g.date}T18:00:00Z`);
    const grace = (g.kickoff ? 4 : 12) * HOUR_MS;
    if (start + grace >= nowMs && start < bestStart) {
      bestStart = start;
      best = g;
    }
  }
  return best;
}

const KEY_COACH = /head coach|coordinator/i;
const KEY_POSITION = /^QB$/i;

/** Builds the importance table and other dataset-wide inputs once per build. */
export function rankContext(input: {
  now: Date;
  articles: { publishedAt: string; entities?: string[]; kind: FeedKind; topics: TopicId[] }[];
  team: TeamEntities;
  schedule: ScheduleGame[];
  westlakeCoaches?: string[];
  trackedPeople?: readonly Pick<TrackedPerson, "name" | "group">[];
  feedWeights: ReadonlyMap<string, number>;
}): RankContext {
  const { now, articles, team, schedule, westlakeCoaches = [], trackedPeople = [], feedWeights } = input;
  const c = RANK_CONFIG;
  const nowMs = now.getTime();
  const importance = new Map<string, number>();
  const raise = (name: string, value: number) => {
    const prev = importance.get(name);
    if (prev === undefined || value > prev) importance.set(name, value);
  };

  const mentionCutoff = nowMs - c.mentionWindowDays * DAY_MS;
  const coverageCutoff = nowMs - c.onlyCoverageHours * HOUR_MS;
  const mentions = new Map<string, number>();
  const topicsWithArticles = new Set<TopicId>();

  for (let i = 0; i < articles.length; i++) {
    const a = articles[i]!;
    const t = Date.parse(a.publishedAt);
    if (t >= mentionCutoff && a.entities) {
      for (let e = 0; e < a.entities.length; e++) {
        const name = a.entities[e]!;
        mentions.set(name, (mentions.get(name) ?? 0) + 1);
      }
    }
    if (a.kind === "article" && t >= coverageCutoff) {
      for (let k = 0; k < a.topics.length; k++) topicsWithArticles.add(a.topics[k]!);
    }
  }

  const players = team.players;
  const playerMentions = new Int32Array(players.length);
  let maxMentions = 1;
  for (let i = 0; i < players.length; i++) {
    const m = mentions.get(players[i]!.name) ?? 0;
    playerMentions[i] = m;
    if (m > maxMentions) maxMentions = m;
  }

  for (let i = 0; i < team.coaches.length; i++) {
    const coach = team.coaches[i]!;
    raise(coach.name, KEY_COACH.test(coach.title ?? "") ? c.keyPersonImportance : c.playerBaseImportance);
  }
  for (let i = 0; i < players.length; i++) {
    const player = players[i]!;
    const byMentions = c.playerBaseImportance + c.playerMentionImportance * (playerMentions[i]! / maxMentions);
    raise(player.name, KEY_POSITION.test(player.position ?? "") ? Math.max(c.keyPersonImportance, byMentions) : byMentions);
  }
  for (let i = 0; i < team.opponents.length; i++) raise(team.opponents[i]!, c.otherOpponentImportance);

  const next = nextGame(schedule, now);
  if (next) {
    const kickoff = Date.parse(next.kickoff ?? `${next.date}T18:00:00Z`);
    const gameWeek = kickoff - nowMs <= c.gameWeekDays * DAY_MS;
    raise(next.opponent, c.nextOpponentImportance + (gameWeek ? c.gameWeekBoost : 0));
  }
  for (let i = 0; i < westlakeCoaches.length; i++) raise(westlakeCoaches[i]!, c.westlakeCoachImportance);
  for (let i = 0; i < trackedPeople.length; i++) {
    const person = trackedPeople[i]!;
    raise(person.name, person.group === "texas-legend" ? c.trackedLegendImportance : c.trackedLeaderImportance);
  }

  return { now, feedWeights, importance, topicsWithArticles };
}

function halfLife(cluster: Cluster, topic: TopicId | undefined): number {
  const hl = RANK_CONFIG.halfLifeHours;
  if (topic) return hl[topic];
  let best = MIN_HALF_LIFE;
  const topics = cluster.topics;
  for (let i = 0; i < topics.length; i++) {
    const h = hl[topics[i]!];
    if (h > best) best = h;
  }
  return best;
}

const clusterTitleTokens = new WeakMap<Cluster, string[]>();

export function clusterLeadTokens(cluster: Cluster): string[] {
  let tokens = clusterTitleTokens.get(cluster);
  if (!tokens) {
    tokens = titleTokens(cluster.lead.title);
    clusterTitleTokens.set(cluster, tokens);
  }
  return tokens;
}

/** Score before the near-duplicate penalty, which depends on the ranking itself. */
function baseScore(cluster: Cluster, context: RankContext, nowMs: number, topic: TopicId | undefined): RankedCluster {
  const c = RANK_CONFIG;
  const ageHours = Math.max(0, nowMs - cluster.newestAt) / HOUR_MS;
  const halfLifeHours = halfLife(cluster, topic);
  const decay = 0.5 ** (ageHours / halfLifeHours);

  const articles = cluster.articles;
  let outlets: number;
  if (articles.length === 1) {
    outlets = 1;
  } else if (cluster.outlets.length > 0) {
    outlets = cluster.outlets.length;
  } else {
    const seen = new Set<string>();
    for (let i = 0; i < articles.length; i++) seen.add(outletKey(articles[i]!.source));
    outlets = seen.size;
  }

  let sourceWeight = 0;
  let hasArticle = false;
  let hasInfo = false;
  for (let i = 0; i < articles.length; i++) {
    const a = articles[i]!;
    const w = context.feedWeights.get(a.feedId) ?? 0;
    if (w > sourceWeight) sourceWeight = w;
    if (a.kind === "article") hasArticle = true;
    if (a.snippet || a.image) hasInfo = true;
  }

  let entitySum = 0;
  const entities = cluster.entities;
  for (let i = 0; i < entities.length; i++) {
    entitySum += context.importance.get(entities[i]!) ?? 0;
  }
  const entityImportance = entitySum < c.maxEntityImportance ? entitySum : c.maxEntityImportance;

  let onlyCoverage = false;
  if (!hasArticle) {
    for (let i = 0; i < cluster.topics.length; i++) {
      if (!context.topicsWithArticles.has(cluster.topics[i]!)) {
        onlyCoverage = true;
        break;
      }
    }
  }
  const kindFactor = hasArticle || onlyCoverage ? 0 : -1;
  const lowInfoPenalty = hasInfo ? 0 : c.lowInfo;

  const breakdown: ScoreBreakdown = {
    ageHours,
    halfLifeHours,
    decay,
    outlets,
    outletTerm: c.outlets * Math.log2(outlets),
    sourceWeight,
    sourceTerm: c.source * sourceWeight,
    entityImportance,
    entityTerm: c.entity * entityImportance,
    kindFactor,
    kindTerm: c.kind * kindFactor,
    lowInfoPenalty,
    nearDuplicatePenalty: 0,
  };
  return { cluster, score: total(breakdown), breakdown };
}

function total(b: ScoreBreakdown): number {
  return b.decay * (1 + b.outletTerm + b.sourceTerm + b.entityTerm + b.kindTerm - b.lowInfoPenalty - b.nearDuplicatePenalty);
}

function byScore(a: RankedCluster, b: RankedCluster): number {
  return b.score - a.score || b.cluster.newestAt - a.cluster.newestAt || a.cluster.id.localeCompare(b.cluster.id);
}

/**
 * Scores and orders clusters, best first. `topic` scopes to clusters with an article in that
 * topic and picks that topic's half-life (topic pages); without it a cluster uses the longest
 * half-life among its topics (the home stream). Deterministic and independent of input order.
 */
export function rankClusters(clusters: Cluster[], context: RankContext, topic?: TopicId): RankedCluster[] {
  const c = RANK_CONFIG;
  const nowMs = context.now.getTime();
  const ranked: RankedCluster[] = [];

  for (let i = 0; i < clusters.length; i++) {
    const cluster = clusters[i]!;
    if (topic && !cluster.topics.includes(topic)) continue;
    ranked.push(baseScore(cluster, context, nowMs, topic));
  }
  ranked.sort(byScore);

  const n = ranked.length;
  if (n <= 1) return ranked;

  const tokens: string[][] = new Array(n);
  const tokLens = new Int32Array(n);
  const newestAt = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const cl = ranked[i]!.cluster;
    const t = clusterLeadTokens(cl);
    tokens[i] = t;
    tokLens[i] = t.length;
    newestAt[i] = cl.newestAt;
  }

  // Exact first-match near-duplicate detection via incremental inverted token posting lists.
  const window = c.nearDuplicateWindowHours * HOUR_MS;
  const threshold = c.nearDuplicateSimilarity;
  const postings = new Map<string, number[]>();
  const sharedCount = new Int32Array(n);
  const touched = new Int32Array(n);

  for (let i = 0; i < n; i++) {
    const mine = tokens[i]!;
    const na = tokLens[i]!;
    if (i > 0 && na > 0) {
      const curTime = newestAt[i]!;
      let touchedCount = 0;
      for (let m = 0; m < na; m++) {
        const list = postings.get(mine[m]!);
        if (!list) continue;
        for (let p = 0; p < list.length; p++) {
          const j = list[p]!;
          if (Math.abs(newestAt[j]! - curTime) > window) continue;
          if (sharedCount[j] === 0) touched[touchedCount++] = j;
          sharedCount[j]!++;
        }
      }
      let bestJ = i;
      for (let u = 0; u < touchedCount; u++) {
        const j = touched[u]!;
        const s = sharedCount[j]!;
        sharedCount[j] = 0;
        if (j < bestJ && s / (na + tokLens[j]! - s) >= threshold) {
          bestJ = j;
        }
      }
      if (bestJ < i) {
        const current = ranked[i]!;
        current.breakdown.nearDuplicatePenalty = c.nearDuplicate;
        current.breakdown.nearDuplicateOf = ranked[bestJ]!.cluster.id;
        current.score = total(current.breakdown);
      }
    }
    for (let m = 0; m < na; m++) {
      const tok = mine[m]!;
      let list = postings.get(tok);
      if (!list) {
        list = [i];
        postings.set(tok, list);
      } else {
        list.push(i);
      }
    }
  }

  return ranked.sort(byScore);
}
