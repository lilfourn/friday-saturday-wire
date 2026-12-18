import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildClusters, type Cluster, sortedJaccard, titleTokens } from "./cluster";
import type { ScheduleGame, TeamEntities } from "./entities";
import { nextGame, RANK_CONFIG, rankClusters, rankContext } from "./rank";
import type { Article, FeedKind, TopicId } from "./types";

const NOW = new Date("2026-12-16T21:00:00Z");
const HOUR = 3_600_000;

const TEAM: TeamEntities = {
  players: [
    { name: "Arch Manning", position: "QB" },
    { name: "Colin Simmons", position: "EDGE" },
    { name: "Ryan Wingo", position: "WR" },
  ],
  coaches: [
    { name: "Steve Sarkisian", title: "Head Coach, Football" },
    { name: "Jeff Banks", title: "Assistant Coach, Football - Special Teams Coordinator / TE" },
    { name: "Torre Becton", title: "Director of Football Performance" },
  ],
  opponents: ["Georgia", "Boise State"],
};
const SCHEDULE: ScheduleGame[] = [
  { date: "2026-12-05", opponent: "Georgia", location: "N", result: "L 17-34" },
  { date: "2026-12-19", kickoff: "2026-12-19T20:30:00.000Z", opponent: "Boise State", location: "H" },
];
const FEED_WEIGHTS = new Map([
  ["official", 1],
  ["beat", 0.8],
  ["national", 0.6],
  ["pod", 0.4],
]);

function art(id: string, overrides: Partial<Article> = {}): Article {
  return {
    id,
    title: `Story ${id}`,
    url: `https://example.com/${id}`,
    source: "KXAN",
    kind: "article",
    publishedAt: NOW.toISOString(),
    topics: ["texas-football"],
    feedId: "beat",
    snippet: "One sentence.",
    clusterId: id,
    ...overrides,
  };
}

function context(articles: Article[] = []) {
  return rankContext({ now: NOW, articles, team: TEAM, schedule: SCHEDULE, westlakeCoaches: ["Tony Salazar"], feedWeights: FEED_WEIGHTS });
}

const arbCluster = fc
  .record({
    n: fc.integer({ min: 0, max: 1000 }),
    hoursAgo: fc.integer({ min: 0, max: 24 * 10 }),
    outlets: fc.subarray(["KXAN", "KVUE", "ESPN", "Inside Texas", "Orangebloods"], { minLength: 1 }),
    feedId: fc.constantFrom("official", "beat", "national", "pod"),
    kind: fc.constantFrom<FeedKind>("article", "article", "podcast", "video"),
    topic: fc.constantFrom<TopicId>("texas-football", "westlake", "texas-athletics"),
    entities: fc.subarray(["Arch Manning", "Boise State", "Steve Sarkisian", "Georgia", "Tony Salazar"]),
    info: fc.boolean(),
    title: fc.constantFrom("Boise State preview", "Manning update", "Schedule release", "Signing day tracker", "Semifinal recap"),
  })
  .map(({ n, hoursAgo, outlets, feedId, kind, topic, entities, info, title }) => {
    const id = `c${n}`;
    const at = new Date(NOW.getTime() - hoursAgo * HOUR).toISOString();
    return outlets.map((source, i) =>
      art(`${id}-${i}`, {
        title: `${title} ${n}`,
        source,
        feedId,
        kind,
        topics: [topic],
        publishedAt: at,
        clusterId: id,
        ...(entities.length ? { entities } : {}),
        ...(info ? {} : { snippet: undefined }),
      }),
    );
  });

function clustersOf(groups: Article[][]): Cluster[] {
  return buildClusters(groups.flat());
}

