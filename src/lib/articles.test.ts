import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { mergeArticles, serializeArticles, toArticle } from "./articles";
import { buildEntityIndex } from "./entities";
import type { Article, Feed, RawItem } from "./types";
import { articleId } from "./url";

const NOW = new Date("2026-12-16T21:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const FEED: Feed = {
  id: "local",
  name: "Local News",
  url: "https://local.example.com/feed",
  homepage: "https://local.example.com/",
  source: { kind: "rss" },
  kind: "article",
  topics: ["texas-football", "texas-athletics", "westlake"],
  needsFilter: true,
  scope: "broad",
  hasImages: true,
  weight: 0.5,
  termsNote: "test",
  termsCheckedAt: "2026-12-16",
};

function item(overrides: Partial<RawItem> = {}): RawItem {
  return {
    title: "Texas football hosts Boise State in the playoff",
    url: "https://local.example.com/story-1?utm_source=rss",
    snippet: "<p>The Longhorns play Saturday. Kickoff is at 11.</p>",
    publishedAt: new Date("2026-12-16T15:00:00Z"),
    sourceName: "Local News",
    ...overrides,
  };
}

function article(overrides: Partial<Article> & { url: string }): Article {
  return {
    id: articleId(overrides.url),
    title: "Texas football story",
    source: "Local News",
    sourceHomepage: "https://local.example.com/",
    kind: "article",
    publishedAt: "2026-12-16T12:00:00.000Z",
    topics: ["texas-football"],
    feedId: "local",
    ...overrides,
  };
}

describe("toArticle", () => {
  it("builds a canonical, topic-tagged article with a one-sentence snippet", () => {
    expect(toArticle(FEED, item({ image: { url: "https://cdn.example.com/a.jpg" } }), NOW)).toEqual({
      id: articleId("https://local.example.com/story-1"),
      title: "Texas football hosts Boise State in the playoff",
      url: "https://local.example.com/story-1",
      source: "Local News",
      sourceHomepage: "https://local.example.com/",
      kind: "article",
      publishedAt: "2026-12-16T15:00:00.000Z",
      snippet: "The Longhorns play Saturday.",
      image: { url: "https://cdn.example.com/a.jpg" },
      topics: ["texas-football"],
      feedId: "local",
    });
  });

  it("drops off-topic items and unusable links", () => {
    expect(toArticle(FEED, item({ title: "Weather turns cold", snippet: "Bring a coat." }), NOW)).toBeNull();
    expect(toArticle(FEED, item({ url: "javascript:alert(1)" }), NOW)).toBeNull();
  });

  it("skips undated items and items dated more than an hour ahead", () => {
    expect(toArticle(FEED, item({ publishedAt: undefined }), NOW)).toBeNull();
    expect(toArticle(FEED, item({ publishedAt: new Date(NOW.getTime() + 2 * 3_600_000) }), NOW)).toBeNull();
    expect(toArticle(FEED, item({ publishedAt: new Date(NOW.getTime() + 10 * 60_000) }), NOW)?.publishedAt).toBe(
      new Date(NOW.getTime() + 10 * 60_000).toISOString(),
    );
  });
});

