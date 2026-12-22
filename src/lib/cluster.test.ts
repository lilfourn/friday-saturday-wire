import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  assignClusters,
  buildClusters,
  CLUSTER_CONFIG,
  displayLead,
  sortedJaccard,
  titleTokens,
  topTrending,
  topTrendingFromClusters,
  trendingScore,
} from "./cluster";
import type { Article, TopicId } from "./types";

const NOW = new Date("2026-12-16T21:00:00Z");
const HOUR = 3_600_000;

function a(id: string, title: string, hoursAgo: number, source = "S", extra: Partial<Article> = {}): Article {
  return {
    id,
    title,
    url: `https://example.com/${id}`,
    source,
    kind: "article",
    publishedAt: new Date(NOW.getTime() - hoursAgo * HOUR).toISOString(),
    topics: ["texas-football"] as TopicId[],
    feedId: "f",
    ...extra,
  };
}

const HEADLINES = [
  "Texas hosts Boise State in College Football Playoff first round",
  "Boise State at Texas: College Football Playoff first round preview",
  "Colin Simmons wins Lombardi Award",
  "Longhorns edge rusher Colin Simmons takes home the Lombardi Award",
  "Arch Manning named second-team All-SEC quarterback",
  "Westlake falls to C.E. King in state semifinal",
  "Texas releases 2027 football schedule",
  "Texas 2027 football schedule announced by SEC",
  "Steve Sarkisian contract extension details",
  "Basketball beats Little Rock 99-49",
];

const arbArticle = fc
  .record({
    n: fc.integer({ min: 0, max: 40 }),
    title: fc.constantFrom(...HEADLINES),
    hoursAgo: fc.integer({ min: 0, max: 24 * 6 }),
    source: fc.constantFrom("KXAN", "KVUE", "ESPN", "Inside Texas"),
    entities: fc.subarray(["Colin Simmons", "Arch Manning", "Boise State"]),
  })
  .map(({ n, title, hoursAgo, source, entities }) => a(`a${n}`, title, hoursAgo, source, entities.length ? { entities } : {}));