describe("rankContext", () => {
  it("rates the head coach, coordinators, the QB and the next opponent in game week highest", () => {
    const ctx = context();
    expect(ctx.importance.get("Steve Sarkisian")).toBe(RANK_CONFIG.keyPersonImportance);
    expect(ctx.importance.get("Jeff Banks")).toBe(RANK_CONFIG.keyPersonImportance);
    expect(ctx.importance.get("Torre Becton")).toBe(RANK_CONFIG.playerBaseImportance);
    expect(ctx.importance.get("Arch Manning")).toBe(RANK_CONFIG.keyPersonImportance);
    expect(ctx.importance.get("Boise State")).toBe(RANK_CONFIG.nextOpponentImportance + RANK_CONFIG.gameWeekBoost);
    expect(ctx.importance.get("Georgia")).toBe(RANK_CONFIG.otherOpponentImportance);
    expect(ctx.importance.get("Tony Salazar")).toBe(RANK_CONFIG.westlakeCoachImportance);
  });

  it("raises players who are mentioned most in the last 14 days", () => {
    const articles = [
      art("1", { entities: ["Ryan Wingo"] }),
      art("2", { entities: ["Ryan Wingo"] }),
      art("3", { entities: ["Colin Simmons"], publishedAt: new Date(NOW.getTime() - 20 * 24 * HOUR).toISOString() }),
    ];
    const ctx = context(articles);
    expect(ctx.importance.get("Ryan Wingo")).toBeCloseTo(RANK_CONFIG.playerBaseImportance + RANK_CONFIG.playerMentionImportance);
    expect(ctx.importance.get("Colin Simmons")).toBe(RANK_CONFIG.playerBaseImportance);
  });

  it("drops the game-week boost more than 7 days before kickoff", () => {
    const early = rankContext({ now: new Date("2026-12-06T12:00:00Z"), articles: [], team: TEAM, schedule: SCHEDULE, feedWeights: FEED_WEIGHTS });
    expect(early.importance.get("Boise State")).toBe(RANK_CONFIG.nextOpponentImportance);
    expect(nextGame(SCHEDULE, NOW)?.opponent).toBe("Boise State");
  });

  it("keeps a game without a kickoff time as the next game through its day", () => {
    const friday: ScheduleGame[] = [{ date: "2026-09-04", opponent: "Lake Travis", location: "H" }];
    expect(nextGame(friday, new Date("2026-09-05T03:30:00Z"))?.opponent).toBe("Lake Travis"); // 10:30 p.m. Friday in Austin
    expect(nextGame(friday, new Date("2026-09-05T07:00:00Z"))).toBeUndefined(); // 2 a.m. Saturday
    expect(nextGame([], NOW)).toBeUndefined();
  });
});

