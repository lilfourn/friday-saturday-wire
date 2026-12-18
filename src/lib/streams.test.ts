import { describe, expect, it } from "vitest";
import { slugFor, stream, STREAM_KEYS, streamPages, trending, upcomingGame } from "./streams";

describe("streams", () => {
  it("memoizes stream, streamPages, trending, and upcomingGame per key", () => {
    for (const key of STREAM_KEYS) {
      expect(stream(key)).toBe(stream(key));
      expect(streamPages(key)).toBe(streamPages(key));
      expect(trending(key)).toBe(trending(key));
      expect(upcomingGame(key)).toBe(upcomingGame(key));
    }
    expect(trending("all", 3)).toBe(trending("all", 3));
    expect(trending("all", 3).length).toBeLessThanOrEqual(3);
  });

  it("scopes topic streams and trending items to articles in that topic", () => {
    for (const key of STREAM_KEYS) {
      if (key === "all") continue;
      expect(stream(key).every((item) => item.article.topics.includes(key))).toBe(true);
      expect(trending(key).every((item) => item.lead.topics.includes(key))).toBe(true);
    }
  });

  it("builds consistent pagination links and fragments across every stream", () => {
    for (const key of STREAM_KEYS) {
      const pages = streamPages(key);
      expect(pages.length).toBeGreaterThanOrEqual(1);
      expect(pages[0]!.number).toBe(1);
      expect(pages[0]!.prev).toBeUndefined();
      expect(pages.at(-1)!.next).toBeUndefined();
      expect(pages.at(-1)!.nextFragment).toBeUndefined();
      if (pages.length > 1) {
        expect(pages[0]!.nextFragment).toBe(`/feed/${slugFor(key) ?? "all"}/2/`);
        expect(pages[1]!.prev).toBe(slugFor(key) ? `/${slugFor(key)}/` : "/");
      }
      expect(pages.flatMap((p) => p.items)).toHaveLength(stream(key).length);
    }
  });

  it("returns undefined upcomingGame for texas-athletics", () => {
    expect(upcomingGame("texas-athletics")).toBeUndefined();
  });
});
