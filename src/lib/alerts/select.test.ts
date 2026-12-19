import { describe, expect, it } from "vitest";
import type { Article } from "../types";
import { ALERT_CONFIG, newsAlert, newsBlocked, newsCandidates, parseAlerts, pruneAlerts, scoreAlerts, scoreBody, scoreHeadline } from "./select";
import type { Alert } from "./types";

const HOUR = 60 * 60 * 1000;
// 2 p.m. Central on Dec. 19, 2026.
const NOW = new Date("2026-12-19T20:00:00Z");
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR).toISOString();

function article(id: string, source: string, hoursAgo: number, extra: Partial<Article> = {}): Article {
  return {
    id,
    title: `Headline ${id}`,
    url: `https://example.com/${id}`,
    source,
    sourceHomepage: "https://example.com/",
    kind: "article",
    publishedAt: ago(hoursAgo),
    topics: ["texas-football"],
    feedId: "f",
    clusterId: "c1",
    ...extra,
  } as Article;
}

function stored(partial: Partial<Alert>): Alert {
  return { id: "x", kind: "news", title: "T", body: "B", topic: "texas-football", createdAt: ago(5), articleIds: [], ...partial };
}

describe("scoreHeadline", () => {
  it("puts the winner first", () => {
    expect(scoreHeadline("Texas", "Boise State", "W 38-17")).toBe("Texas beats Boise State 38-17");
    expect(scoreHeadline("Texas", "Georgia", "L 17-34")).toBe("Georgia beats Texas 34-17");
    expect(scoreHeadline("Westlake", "Lake Travis", "T 21-21")).toBe("Westlake ties Lake Travis 21-21");
  });

  it("rejects results it can't read", () => {
    expect(scoreHeadline("Texas", "Boise State", "Postponed")).toBeUndefined();
  });

  it("notes overtime and the event in the body", () => {
    expect(scoreBody("W 30-27 (2OT)", "CFP First Round")).toBe("Final (2OT) · CFP First Round");
    expect(scoreBody("W 30-27")).toBe("Final");
  });
});

describe("scoreAlerts", () => {
  const game = { date: "2026-12-19", kickoff: ago(4), opponent: "Boise State", location: "H" as const, result: "W 38-17", event: "CFP First Round" };

  it("alerts a game that just went final, once", () => {
    const [alert] = scoreAlerts({ texas: [game], westlake: [] }, [], NOW);
    expect(alert).toMatchObject({ id: "texas-2026-12-19", kind: "score", title: "Texas beats Boise State 38-17", body: "Final · CFP First Round" });
    expect(scoreAlerts({ texas: [game], westlake: [] }, [alert!], NOW)).toEqual([]);
  });

  it("skips games without a result or long finished", () => {
    const { result: _, ...upcoming } = game;
    expect(scoreAlerts({ texas: [upcoming], westlake: [] }, [], NOW)).toEqual([]);
    expect(scoreAlerts({ texas: [{ ...game, kickoff: ago(ALERT_CONFIG.scoreWindowHours + 1) }], westlake: [] }, [], NOW)).toEqual([]);
  });

  it("uses the game day for Westlake, which has no kickoff time", () => {
    const westlake = [{ date: "2026-12-18", opponent: "Lake Travis", location: "H" as const, result: "W 28-14" }];
    expect(scoreAlerts({ texas: [], westlake }, [], NOW)[0]).toMatchObject({ id: "westlake-2026-12-18", topic: "westlake" });
    expect(scoreAlerts({ texas: [], westlake: [{ ...westlake[0]!, date: "2026-12-16" }] }, [], NOW)).toEqual([]);
  });
});

describe("newsBlocked", () => {
  it("allows a news alert in the daytime with room left", () => {
    expect(newsBlocked([], NOW)).toBeUndefined();
  });

  it("holds news overnight in Austin", () => {
    expect(newsBlocked([], new Date("2026-12-20T05:00:00Z"))).toBe("quiet hours"); // 11 p.m. CT
    expect(newsBlocked([], new Date("2026-12-20T12:30:00Z"))).toBe("quiet hours"); // 6:30 a.m. CT
    expect(newsBlocked([], new Date("2026-12-20T13:00:00Z"))).toBeUndefined(); // 7 a.m. CT
  });

  it("caps news alerts per day and spaces them out; scores don't count", () => {
    expect(newsBlocked([stored({ createdAt: ago(1) })], NOW)).toBe("last news alert was too recent");
    expect(newsBlocked([stored({ kind: "score", createdAt: ago(0.5) })], NOW)).toBeUndefined();
    const today = [stored({ createdAt: ago(3) }), stored({ createdAt: ago(4) }), stored({ createdAt: ago(5) })];
    expect(newsBlocked(today, NOW)).toMatch(/already 3/);
  });
});

describe("newsCandidates", () => {
  const big = [article("a1", "Outlet A", 2), article("a2", "Outlet B", 1), article("a3", "Outlet C", 0.5)];

  it("offers a fresh story with enough outlets", () => {
    const [candidate] = newsCandidates(big, [], NOW);
    expect(candidate?.cluster.id).toBe("c1");
    expect(candidate?.topic).toBe("texas-football");
    expect(newsAlert(candidate!, "Headline", NOW)).toMatchObject({ id: "c1", body: "Longhorns football", articleIds: ["a1", "a2", "a3"] });
  });

  it("needs three outlets for Texas and two for Westlake", () => {
    expect(newsCandidates(big.slice(0, 2), [], NOW)).toEqual([]);
    const westlake = big.slice(0, 2).map((a) => ({ ...a, topics: ["westlake" as const] }));
    expect(newsCandidates(westlake, [], NOW)[0]?.topic).toBe("westlake");
  });

  it("skips stale stories, audio-only stories and people-only articles", () => {
    expect(newsCandidates(big.map((a) => ({ ...a, publishedAt: ago(ALERT_CONFIG.maxNewestAgeHours + 1) })), [], NOW)).toEqual([]);
    expect(newsCandidates(big.map((a) => ({ ...a, kind: "podcast" as const })), [], NOW)).toEqual([]);
    expect(newsCandidates(big.map((a) => ({ ...a, topics: [] })), [], NOW)).toEqual([]);
  });

  it("never alerts a story twice, even after it gains outlets or a new cluster id", () => {
    const sent = stored({ articleIds: ["a1"], clusterId: "old" });
    expect(newsCandidates([...big, article("a4", "Outlet D", 0.2)], [sent], NOW)).toEqual([]);
  });
});

describe("store", () => {
  it("drops old alerts and sorts newest first", () => {
    const alerts = [stored({ id: "old", createdAt: ago(24 * 31) }), stored({ id: "b", createdAt: ago(2) }), stored({ id: "a", createdAt: ago(1) })];
    expect(pruneAlerts(alerts, NOW).map((a) => a.id)).toEqual(["a", "b"]);
  });

  it("ignores malformed entries and unsafe ids", () => {
    expect(parseAlerts([stored({ id: "ok-1" }), { id: "../x", title: "t", createdAt: "" }, null, 3]).map((a) => a.id)).toEqual(["ok-1"]);
    expect(parseAlerts({})).toEqual([]);
  });
});
