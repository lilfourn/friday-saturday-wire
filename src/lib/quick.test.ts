import { describe, expect, it } from "vitest";
import { FEED_CONFIG } from "./feed";
import { QUICK_CONFIG, quickArticle, quickItems, quickPages, quickUrls } from "./quick";
import { BUILD_TIME, STREAM_KEYS, stream } from "./streams";
import { summaryFor } from "./summarize/load";

describe("quick decks", () => {
  it("follow the ranked stream from its top, between minStories and maxStories long", () => {
    for (const key of STREAM_KEYS) {
      const items = quickItems(key);
      const all = stream(key);
      expect(items).toEqual(all.slice(0, items.length));
      expect(items.length).toBeLessThanOrEqual(QUICK_CONFIG.maxStories);
      expect(items.length).toBeGreaterThanOrEqual(Math.min(QUICK_CONFIG.minStories, all.length));
    }
  });

  it("include an older story only to reach minStories", () => {
    const cutoff = BUILD_TIME.getTime() - FEED_CONFIG.staleAfterHours * 60 * 60 * 1000;
    for (const key of STREAM_KEYS) {
      const items = quickItems(key);
      if (items.length > QUICK_CONFIG.minStories) {
        expect(items.every((item) => item.cluster.newestAt >= cutoff)).toBe(true);
      }
    }
  });

  it("page every story once, numbered across the deck, with next links until the last page", () => {
    for (const key of STREAM_KEYS) {
      const pages = quickPages(key);
      const cards = pages.flatMap((p) => p.cards);
      expect(cards.map((c) => c.index)).toEqual(cards.map((_, i) => i));
      expect(new Set(cards.map((c) => c.id)).size).toBe(cards.length);
      expect(pages.every((p) => p.total === cards.length)).toBe(true);
      pages.forEach((page, i) => {
        if (i < pages.length - 1) expect(page.next).toEqual(quickUrls(key, page.number + 1));
        else expect(page.next).toBeUndefined();
      });
    }
  });

  it("show a summary only beside the article it was written from", () => {
    for (const key of STREAM_KEYS) {
      for (const card of quickPages(key).flatMap((p) => p.cards)) {
        expect(card.summary).toEqual(summaryFor(card.article));
        expect(card.also.some((a) => a.source === card.article.source)).toBe(false);
      }
    }
  });

  it("returns memoized pages and keeps quickArticle fallback deterministic", () => {
    for (const key of STREAM_KEYS) {
      expect(quickPages(key)).toBe(quickPages(key));
      for (const item of quickItems(key)) {
        const topic = key === "all" ? undefined : key;
        const picked = quickArticle(item, topic);
        expect(picked.summary).toEqual(summaryFor(picked.article));
        if (topic) expect(picked.article.topics.includes(topic)).toBe(true);
      }
    }
  });
});

describe("quickUrls", () => {
  it("puts full pages under /quick/ and fragments under /feed/quick/", () => {
    expect(quickUrls("all", 1)).toEqual({ page: "/quick/", fragment: "/feed/quick/all/1/" });
    expect(quickUrls("westlake", 3)).toEqual({ page: "/quick/westlake/page/3/", fragment: "/feed/quick/westlake/3/" });
  });
});