describe("rankClusters", () => {
  it("puts more outlets, better sources and key entities first, and explains the score", () => {
    const ctx = context();
    const clusters = clustersOf([
      [art("single", { feedId: "national" })],
      [art("multi-0", { clusterId: "multi" }), art("multi-1", { clusterId: "multi", source: "KVUE" })],
      [art("boise", { entities: ["Boise State"], feedId: "national" })],
    ]);
    const ranked = rankClusters(clusters, ctx);
    expect(ranked.map((r) => r.cluster.id)).toEqual(["multi", "boise", "single"]);
    const multi = ranked[0]!.breakdown;
    expect(multi.outlets).toBe(2);
    expect(multi.outletTerm).toBeCloseTo(RANK_CONFIG.outlets);
    expect(multi.sourceTerm).toBeCloseTo(RANK_CONFIG.source * 0.8);
    expect(ranked[1]!.breakdown.entityTerm).toBeCloseTo(RANK_CONFIG.entity * Math.min(2, 1.6));
  });

  it("uses a longer half-life for Westlake and penalizes empty items and audio-only repeats", () => {
    const ctx = context([art("cover", { publishedAt: NOW.toISOString() })]);
    const [w, f] = rankClusters(
      clustersOf([
        [art("w", { topics: ["westlake"], publishedAt: new Date(NOW.getTime() - 24 * HOUR).toISOString() })],
        [art("f", { publishedAt: new Date(NOW.getTime() - 24 * HOUR).toISOString() })],
      ]),
      ctx,
    );
    expect(w!.cluster.id).toBe("w");
    expect(w!.breakdown.decay).toBeCloseTo(0.5);
    expect(f!.breakdown.decay).toBeCloseTo(0.5 ** 2.4);
    const [bare] = rankClusters(clustersOf([[art("bare", { snippet: undefined })]]), ctx);
    expect(bare!.breakdown.lowInfoPenalty).toBe(RANK_CONFIG.lowInfo);
    const [pod] = rankClusters(clustersOf([[art("pod", { kind: "podcast" })]]), ctx);
    expect(pod!.breakdown.kindFactor).toBe(-1);
    // Audio is not penalized when nothing else covered its topic.
    const [onlyPod] = rankClusters(clustersOf([[art("wpod", { kind: "podcast", topics: ["westlake"] })]]), ctx);
    expect(onlyPod!.breakdown.kindFactor).toBe(0);
  });

  it("penalizes a near-duplicate of a higher-ranked cluster", () => {
    const ranked = rankClusters(
      clustersOf([
        [art("a-0", { title: "Texas releases 2027 football schedule", clusterId: "a" }), art("a-1", { title: "x", clusterId: "a", source: "KVUE" })],
        [art("b", { title: "2027 football schedule released by Texas", feedId: "national" })],
      ]),
      context(),
    );
    expect(ranked[1]!.breakdown.nearDuplicateOf).toBe("a");
    expect(ranked[0]!.breakdown.nearDuplicatePenalty).toBe(0);
  });

  it("does not apply cross-topic nearDuplicatePenalty when ranking a specific topic", () => {
    const clusters = clustersOf([
      [
        art("fb-0", { title: "Texas unveils 2027 SEC schedule", topics: ["texas-football"], clusterId: "fb" }),
        art("fb-1", { title: "Texas unveils 2027 SEC schedule", topics: ["texas-football"], clusterId: "fb", source: "KVUE" }),
      ],
      [
        art("ath-0", { title: "Texas unveils 2027 SEC basketball schedule", topics: ["texas-athletics"], feedId: "national", clusterId: "ath" }),
      ],
    ]);
    const athleticsRanked = rankClusters(clusters, context(), "texas-athletics");
    expect(athleticsRanked.map((r) => r.cluster.id)).toEqual(["ath"]);
    expect(athleticsRanked[0]!.breakdown.nearDuplicatePenalty).toBe(0);
    expect(athleticsRanked[0]!.breakdown.nearDuplicateOf).toBeUndefined();
  });

  it("is deterministic and independent of input order (property)", () => {
    fc.assert(
      fc.property(fc.uniqueArray(arbCluster, { selector: (g) => g[0]!.clusterId, maxLength: 15 }), (groups) => {
        const ctx = context(groups.flat());
        const forward = rankClusters(clustersOf(groups), ctx).map((r) => [r.cluster.id, r.score]);
        const backward = rankClusters(clustersOf([...groups].reverse()).reverse(), ctx).map((r) => [r.cluster.id, r.score]);
        expect(backward).toEqual(forward);
      }),
    );
  });

  it("never lowers a cluster's score when another outlet covers it (property)", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(arbCluster, { selector: (g) => g[0]!.clusterId, minLength: 1, maxLength: 10 }),
        fc.nat(),
        fc.integer({ min: 0, max: 24 * 10 }),
        fc.constantFrom<FeedKind>("article", "podcast"),
        (groups, pick, hoursAgo, kind) => {
          const ctx = context(groups.flat());
          const target = groups[pick % groups.length]!;
          const id = target[0]!.clusterId!;
          const before = rankClusters(clustersOf(groups), ctx).find((r) => r.cluster.id === id)!.score;
          const extra = art(`${id}-new`, {
            ...target[0]!,
            id: `${id}-new`,
            url: `https://example.com/${id}-new`,
            source: "Brand New Outlet",
            kind,
            publishedAt: new Date(NOW.getTime() - hoursAgo * HOUR).toISOString(),
          });
          const after = rankClusters(clustersOf(groups.map((g) => (g === target ? [...g, extra] : g))), ctx).find(
            (r) => r.cluster.id === id,
          )!.score;
          expect(after).toBeGreaterThanOrEqual(before - 1e-12);
        },
      ),
    );
  });

  it("never ranks a newer cluster below an otherwise identical older one (property)", () => {
    fc.assert(
      fc.property(arbCluster, fc.integer({ min: 1, max: 24 * 5 }), (group, olderBy) => {
        const ctx = context(group);
        const older = group.map((x, i) => ({
          ...x,
          id: `old-${i}`,
          url: `https://example.com/old-${i}`,
          clusterId: "old",
          publishedAt: new Date(Date.parse(x.publishedAt) - olderBy * HOUR).toISOString(),
        }));
        const ranked = rankClusters(clustersOf([group, older]), ctx);
        const newIndex = ranked.findIndex((r) => r.cluster.id === group[0]!.clusterId);
        const oldIndex = ranked.findIndex((r) => r.cluster.id === "old");
        expect(newIndex).toBeLessThan(oldIndex);
      }),
    );
  });

  it("matches naive first-match near-duplicate detection identically (property)", () => {
    fc.assert(
      fc.property(fc.uniqueArray(arbCluster, { selector: (g) => g[0]!.clusterId, maxLength: 25 }), (groups) => {
        const ctx = context(groups.flat());
        const clusters = clustersOf(groups);
        const ranked = rankClusters(clusters, ctx);
        // Recompute base ordering without near-duplicate penalty to verify exact first-match nearDuplicateOf.
        const baseOrder = [...ranked].sort((x, y) => {
          const sx = x.breakdown.decay * (1 + x.breakdown.outletTerm + x.breakdown.sourceTerm + x.breakdown.entityTerm + x.breakdown.kindTerm - x.breakdown.lowInfoPenalty);
          const sy = y.breakdown.decay * (1 + y.breakdown.outletTerm + y.breakdown.sourceTerm + y.breakdown.entityTerm + y.breakdown.kindTerm - y.breakdown.lowInfoPenalty);
          return sy - sx || y.cluster.newestAt - x.cluster.newestAt || x.cluster.id.localeCompare(y.cluster.id);
        });
        const window = RANK_CONFIG.nearDuplicateWindowHours * HOUR;
        for (let i = 0; i < baseOrder.length; i++) {
          const cur = baseOrder[i]!;
          let expectedOf: string | undefined;
          for (let j = 0; j < i; j++) {
            const hi = baseOrder[j]!;
            if (Math.abs(hi.cluster.newestAt - cur.cluster.newestAt) > window) continue;
            if (sortedJaccard(titleTokens(cur.cluster.lead.title), titleTokens(hi.cluster.lead.title)) >= RANK_CONFIG.nearDuplicateSimilarity) {
              expectedOf = hi.cluster.id;
              break;
            }
          }
          expect(cur.breakdown.nearDuplicateOf).toBe(expectedOf);
        }
      }),
    );
  });
});
