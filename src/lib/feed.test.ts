import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildClusters, displayLead, outletKey, sortedJaccard, titleTokens } from "./cluster";
import { FEED_CONFIG, orderStream, paginate, type StreamItem, streamUrls } from "./feed";
import { rankClusters, rankContext } from "./rank";
import type { Article, TopicId } from "./types";

const NOW = new Date("2026-12-16T21:00:00Z");
const HOUR = 3_600_000;
const OUTLETS = ["KXAN", "KVUE", "ESPN", "Inside Texas", "Orangebloods", "Talk 1370"];
const WORDS = ["Boise", "Manning", "schedule", "portal", "Simmons", "semifinal", "Sarkisian", "bowl", "signing", "rankings"];

const arbArticle = fc
  .record({
    n: fc.integer({ min: 0, max: 5000 }),
    hoursAgo: fc.integer({ min: 0, max: 24 * 12 }),
    source: fc.constantFrom(...OUTLETS),
    topic: fc.constantFrom<TopicId>("texas-football", "texas-football", "texas-football", "westlake", "texas-athletics"),
    words: fc.subarray(WORDS, { minLength: 1, maxLength: 3 }),
  })
  .map(
    ({ n, hoursAgo, source, topic, words }): Article => ({
      id: `a${n}`,
      title: `${words.join(" ")} ${n}`,
      url: `https://example.com/${n}`,
      source,
      kind: "article",
      publishedAt: new Date(NOW.getTime() - hoursAgo * HOUR).toISOString(),
      topics: [topic],
      feedId: "f",
      snippet: "One sentence.",
      clusterId: `a${n}`,
    }),
  );

const arbArticles = fc.uniqueArray(arbArticle, { selector: (a) => a.id, maxLength: 60 });

function streamOf(articles: Article[], topic?: TopicId): StreamItem[] {
  const context = rankContext({
    now: NOW,
    articles,
    team: { players: [], coaches: [], opponents: [] },
    schedule: [],
    feedWeights: new Map([["f", 0.6]]),
  });
  return orderStream(rankClusters(buildClusters(articles), context, topic), { now: NOW, ...(topic ? { topic } : {}) });
}

const isStale = (item: StreamItem) => item.cluster.newestAt < NOW.getTime() - FEED_CONFIG.staleAfterHours * HOUR;

