import { describe, expect, it, vi } from "vitest";
import { fetchSource } from "../lib/sources";
import type { PoliteClient } from "../lib/sources/polite";
import { DISCOVERY_SOURCES, PERMISSION_REQUIRED_SOURCES } from "./discovery";
import { discoveryFeed, FEEDS, pollIntervalMs } from "./feeds";

describe("FEEDS", () => {
  it("has unique ids, https endpoints, topics and a ranking weight for every source", () => {
    expect(new Set(FEEDS.map((f) => f.id)).size).toBe(FEEDS.length);
    for (const feed of FEEDS) {
      expect(feed.url.startsWith("https://"), feed.id).toBe(true);
      expect(feed.homepage.startsWith("https://"), feed.id).toBe(true);
      expect(feed.topics.length > 0, feed.id).toBe(!feed.peopleOnly);
      expect(feed.weight, feed.id).toBeGreaterThan(0);
      expect(feed.weight, feed.id).toBeLessThanOrEqual(1);
      expect(feed.termsNote, feed.id).not.toBe("");
    }
  });

  it("reads only the newest items of podcast feeds and shows Yahoo's original publisher", () => {
    for (const feed of FEEDS.filter((f) => f.kind === "podcast")) {
      expect(feed.source, feed.id).toMatchObject({ kind: "rss", maxItems: 20 });
    }
    for (const feed of FEEDS.filter((f) => f.id.startsWith("yahoo-"))) {
      expect(feed.source, feed.id).toMatchObject({ kind: "rss", itemSource: true });
    }
  });

  it("includes the enabled crawl sources and never a source whose terms require permission", () => {
    const ids = new Set(FEEDS.map((f) => f.id));
    for (const source of DISCOVERY_SOURCES) expect(ids.has(source.id), source.id).toBe(source.enabled);
    expect(PERMISSION_REQUIRED_SOURCES.length).toBeGreaterThan(0);
    for (const source of PERMISSION_REQUIRED_SOURCES) {
      expect(source.enabled, source.id).toBe(false);
      expect(ids.has(source.id), source.id).toBe(false);
    }
  });

  it("never fetches article pages from a publisher whose terms keep its crawl source disabled", () => {
    const barred = new Set(PERMISSION_REQUIRED_SOURCES.map((s) => new URL(s.homepage).host));
    const feeds = FEEDS.filter((f) => f.kind === "article" && barred.has(new URL(f.homepage).host));
    expect(feeds.length).toBeGreaterThan(0);
    for (const feed of feeds) expect(feed.articleMeta ?? "allowed", feed.id).not.toBe("allowed");
  });

  it("refuses to turn a disabled source into a feed, so the crawler can never fetch it", async () => {
    const get = vi.fn();
    const client = { get } as unknown as PoliteClient;
    for (const source of PERMISSION_REQUIRED_SOURCES) {
      expect(() => discoveryFeed(source)).toThrow(/permission/);
    }
    // Enabling one by hand is the only way to fetch it.
    const feed = discoveryFeed({ ...PERMISSION_REQUIRED_SOURCES[0]!, enabled: true });
    await fetchSource(feed, { client }).catch(() => undefined);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("stores only headline, link and date for Sportskeeda, per its terms", () => {
    const sportskeeda = FEEDS.find((f) => f.id === "sportskeeda-news")!;
    expect(sportskeeda.headlineOnly).toBe(true);
    expect(sportskeeda.articleMeta).not.toBe("allowed");
  });

  it("assigns poll intervals only to backfill/secondary feeds and podcasts, keeping breaking news every run", () => {
    expect(pollIntervalMs(FEEDS.find((f) => f.id === "texaslonghorns-football")!)).toBe(0);
    expect(pollIntervalMs(FEEDS.find((f) => f.id === "texaslonghorns-all")!)).toBe(0);
    expect(pollIntervalMs(FEEDS.find((f) => f.id === "ouraustin-news")!)).toBe(0);
    expect(pollIntervalMs(FEEDS.find((f) => f.id === "ouraustin-stories")!)).toBeGreaterThan(0);
    expect(pollIntervalMs(FEEDS.find((f) => f.id === "texaslonghorns-baseball")!)).toBeGreaterThan(0);
    for (const pod of FEEDS.filter((f) => f.kind === "podcast")) {
      expect(pollIntervalMs(pod), pod.id).toBeGreaterThan(0);
    }
  });
});
