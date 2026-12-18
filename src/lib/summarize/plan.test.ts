import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { TopicId } from "../types";
import { entryFor, parseCache, planRun, serializeCache } from "./plan";
import type { SummarizableArticle, SummaryCache, SummaryEntry } from "./types";

const NOW = new Date("2026-12-16T18:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const MODEL = "test/model";

function art(id: string, hoursAgo: number, overrides: Partial<SummarizableArticle> = {}): SummarizableArticle {
  return {
    id,
    title: `Headline ${id}`,
    url: `https://example.com/${id}`,
    source: `Outlet ${id}`,
    kind: "article",
    publishedAt: new Date(NOW.getTime() - hoursAgo * HOUR).toISOString(),
    snippet: `Snippet for ${id}.`,
    topics: ["texas-football"] as TopicId[],
    feedId: "f",
    ...overrides,
  };
}

function entry(overrides: Partial<SummaryEntry> = {}): SummaryEntry {
  return { summary: "Old summary.", model: MODEL, inputHash: "stale", createdAt: NOW.toISOString(), sources: ["X"], ...overrides };
}

/** Plans, then stores a summary for every job, as a run with a working key would. */
function runOnce(articles: SummarizableArticle[], cache: SummaryCache, now = NOW, maxPerRun = 40): SummaryCache {
  const plan = planRun(articles, cache, { now, model: MODEL, maxPerRun });
  const next = { ...plan.cache };
  for (const job of plan.jobs) next[job.article.id] = entryFor(job, { kind: "summary", text: `Summary ${job.article.id}.` }, MODEL, now);
  return next;
}

describe("planRun", () => {
  it("summarizes recent articles and skips those older than seven days", () => {
    const plan = planRun([art("new", 1), art("old", 24 * 7 + 1)], {}, { now: NOW, model: MODEL, maxPerRun: 40 });
    expect(plan.jobs.map((j) => j.article.id)).toEqual(["new"]);
  });

  it("skips videos, podcasts, discussions, headline-only items and syndicated copies", () => {
    const articles = [
      art("video", 1, { kind: "video" }),
      art("thread", 1, { kind: "discussion" }),
      art("bare", 1, { snippet: undefined }),
      art("copy", 1, { title: "Same story" }),
      art("orig", 2, { title: "Same story" }),
    ];
    const plan = planRun(articles, {}, { now: NOW, model: MODEL, maxPerRun: 40 });
    expect(plan.jobs.map((j) => j.article.id)).toEqual(["orig"]);
    expect(plan.stats.thin).toBe(1);
  });

  it("does nothing on a second run with the same inputs", () => {
    const articles = [art("a", 1), art("b", 2)];
    const first = runOnce(articles, {});
    expect(Object.keys(first).sort()).toEqual(["a", "b"]);
    const second = planRun(articles, first, { now: new Date(NOW.getTime() + 24 * HOUR), model: MODEL, maxPerRun: 40 });
    expect(second.jobs).toEqual([]);
    expect(second.stats.cached).toBe(2);
    expect(serializeCache(second.cache)).toBe(serializeCache(first));
  });

  it("rewrites a story when another outlet joins, but at most once per six hours", () => {
    const main = art("a", 10, { clusterId: "c" });
    const first = runOnce([main], {});
    const mate = art("b", 1, { clusterId: "c", source: "KVUE" });

    // Only the displayed lead ("a") is a candidate; hidden cluster mate ("b") is not queued.
    const soon = planRun([main, mate], first, { now: new Date(NOW.getTime() + 5 * HOUR), model: MODEL, maxPerRun: 40 });
    expect(soon.jobs).toEqual([]);
    expect(soon.stats.deferred).toBe(1);

    const later = planRun([main, mate], first, { now: new Date(NOW.getTime() + 6 * HOUR), model: MODEL, maxPerRun: 40 });
    expect(later.jobs.map((j) => j.article.id)).toEqual(["a"]);
    expect(later.jobs[0]!.sources).toEqual(["Outlet a", "KVUE"]);
  });

  it("queues only displayed cluster leads across all and topic views, skipping hidden mates", () => {
    const articles = [
      art("fb-lead", 10, { clusterId: "c1", topics: ["texas-football"] }),
      art("fb-mate", 2, { clusterId: "c1", source: "KVUE", topics: ["texas-football"] }),
      art("ath-lead", 1, { clusterId: "c1", source: "ESPN", topics: ["texas-athletics"] }),
      art("pod-early", 12, { clusterId: "c2", kind: "podcast" }),
      art("written-lead", 4, { clusterId: "c2", source: "KXAN" }),
      art("written-mate", 1, { clusterId: "c2", source: "KVUE" }),
    ];
    const plan = planRun(articles, {}, { now: NOW, model: MODEL, maxPerRun: 40 });
    expect(plan.jobs.map((j) => j.article.id).sort()).toEqual(["ath-lead", "fb-lead", "written-lead"]);
  });

  it("caps a run, taking stories several outlets cover first, then the newest", () => {
    const articles = [
      art("newest", 1),
      art("newer", 2),
      art("trend-old", 30, { clusterId: "t" }),
      art("trend-mate", 29, { clusterId: "t", source: "Other" }),
      art("older", 3),
    ];
    const plan = planRun(articles, {}, { now: NOW, model: MODEL, maxPerRun: 3 });
    expect(plan.jobs.map((j) => j.article.id)).toEqual(["trend-old", "newest", "newer"]);
    expect(plan.stats.overBudget).toBe(1);
    expect(planRun(articles, {}, { now: NOW, model: MODEL, maxPerRun: 0 }).jobs).toEqual([]);
  });

  it("works through a backlog over several capped runs without repeating work", () => {
    const articles = Array.from({ length: 7 }, (_, i) => art(`a${i}`, i + 1));
    let cache: SummaryCache = {};
    const done: string[] = [];
    for (let run = 0; run < 4; run++) {
      const plan = planRun(articles, cache, { now: NOW, model: MODEL, maxPerRun: 3 });
      done.push(...plan.jobs.map((j) => j.article.id));
      cache = runOnce(articles, cache, NOW, 3);
    }
    expect(done.sort()).toEqual(articles.map((a) => a.id).sort());
  });

  it("prunes entries for articles no longer stored", () => {
    const cache = { gone: entry(), a: entry({ createdAt: new Date(NOW.getTime() - HOUR).toISOString() }) };
    const plan = planRun([art("a", 1)], cache, { now: NOW, model: MODEL, maxPerRun: 40 });
    expect(Object.keys(plan.cache)).toEqual(["a"]);
    expect(plan.stats.removed).toBe(1);
  });

  it("keeps summaries of stored articles past the seven-day window without rewriting them", () => {
    const old = art("old", 24 * 20);
    const plan = planRun([old], { old: entry({ createdAt: "2026-11-01T00:00:00.000Z" }) }, { now: NOW, model: MODEL, maxPerRun: 40 });
    expect(plan.cache.old?.summary).toBe("Old summary.");
    expect(plan.jobs).toEqual([]);
  });

  it("drops an existing high-school summary once the story looks sensitive, and never sends it", () => {
    const main = art("w", 1, { topics: ["westlake"], clusterId: "c" });
    const cache = runOnce([main], {});
    expect(cache.w?.summary).toBeTruthy();
    const mate = art("m", 1, { topics: ["westlake"], clusterId: "c", snippet: "The player was hospitalized after the game." });
    const plan = planRun([main, mate], cache, { now: new Date(NOW.getTime() + 7 * HOUR), model: MODEL, maxPerRun: 40 });
    expect(plan.cache.w).toBeUndefined();
    expect(plan.jobs).toEqual([]);
    expect(plan.stats.unsafe).toBe(1);
  });

  it("withholds sensitive coverage on both leads of a mixed Westlake and college cluster", () => {
    const school = art("w", 2, { topics: ["westlake"], clusterId: "w" });
    const college = art("ut", 1, { clusterId: "w", snippet: "The quarterback returned from injury." });
    const cache = { w: entry(), ut: entry({ summary: college.snippet! }) };
    const plan = planRun([college, school], cache, { now: NOW, model: MODEL, maxPerRun: 40 });
    expect(plan.cache).toEqual({});
    expect(plan.jobs).toEqual([]);
    expect(plan.stats.unsafe).toBe(2);
  });

  it("stores skips and rejections as null so they aren't retried until the inputs change", () => {
    const articles = [art("a", 1)];
    const plan = planRun(articles, {}, { now: NOW, model: MODEL, maxPerRun: 40 });
    const job = plan.jobs[0]!;
    const cache = { a: entryFor(job, { kind: "rejected", reason: "x", text: "y" }, MODEL, NOW) };
    expect(cache.a.summary).toBeNull();
    expect(planRun(articles, cache, { now: new Date(NOW.getTime() + 48 * HOUR), model: MODEL, maxPerRun: 40 }).jobs).toEqual([]);
  });

  it("lazily attaches transient material for thin stories, selected jobs, and high-school minor-safety checks", () => {
    const thinRescued = art("thin", 1, { snippet: undefined });
    const hsOld = art("hs-old", 24 * 10, { topics: ["westlake"], snippet: "Clean summary." });
    const cachedNormal = art("cached", 2);
    const initial = runOnce([cachedNormal], {});
    const materials = {
      thin: { feedContent: "<p>Detailed game breakdown from the publisher feed.</p>" },
      "hs-old": { feedContent: "<p>Student was suspended after practice.</p>" },
      cached: { feedContent: "<p>Huge feed body not needed for cached entry.</p>" },
    };
    const plan = planRun(
      [thinRescued, hsOld, cachedNormal],
      { ...initial, "hs-old": entry({ createdAt: new Date(NOW.getTime() - 24 * 9 * HOUR).toISOString() }) },
      { now: NOW, model: MODEL, maxPerRun: 40, materials },
    );
    expect(plan.jobs.map((j) => j.article.id)).toEqual(["thin"]);
    expect(plan.jobs[0]!.input.main.feedContent).toBe("Detailed game breakdown from the publisher feed.");
    expect(plan.cache["hs-old"]).toBeUndefined();
    expect(plan.cache.cached).toBeDefined();
    expect(plan.stats.cached).toBe(1);
    expect(plan.stats.thin).toBe(0);
  });
});

describe("serializeCache", () => {
  const hex16 = fc.string({ unit: fc.constantFrom(..."0123456789abcdef"), minLength: 16, maxLength: 16 });
  const entryArb = fc.record({
    summary: fc.option(fc.string(), { nil: null }),
    model: fc.string(),
    inputHash: hex16,
    createdAt: fc.date({ noInvalidDate: true }).map((d) => d.toISOString()),
    sources: fc.array(fc.string(), { maxLength: 3 }),
  });
  const cacheArb = fc.dictionary(hex16, entryArb);

  it("writes the same bytes whatever the key order, and round-trips through parseCache", () => {
    fc.assert(
      fc.property(cacheArb, (cache) => {
        const text = serializeCache(cache);
        const reversed = Object.fromEntries(Object.entries(cache).reverse());
        expect(serializeCache(reversed)).toBe(text);
        expect(serializeCache(parseCache(JSON.parse(text)))).toBe(text);
        const ids = Object.keys(JSON.parse(text) as object);
        expect(ids).toEqual([...ids].sort());
      }),
    );
  });

  it("drops malformed entries when parsing", () => {
    expect(parseCache({ a: { summary: 3 }, b: entry() })).toEqual({ b: entry() });
    expect(parseCache([])).toEqual({});
    expect(parseCache(null)).toEqual({});
  });
});