describe("orderStream", () => {
  it("contains every cluster exactly once, and only the topic's clusters on a topic page (property)", () => {
    fc.assert(
      fc.property(arbArticles, (articles) => {
        const home = streamOf(articles);
        expect(home.map((i) => i.cluster.id).sort()).toEqual(buildClusters(articles).map((c) => c.id).sort());
        const westlake = streamOf(articles, "westlake");
        expect(westlake.every((i) => i.article.topics.includes("westlake"))).toBe(true);
        expect(westlake).toHaveLength(articles.filter((a) => a.topics.includes("westlake")).length);
      }),
    );
  });

  it("is deterministic and independent of input order (property)", () => {
    fc.assert(
      fc.property(arbArticles, (articles) => {
        const ids = (items: StreamItem[]) => items.map((i) => i.cluster.id);
        expect(ids(streamOf([...articles].reverse()))).toEqual(ids(streamOf(articles)));
      }),
    );
  });

  it("puts every stale item after every fresh one (property)", () => {
    fc.assert(
      fc.property(arbArticles, (articles) => {
        const stream = streamOf(articles);
        const firstStale = stream.findIndex(isStale);
        if (firstStale !== -1) expect(stream.slice(firstStale).every(isStale)).toBe(true);
      }),
    );
  });

  it("never shows one outlet twice in a row unless only that outlet is left (property)", () => {
    fc.assert(
      fc.property(arbArticles, fc.constantFrom<TopicId | undefined>(undefined, "texas-football"), (articles, topic) => {
        const stream = streamOf(articles, topic);
        for (let i = 0; i + 1 < stream.length; i++) {
          const outlet = outletKey(stream[i]!.article.source);
          if (outletKey(stream[i + 1]!.article.source) !== outlet) continue;
          // Every later item in the same freshness phase has that outlet too.
          const phase = isStale(stream[i + 1]!);
          const rest = stream.slice(i + 1).filter((x) => isStale(x) === phase);
          expect(rest.every((x) => outletKey(x.article.source) === outlet)).toBe(true);
        }
      }),
    );
  });

  it("shows a recent Westlake story in the top 5 and then about 1 in 8 (property)", () => {
    fc.assert(
      fc.property(arbArticles, (articles) => {
        const stream = streamOf(articles);
        const recentWestlake = articles.some(
          (a) => a.topics.includes("westlake") && NOW.getTime() - Date.parse(a.publishedAt) <= FEED_CONFIG.westlakeRecentHours * HOUR,
        );
        if (recentWestlake) expect(stream.slice(0, 5).some((i) => i.cluster.topics.includes("westlake"))).toBe(true);
        // While Westlake stories remain in a phase, the gap between them stays near 8 (one deferral for outlet clashes).
        const fresh = stream.filter((i) => !isStale(i));
        const positions = fresh.flatMap((i, k) => (i.cluster.topics.includes("westlake") ? [k] : []));
        for (let k = 1; k < positions.length; k++) {
          expect(positions[k]! - positions[k - 1]!).toBeLessThanOrEqual(FEED_CONFIG.westlakeEvery + 1);
        }
      }),
    );
  });

  it("mixes in UT sports about 1 in 6 while any remain (property)", () => {
    fc.assert(
      fc.property(arbArticles, (articles) => {
        const fresh = streamOf(articles).filter((i) => !isStale(i));
        const positions = fresh.flatMap((i, k) => (i.cluster.topics.includes("texas-athletics") ? [k] : []));
        if (positions.length === 0) return;
        expect(positions[0]!).toBeLessThanOrEqual(FEED_CONFIG.athleticsEvery + 2);
        for (let k = 1; k < positions.length; k++) {
          expect(positions[k]! - positions[k - 1]!).toBeLessThanOrEqual(FEED_CONFIG.athleticsEvery + 2);
        }
      }),
    );
  });

  it("matches naive O(N^2) MMR + quota ordering identically across fresh and stale phases (property)", () => {
    const naiveOrder = (articles: Article[], topic?: TopicId): string[] => {
      const context = rankContext({
        now: NOW,
        articles,
        team: { players: [], coaches: [], opponents: [] },
        schedule: [],
        feedWeights: new Map([["f", 0.6]]),
      });
      const ranked = rankClusters(buildClusters(articles), context, topic);
      const c = FEED_CONFIG;
      const candidates = ranked
        .filter((r) => !topic || r.cluster.articles.some((a) => a.topics.includes(topic)))
        .map((r, rank) => {
          const article = displayLead(r.cluster, topic);
          const westlake = r.cluster.topics.includes("westlake");
          return {
            id: r.cluster.id,
            score: r.score,
            newestAt: r.cluster.newestAt,
            outlet: outletKey(article.source),
            tokens: titleTokens(article.title),
            westlake,
            recentWestlake: westlake && NOW.getTime() - r.cluster.newestAt <= c.westlakeRecentHours * HOUR,
            athletics: r.cluster.topics.includes("texas-athletics"),
            rank,
          };
        });
      const staleCutoff = NOW.getTime() - c.staleAfterHours * HOUR;
      const fresh = candidates.filter((x) => x.newestAt >= staleCutoff);
      const stale = candidates.filter((x) => x.newestAt < staleCutoff);
      const state: { prevOutlet?: string; placed: typeof candidates } = { placed: [] };
      const runPhase = (phase: typeof candidates, quotas: boolean) => {
        const remaining = [...phase];
        const out: string[] = [];
        const maxScore = Math.max(1e-9, ...phase.map((x) => x.score));
        const sinceLast = (pred: (x: (typeof candidates)[number]) => boolean) => {
          for (let k = state.placed.length - 1; k >= 0; k--) if (pred(state.placed[k]!)) return state.placed.length - 1 - k;
          return state.placed.length;
        };
        while (remaining.length > 0) {
          const other = remaining.filter((x) => x.outlet !== state.prevOutlet);
          const allowed = other.length > 0 ? other : remaining;
          let pool: typeof candidates | undefined;
          if (quotas) {
            const pos = state.placed.length;
            const wPlaced = state.placed.some((x) => x.westlake);
            const recentW = allowed.filter((x) => x.recentWestlake);
            const anyW = allowed.filter((x) => x.westlake);
            const ath = allowed.filter((x) => x.athletics);
            if (!wPlaced && pos >= 2 && pos < c.westlakeTopSlots && recentW.length > 0) pool = recentW;
            else if (anyW.length > 0 && sinceLast((x) => x.westlake) >= c.westlakeEvery - 1) pool = anyW;
            else if (ath.length > 0 && sinceLast((x) => x.athletics) >= c.athleticsEvery - 1) pool = ath;
          }
          const recentStart = Math.max(0, state.placed.length - c.diversityLookback);
          const value = (x: (typeof candidates)[number]) => {
            let maxSim = 0;
            for (let k = recentStart; k < state.placed.length; k++) {
              const sim = sortedJaccard(x.tokens, state.placed[k]!.tokens);
              if (sim > maxSim) maxSim = sim;
            }
            return x.score / maxScore - c.diversityWeight * maxSim;
          };
          const choices = pool ?? allowed;
          let best = choices[0]!;
          let bestVal = value(best);
          for (let i = 1; i < choices.length; i++) {
            const x = choices[i]!;
            const val = value(x);
            if (val > bestVal || (val === bestVal && x.rank < best.rank)) {
              best = x;
              bestVal = val;
            }
          }
          remaining.splice(remaining.indexOf(best), 1);
          out.push(best.id);
          state.placed.push(best);
          state.prevOutlet = best.outlet;
        }
        return out;
      };
      return [...runPhase(fresh, !topic), ...runPhase(stale, !topic)];
    };

    fc.assert(
      fc.property(arbArticles, fc.constantFrom<TopicId | undefined>(undefined, "texas-football", "westlake"), (articles, topic) => {
        expect(streamOf(articles, topic).map((i) => i.cluster.id)).toEqual(naiveOrder(articles, topic));
      }),
    );
  });
});

describe("paginate", () => {
  it("covers every item exactly once, in order, in pages of the given size (property)", () => {
    fc.assert(
      fc.property(fc.array(fc.integer(), { maxLength: 200 }), fc.integer({ min: 1, max: 30 }), (items, size) => {
        const pages = paginate(items, size);
        expect(pages.flatMap((p) => p.items)).toEqual(items);
        expect(pages.map((p) => p.number)).toEqual(pages.map((_, i) => i + 1));
        for (const page of pages.slice(0, -1)) expect(page.items).toHaveLength(size);
        expect(pages.at(-1)!.items.length).toBeLessThanOrEqual(size);
      }),
    );
  });

  it("returns one empty page for an empty stream", () => {
    expect(paginate([], 20)).toEqual([{ number: 1, items: [] }]);
  });
});

describe("streamUrls", () => {
  it("names full pages and fragments", () => {
    expect(streamUrls(undefined, 1)).toEqual({ page: "/", fragment: "/feed/all/1/" });
    expect(streamUrls("westlake", 3)).toEqual({ page: "/westlake/page/3/", fragment: "/feed/westlake/3/" });
  });
});