describe("mergeArticles", () => {
  const options = { now: NOW, feeds: [FEED] };

  it("keeps history and sorts newest first", () => {
    const old = article({ url: "https://local.example.com/old", title: "Older Texas football", publishedAt: "2026-12-10T00:00:00.000Z" });
    const fresh = article({ url: "https://local.example.com/new", title: "Newer Texas football", publishedAt: "2026-12-16T00:00:00.000Z" });
    expect(mergeArticles([old], [fresh], options).map((a) => a.url)).toEqual([fresh.url, old.url]);
  });

  it("dedupes by canonical URL, taking the feed's latest fields", () => {
    const stored = article({ url: "https://local.example.com/a", title: "Texas football: old headline", publishedAt: "2026-12-15T00:00:00.000Z" });
    const updated = { ...stored, title: "Texas football: new headline", publishedAt: "2026-12-16T00:00:00.000Z" };
    expect(mergeArticles([stored], [updated], options)).toEqual([{ ...updated, clusterId: updated.id }]);
  });

  it("keeps headline duplicates at different URLs; pages dedupe them", () => {
    const original = article({ url: "https://local.example.com/a", title: "Texas football wins!", publishedAt: "2026-12-14T00:00:00.000Z" });
    const copy = article({ url: "https://other.example.com/b", title: "texas football WINS", publishedAt: "2026-12-15T00:00:00.000Z" });
    expect(mergeArticles([original], [copy], options)).toHaveLength(2);
  });

  it("regression: reruns never resurrect or move items (fast-check counterexamples)", () => {
    const stored = article({ url: "https://local.example.com/9", title: "Texas football wins", publishedAt: "2026-12-16T20:00:00.000Z" });
    const incoming = [
      article({ url: "https://local.example.com/0", title: "Texas basketball wins", publishedAt: "2026-12-13T20:00:00.000Z" }),
      article({ url: "https://local.example.com/9", title: "Texas basketball wins", publishedAt: "2026-12-16T21:00:00.000Z" }),
    ];
    const once = mergeArticles([stored], incoming, options);
    expect(mergeArticles(once, incoming, options)).toEqual(once);
    const aged = article({ url: "https://local.example.com/old", title: "Texas football wins", publishedAt: "2026-10-17T20:00:00.000Z" });
    expect(mergeArticles(mergeArticles([aged], [aged], options), [aged], options)).toEqual([]);
  });

  it("drops items older than 60 days, from removed feeds, or removed on request", () => {
    const stale = article({ url: "https://local.example.com/stale", title: "Stale Texas football", publishedAt: new Date(NOW.getTime() - 61 * DAY).toISOString() });
    const orphan = article({ url: "https://gone.example.com/x", title: "Orphan Texas football", feedId: "gone" });
    const removed = article({ url: "https://local.example.com/removed", title: "Removed Texas football" });
    const kept = article({ url: "https://local.example.com/kept", title: "Kept Texas football" });
    const result = mergeArticles([stale, orphan, removed, kept], [], {
      ...options,
      removedUrls: ["https://local.example.com/removed?utm_source=email#top"],
    });
    expect(result.map((a) => a.url)).toEqual([kept.url]);
  });

  it("re-applies current topic rules to stored items", () => {
    const offTopic = article({ url: "https://local.example.com/off", title: "City council meets", topics: ["westlake"] });
    const retagged = article({ url: "https://local.example.com/re", title: "Westlake Chaps football advances", topics: ["texas-football"] });
    expect(mergeArticles([offTopic, retagged], [], options).map((a) => [a.url, a.topics])).toEqual([
      [retagged.url, ["westlake"]],
    ]);
  });

  it("caps the list", () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      article({ url: `https://local.example.com/${i}`, title: `Texas football item ${i}`, publishedAt: new Date(NOW.getTime() - i * 60_000).toISOString() }),
    );
    const result = mergeArticles(many, [], { ...options, limit: 5 });
    expect(result.map((a) => a.url)).toEqual(many.slice(0, 5).map((a) => a.url));
  });

  it("never lets Texas stories push Westlake stories out of the cap", () => {
    const texas = Array.from({ length: 8 }, (_, i) =>
      article({ url: `https://local.example.com/t${i}`, title: `Texas football item ${i}`, publishedAt: new Date(NOW.getTime() - i * 60_000).toISOString() }),
    );
    const westlake = article({ url: "https://local.example.com/w", title: "Westlake Chaps football advances", publishedAt: new Date(NOW.getTime() - 40 * DAY).toISOString() });
    const expired = article({ url: "https://local.example.com/w-old", title: "Westlake Chaps football opens", publishedAt: new Date(NOW.getTime() - 61 * DAY).toISOString() });
    const result = mergeArticles([...texas, westlake, expired], [], { ...options, limit: 5 });
    expect(result.map((a) => a.url)).toEqual([...texas.slice(0, 5), westlake].map((a) => a.url));
  });

  it("is idempotent and deterministic, so unchanged runs produce no diff", () => {
    const titles = ["Texas football wins", "Texas football loses", "Westlake football advances", "Texas basketball wins", "City council"];
    const arbArticle = fc
      .record({
        n: fc.integer({ min: 0, max: 30 }),
        title: fc.constantFrom(...titles),
        ageHours: fc.integer({ min: 0, max: 24 * 70 }),
        snippet: fc.option(fc.constantFrom("The Longhorns win.", "Chaps roll."), { nil: undefined }),
        feedId: fc.constantFrom("local", "local", "gone"),
      })
      .map(({ n, title, ageHours, snippet, feedId }) =>
        article({
          url: `https://local.example.com/${n}`,
          title,
          feedId,
          publishedAt: new Date(NOW.getTime() - ageHours * 3_600_000).toISOString(),
          ...(snippet ? { snippet } : {}),
        }),
      );
    const removedUrls = ["https://local.example.com/3"];
    fc.assert(
      fc.property(fc.array(arbArticle, { maxLength: 25 }), fc.array(arbArticle, { maxLength: 25 }), (existing, incoming) => {
        const opts = { ...options, removedUrls, limit: 10 };
        const once = mergeArticles(existing, incoming, opts);
        const twice = mergeArticles(once, incoming, opts);
        expect(serializeArticles(twice)).toBe(serializeArticles(once));
        for (let i = 1; i < once.length; i++) {
          expect(once[i - 1]!.publishedAt >= once[i]!.publishedAt).toBe(true);
        }
        expect(new Set(once.map((a) => a.id)).size).toBe(once.length);
      }),
    );
  });
});