function shuffled<T>(items: T[], seed: number): T[] {
  const out = [...items];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

describe("titleTokens", () => {
  it("drops stopwords, team names and short numbers, and folds plurals", () => {
    expect(titleTokens("The Longhorns' 5 biggest wins over Georgia Bulldogs")).toEqual(["biggest", "bulldog", "georgia", "win"]);
  });

  it("computes exact Jaccard similarity over sorted token arrays", () => {
    expect(sortedJaccard([], ["a"])).toBe(0);
    expect(sortedJaccard(["a", "b"], ["a", "b"])).toBe(1);
    expect(sortedJaccard(["a", "b", "c"], ["b", "c", "d"])).toBeCloseTo(2 / 4);
    expect(sortedJaccard(["a", "c"], ["b", "d"])).toBe(0);
  });
});

describe("assignClusters", () => {
  it("groups the same story from different outlets and keeps the earliest article's id", () => {
    const articles = [
      a("x2", "Longhorns edge rusher Colin Simmons takes home the Lombardi Award", 2, "KVUE", { entities: ["Colin Simmons"] }),
      a("x1", "Colin Simmons wins Lombardi Award", 5, "KXAN", { entities: ["Colin Simmons"] }),
      a("y1", "Texas releases 2027 football schedule", 3, "ESPN"),
    ];
    const ids = assignClusters(articles);
    expect(ids.get("x1")).toBe("x1");
    expect(ids.get("x2")).toBe("x1");
    expect(ids.get("y1")).toBe("y1");
  });

  it("never joins articles further apart than the window", () => {
    const articles = [
      a("old", "Texas releases 2027 football schedule", 60),
      a("new", "Texas 2027 football schedule announced by SEC", 1),
    ];
    const ids = assignClusters(articles);
    expect(ids.get("new")).toBe("new");
    expect(CLUSTER_CONFIG.windowMs).toBe(24 * HOUR);
  });

  it("needs more than shared names: the same people in different news are different stories", () => {
    const people = { entities: ["Steve Sarkisian", "Arch Manning"] };
    const ids = assignClusters([
      a("health", "Steve Sarkisian breaks silence on Arch Manning's health concern", 20, "EssentiallySports", people),
      a("rumor1", "Steve Sarkisian addresses Arch Manning transfer rumors", 7, "Inside Texas", people),
      a("rumor2", "Steve Sarkisian doesn't hold back on Arch Manning transfer rumors", 3, "HEAVY", people),
    ]);
    expect(ids.get("health")).toBe("health");
    expect(ids.get("rumor1")).toBe("rumor1");
    expect(ids.get("rumor2")).toBe("rumor1");
  });

  it("refuses to chain unrelated stories through one shared headline", () => {
    // B shares words with both A and C, but A and C have nothing in common.
    const articles = [
      a("A", "Arch Manning injury update ahead of Boise State", 6),
      a("B", "Arch Manning Boise State playoff tickets prices", 5),
      a("C", "Playoff tickets prices soar for Boise State rematch", 4),
      a("D", "Ticket prices soar for playoff rematch in Austin", 3),
    ];
    const ids = assignClusters(articles);
    const groups = new Set(ids.values());
    expect(groups.size).toBeGreaterThan(1);
    expect(ids.get("A")).not.toBe(ids.get("D"));
  });

  it("is deterministic and independent of input order (property)", () => {
    fc.assert(
      fc.property(fc.uniqueArray(arbArticle, { selector: (x) => x.id, maxLength: 30 }), fc.integer(), (articles, seed) => {
        const once = assignClusters(articles);
        const again = assignClusters(shuffled(articles, Math.abs(seed)));
        expect([...again.entries()].sort()).toEqual([...once.entries()].sort());
      }),
    );
  });

  it("labels every cluster with its earliest member, and keeps members within the window (property)", () => {
    fc.assert(
      fc.property(fc.uniqueArray(arbArticle, { selector: (x) => x.id, maxLength: 30 }), (articles) => {
        const ids = assignClusters(articles);
        const byId = new Map(articles.map((x) => [x.id, x]));
        const groups = new Map<string, Article[]>();
        for (const [id, cid] of ids) groups.set(cid, [...(groups.get(cid) ?? []), byId.get(id)!]);
        for (const [cid, members] of groups) {
          const times = members.map((m) => Date.parse(m.publishedAt));
          const lead = [...members].sort((x, y) => x.publishedAt.localeCompare(y.publishedAt) || x.id.localeCompare(y.id))[0]!;
          expect(lead.id).toBe(cid);
          expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(CLUSTER_CONFIG.windowMs);
        }
      }),
    );
  });

  it("matches naive O(N^2) weighted-Jaccard clustering identically (property)", () => {
    const naiveAssign = (articles: Article[]): Map<string, string> => {
      const profiles = [...new Map(articles.map((x) => [x.id, x])).values()]
        .map((article) => {
          const tokens = titleTokens(article.title);
          const entityTokens = new Set((article.entities ?? []).flatMap((name) => titleTokens(name)));
          const weights = new Map(tokens.map((t) => [t, entityTokens.has(t) ? CLUSTER_CONFIG.entityWeight : 1]));
          return { article, time: Date.parse(article.publishedAt), tokens, weights };
        })
        .sort((x, y) => x.time - y.time || x.article.id.localeCompare(y.article.id));
      const { windowMs, linkThreshold, minShared, minPlainShared, mergeThreshold, maxClusterSize } = CLUSTER_CONFIG;
      const simPair = (p: (typeof profiles)[number], q: (typeof profiles)[number]) => {
        let i = 0, j = 0, inter = 0, union = 0, shared = 0, plain = 0;
        while (i < p.tokens.length || j < q.tokens.length) {
          const ta = p.tokens[i], tb = q.tokens[j];
          if (tb === undefined || (ta !== undefined && ta < tb)) { union += p.weights.get(ta!)!; i++; }
          else if (ta === undefined || tb < ta) { union += q.weights.get(tb)!; j++; }
          else { const w = Math.max(p.weights.get(ta)!, q.weights.get(tb)!); inter += w; union += w; shared++; if (w === 1) plain++; i++; j++; }
        }
        return { score: union === 0 ? 0 : inter / union, shared, plain };
      };
      const edges: { a: number; b: number; score: number }[] = [];
      const cache = new Map<string, number>();
      for (let i = 0; i < profiles.length; i++) {
        for (let j = i + 1; j < profiles.length && profiles[j]!.time - profiles[i]!.time <= windowMs; j++) {
          const { score, shared, plain } = simPair(profiles[i]!, profiles[j]!);
          cache.set(`${i},${j}`, score);
          if (score >= linkThreshold && shared >= minShared && plain >= minPlainShared) edges.push({ a: i, b: j, score });
        }
      }
      const idOf = (k: number) => profiles[k]!.article.id;
      edges.sort((x, y) => y.score - x.score || idOf(x.a).localeCompare(idOf(y.a)) || idOf(x.b).localeCompare(idOf(y.b)));
      const parent = profiles.map((_, k) => k);
      const members = profiles.map((_, k) => [k]);
      const find = (k: number): number => (parent[k] === k ? k : (parent[k] = find(parent[k]!)));
      for (const { a: ea, b: eb } of edges) {
        const ra = find(ea), rb = find(eb);
        if (ra === rb) continue;
        const merged = [...members[ra]!, ...members[rb]!];
        if (merged.length > maxClusterSize) continue;
        const times = merged.map((k) => profiles[k]!.time);
        if (Math.max(...times) - Math.min(...times) > windowMs) continue;
        let total = 0;
        for (const x of members[ra]!) for (const y of members[rb]!) total += cache.get(`${Math.min(x, y)},${Math.max(x, y)}`) ?? 0;
        if (total / (members[ra]!.length * members[rb]!.length) < mergeThreshold) continue;
        const [root, child] = ra < rb ? [ra, rb] : [rb, ra];
        parent[child] = root;
        members[root] = merged;
        members[child] = [];
      }
      const result = new Map<string, string>();
      for (let k = 0; k < profiles.length; k++) {
        const group = members[find(k)]!;
        let lead = profiles[group[0]!]!;
        for (const m of group) {
          const cand = profiles[m]!;
          if (cand.time < lead.time || (cand.time === lead.time && cand.article.id < lead.article.id)) lead = cand;
        }
        result.set(profiles[k]!.article.id, lead.article.id);
      }
      return result;
    };

    fc.assert(
      fc.property(fc.uniqueArray(arbArticle, { selector: (x) => x.id, maxLength: 35 }), (articles) => {
        expect([...assignClusters(articles).entries()].sort()).toEqual([...naiveAssign(articles).entries()].sort());
      }),
    );
  });
});

describe("trending", () => {
  it("scores distinct outlets with a 12-hour half-life plus a small entity boost", () => {
    const [fresh] = buildClusters([a("f1", "Same story", 0, "KXAN"), a("f2", "Same story again", 0, "KVUE", { clusterId: "f1" })].map((x) => ({ ...x, clusterId: "f1" })));
    expect(trendingScore(fresh!, NOW)).toBeCloseTo(2);
    const [old] = buildClusters([a("o1", "Old", 12, "KXAN", { clusterId: "o1" }), a("o2", "Old", 12, "KVUE", { clusterId: "o1" })]);
    expect(trendingScore(old!, NOW)).toBeCloseTo(1);
    const [tagged] = buildClusters([a("t1", "T", 0, "KXAN", { clusterId: "t1", entities: ["Arch Manning"] })]);
    expect(trendingScore(tagged!, NOW)).toBeCloseTo(1.25);
  });

  it("lists multi-outlet clusters in the topic, best first, with the other outlets", () => {
    const articles = [
      a("s1", "Colin Simmons wins Lombardi Award", 5, "KXAN", { clusterId: "s1" }),
      a("s2", "Simmons takes home Lombardi", 2, "KVUE", { clusterId: "s1" }),
      a("s3", "Simmons Lombardi reaction", 1, "KXAN", { clusterId: "s1" }),
      a("w1", "Westlake semifinal recap", 3, "KXAN", { clusterId: "w1", topics: ["westlake"] }),
      a("w2", "Chaps fall in semifinal", 2, "FOX 7", { clusterId: "w1", topics: ["westlake"] }),
      a("solo", "Only one outlet", 0, "ESPN", { clusterId: "solo" }),
    ];
    const all = topTrending(articles, { now: NOW });
    expect(all.map((t) => t.cluster.id)).toEqual(["s1", "w1"]);
    expect(all[0]!.lead.id).toBe("s1");
    expect(all[0]!.also.map((x) => x.source)).toEqual(["KVUE"]);
    expect(topTrending(articles, { now: NOW, topic: "westlake" }).map((t) => t.cluster.id)).toEqual(["w1"]);
    expect(topTrendingFromClusters(buildClusters(articles), { now: NOW })).toEqual(all);
    expect(topTrendingFromClusters(buildClusters(articles), { now: NOW, topic: "westlake" }).map((t) => t.cluster.id)).toEqual(["w1"]);
  });
});

describe("displayLead", () => {
  it("shows a current headline from the strongest outlet, not the first one published", () => {
    const [story] = buildClusters([
      a("first", "Manning health update", 20, "Big", { clusterId: "first", feedId: "big" }),
      a("weak", "Manning rumors swirl", 9, "Small", { clusterId: "first", feedId: "small" }),
      a("strong", "Sarkisian addresses Manning rumors", 7, "Big", { clusterId: "first", feedId: "big" }),
      a("later", "Sarkisian on Manning, again", 4, "Big", { clusterId: "first", feedId: "big" }),
      a("newest", "Sarkisian heated over rumors", 2, "Small", { clusterId: "first", feedId: "small" }),
    ]);
    expect(displayLead(story!, undefined, new Map([["big", 0.9], ["small", 0.3]])).id).toBe("strong");
  });

  it("shows a written article, falling back to audio or video only when there is nothing else", () => {
    const [mixed] = buildClusters([
      a("pod", "Boise State preview podcast", 5, "Pod", { clusterId: "pod", kind: "podcast" }),
      a("art", "Boise State preview", 3, "KXAN", { clusterId: "pod" }),
      a("art2", "Boise State preview again", 1, "KVUE", { clusterId: "pod" }),
    ]);
    expect(displayLead(mixed!).id).toBe("art");
    const [audioOnly] = buildClusters([a("p1", "Pod", 2, "Pod", { clusterId: "p1", kind: "podcast" })]);
    expect(displayLead(audioOnly!).id).toBe("p1");
  });
});
