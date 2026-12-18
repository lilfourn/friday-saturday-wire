import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { dedupeHeadlines } from "./select";
import { normalizeTitle } from "./text";
import type { Article, TopicId } from "./types";

function a(id: string, publishedAt: string, topics: TopicId[], title = id): Article {
  return { id, title, url: `https://example.com/${id}`, source: "S", kind: "article", publishedAt, topics, feedId: "f" };
}

describe("dedupeHeadlines", () => {
  const DAY = 24 * 60 * 60 * 1000;

  it("keeps the earliest copy of a headline within three days", () => {
    const copy = a("copy", "2026-12-15T00:00:00Z", ["texas-football"], "texas football WINS");
    const original = a("original", "2026-12-14T00:00:00Z", ["texas-football"], "Texas football wins!");
    expect(dedupeHeadlines([copy, original]).map((x) => x.id)).toEqual(["original"]);
  });

  it("keeps recurring headlines further apart", () => {
    const week2 = a("w2", "2026-12-08T00:00:00Z", ["texas-football"], "Mailbag");
    const week1 = a("w1", "2026-12-01T00:00:00Z", ["texas-football"], "Mailbag");
    expect(dedupeHeadlines([week2, week1]).map((x) => x.id)).toEqual(["w2", "w1"]);
  });

  it("returns an ordered subset with no same-headline pair inside the window, and is idempotent", () => {
    const base = Date.parse("2026-12-16T00:00:00Z");
    const item = fc
      .record({ n: fc.integer({ min: 0, max: 1000 }), title: fc.constantFrom("A b", "a, B!", "C", "d"), hours: fc.integer({ min: 0, max: 24 * 20 }) })
      .map(({ n, title, hours }) => a(`i${n}`, new Date(base - hours * 3_600_000).toISOString(), ["westlake"], title));
    fc.assert(
      fc.property(fc.uniqueArray(item, { selector: (x) => x.id, maxLength: 30 }), (items) => {
        const newestFirst = [...items].sort((x, y) => y.publishedAt.localeCompare(x.publishedAt) || x.id.localeCompare(y.id));
        const out = dedupeHeadlines(newestFirst);
        expect(out).toEqual(newestFirst.filter((x) => out.includes(x)));
        expect(dedupeHeadlines(out)).toEqual(out);
        for (const x of out) {
          for (const y of out) {
            if (x === y || normalizeTitle(x.title) !== normalizeTitle(y.title)) continue;
            expect(Math.abs(Date.parse(x.publishedAt) - Date.parse(y.publishedAt))).toBeGreaterThan(3 * DAY);
          }
        }
      }),
    );
  });
});