describe("mergeArticles across feeds and runs", () => {
  const SPECIFIC: Feed = { ...FEED, id: "specific", topics: ["texas-football"], needsFilter: false, scope: "team" };
  const GENERAL: Feed = { ...FEED, id: "general" };
  const feeds = [SPECIFIC, GENERAL];
  const url = "https://local.example.com/shared";
  const fromSpecific = article({ url, title: "Texas football: specific copy", feedId: "specific" });
  const fromGeneral = article({ url, title: "Texas football: general copy", feedId: "general" });

  it("keeps the higher-priority feed's copy whichever feed answered this run (no 304 flip-flop)", () => {
    const run1 = mergeArticles([], [fromSpecific, fromGeneral], { now: NOW, feeds });
    expect(run1.map((a) => a.feedId)).toEqual(["specific"]);
    // Run 2: the specific feed answered 304, only the general one returned items.
    const run2 = mergeArticles(run1, [fromGeneral], { now: NOW, feeds });
    expect(run2).toEqual(run1);
    // Run 3: the other way round.
    expect(mergeArticles(run2, [fromSpecific], { now: NOW, feeds })).toEqual(run1);
  });

  it("keeps a snippet or image from an earlier run when the feed's copy lacks it", () => {
    const enriched = article({ url, feedId: "specific", snippet: "From the page head.", image: { url: "https://cdn.example.com/og.jpg" } });
    const bare = article({ url, feedId: "specific" });
    const merged = mergeArticles([enriched], [bare], { now: NOW, feeds });
    expect(merged[0]).toMatchObject({ snippet: "From the page head.", image: { url: "https://cdn.example.com/og.jpg" } });
  });

  it("strips snippet and image for headline-only feeds and images matching a feed's deny patterns", () => {
    const headlineOnly: Feed = { ...SPECIFIC, id: "headline-only", headlineOnly: true };
    const deny: Feed = { ...SPECIFIC, id: "deny", imageDenyPatterns: ["/KXAN_Sports_"] };
    const a1 = article({ url: "https://h.example.com/1", feedId: "headline-only", snippet: "x.", image: { url: "https://cdn.example.com/a.jpg" } });
    const a2 = article({ url: "https://d.example.com/2", feedId: "deny", image: { url: "https://cdn.example.com/u/KXAN_Sports_Westlake.jpg" } });
    const merged = mergeArticles([a1, a2], [], { now: NOW, feeds: [headlineOnly, deny] });
    for (const a of merged) {
      expect(a.snippet).toBeUndefined();
      expect(a.image).toBeUndefined();
    }
    const item = { title: "Texas football wins", url: "https://h.example.com/3", snippet: "Snippet.", publishedAt: NOW, sourceName: "H", image: { url: "https://cdn.example.com/b.jpg" } };
    expect(toArticle(headlineOnly, item, NOW)).not.toHaveProperty("snippet");
    expect(toArticle(headlineOnly, item, NOW)).not.toHaveProperty("image");
  });

  it("tags entities and story clusters on every run, deterministically", () => {
    const entityIndex = buildEntityIndex(
      { players: [{ name: "Arch Manning", position: "QB" }], coaches: [], opponents: ["Boise State"] },
      { coaches: [], opponents: [] },
    );
    const s1 = article({ url: "https://a.example.com/1", title: "Arch Manning ready for Boise State playoff game", feedId: "specific", publishedAt: "2026-12-16T10:00:00.000Z" });
    const s2 = article({ url: "https://b.example.com/2", title: "Boise State playoff game: Arch Manning ready", feedId: "specific", publishedAt: "2026-12-16T12:00:00.000Z" });
    const merged = mergeArticles([], [s2, s1], { now: NOW, feeds, entityIndex });
    expect(merged.map((a) => a.entities)).toEqual([
      ["Boise State", "Arch Manning"],
      ["Arch Manning", "Boise State"],
    ]);
    expect(merged.map((a) => a.clusterId)).toEqual([s1.id, s1.id]);
    expect(mergeArticles(merged, [s1, s2], { now: NOW, feeds, entityIndex })).toEqual(merged);
  });
});
