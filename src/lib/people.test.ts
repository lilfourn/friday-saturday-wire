import { describe, expect, it } from "vitest";
import { TRACKED_PEOPLE } from "../config/people";
import { mergeArticles, toArticle } from "./articles";
import { TOPICS } from "../config/topics";
import { ALL_ARTICLES, ARTICLES } from "./data";
import { buildEntityIndex } from "./entities";
import { matchTrackedPeople, peopleDirectory, personSlug } from "./people";
import { matchTopics } from "./topic-match";
import type { Feed, RawItem } from "./types";

const NOW = new Date("2026-12-16T21:00:00Z");

const NFL: Feed = {
  id: "nfl",
  name: "NFL Wire",
  url: "https://nfl.example.com/feed",
  homepage: "https://nfl.example.com/",
  source: { kind: "rss" },
  kind: "article",
  topics: [],
  peopleOnly: true,
  needsFilter: true,
  scope: "broad",
  hasImages: true,
  weight: 0.5,
  termsNote: "test",
  termsCheckedAt: "2026-12-16",
};
const LOCAL: Feed = { ...NFL, id: "local", topics: ["texas-football", "texas-athletics"], peopleOnly: undefined };

function item(title: string, url: string, snippet?: string): RawItem {
  return { title, url, publishedAt: new Date("2026-12-16T15:00:00Z"), sourceName: "NFL Wire", ...(snippet ? { snippet } : {}) };
}

describe("TRACKED_PEOPLE", () => {
  it("has unique names and slugs, a role and a Texas section for everyone", () => {
    expect(new Set(TRACKED_PEOPLE.map((p) => p.name)).size).toBe(TRACKED_PEOPLE.length);
    expect(new Set(TRACKED_PEOPLE.map((p) => personSlug(p.name))).size).toBe(TRACKED_PEOPLE.length);
    for (const p of TRACKED_PEOPLE) {
      expect(p.role.length, p.name).toBeGreaterThan(0);
      // Westlake players are minors and Westlake alumni are out of scope: nobody tracked is Westlake's.
      expect(p.topic, p.name).not.toBe("westlake");
    }
  });
});

describe("personSlug", () => {
  it("drops apostrophes, periods and accents", () => {
    expect(personSlug("T'Vondre Sweat")).toBe("tvondre-sweat");
    expect(personSlug("Kelvin Banks Jr.")).toBe("kelvin-banks-jr");
    expect(personSlug("José Peña")).toBe("jose-pena");
  });
});

describe("matchTrackedPeople", () => {
  it("matches full names and aliases as whole, case-sensitive words, in order of mention", () => {
    expect(matchTrackedPeople("Bijan and Quinn Ewers star in Week 15", undefined, false)).toEqual(["Bijan Robinson", "Quinn Ewers"]);
    expect(matchTrackedPeople("Sark on the playoff", undefined, true)).toEqual(["Steve Sarkisian"]);
    expect(matchTrackedPeople("Sarkisian’s plan", undefined, true)).toEqual([]);
    expect(matchTrackedPeople("bijan robinson", undefined, false)).toEqual([]);
    expect(matchTrackedPeople("Big night for T’Vondre Sweat", undefined, false)).toEqual(["T'Vondre Sweat"]);
  });

  it("skips a phrase that only contains the name, such as an award named for the person", () => {
    expect(matchTrackedPeople("Two Austin players make Earl Campbell Tyler Rose Award final", undefined, false)).toEqual([]);
    expect(matchTrackedPeople("Earl Campbell honored at DKR", undefined, false)).toEqual(["Earl Campbell"]);
  });

  it("names someone ambiguous only in a story that already has a Texas topic", () => {
    expect(matchTrackedPeople("Mike White starts at QB", undefined, false)).toEqual([]);
    // Without a topic only the headline counts: a passing mention in the snippet is not the story.
    expect(matchTrackedPeople("Award finalists named", "Named for running back Earl Campbell.", false)).toEqual([]);
    expect(matchTrackedPeople("Award finalists named", "Named for running back Earl Campbell.", true)).toEqual(["Earl Campbell"]);
    expect(matchTrackedPeople("Mike White's Longhorns sweep", undefined, true)).toEqual(["Mike White"]);
  });
});

describe("Texas Sports anchors", () => {
  it("count a UT coach as both the Texas anchor and the sport, but never a former player", () => {
    const feed = { topics: ["texas-football", "texas-athletics"] as const, needsFilter: true, scope: "broad" as const };
    expect(matchTopics({ ...feed, topics: [...feed.topics] }, "Everything Sean Miller said following No. 2 Texas' victory over Memphis", undefined, TOPICS)).toEqual([
      "texas-athletics",
    ]);
    expect(matchTopics({ ...feed, topics: [...feed.topics] }, "Jaguars turn to Quinn Ewers as Lawrence sits", undefined, TOPICS)).toEqual([]);
  });
});

describe("people-only stories", () => {
  it("keeps an untopical story that names a tracked person, with no topics", () => {
    const kept = toArticle(NFL, item("Jaguars turn to Quinn Ewers as Lawrence sits", "https://nfl.example.com/ewers"), NOW);
    expect(kept?.topics).toEqual([]);
    expect(toArticle(NFL, item("Jaguars beat Texans", "https://nfl.example.com/other"), NOW)).toBeNull();
    expect(toArticle(NFL, item("Mike White starts at QB", "https://nfl.example.com/white"), NOW)).toBeNull();
  });

  it("survive the merge with the person tagged, and lose to a topical copy of the same URL", () => {
    const index = buildEntityIndex({ players: [], coaches: [], opponents: [] }, { coaches: [], opponents: [] });
    const url = "https://nfl.example.com/ewers";
    const nfl = toArticle(NFL, item("Quinn Ewers to start Sunday", url), NOW)!;
    const merged = mergeArticles([], [nfl], { now: NOW, feeds: [LOCAL, NFL], entityIndex: index });
    expect(merged).toHaveLength(1);
    expect(merged[0]!.topics).toEqual([]);
    expect(merged[0]!.entities).toEqual(["Quinn Ewers"]);

    const topical = toArticle(LOCAL, item("Former Longhorns QB Quinn Ewers to start Sunday", url), NOW)!;
    const both = mergeArticles([], [nfl, topical], { now: NOW, feeds: [LOCAL, NFL], entityIndex: index });
    expect(both[0]!.feedId).toBe("local");
    expect(both[0]!.topics.length).toBeGreaterThan(0);
  });

  it("stay out of the stream data the sections, RSS and search read", () => {
    expect(ARTICLES.every((a) => a.topics.length > 0)).toBe(true);
    expect(ALL_ARTICLES.length).toBeGreaterThanOrEqual(ARTICLES.length);
  });
});

describe("peopleDirectory", () => {
  it("prefers the tracked entry and adds roster, staff and Westlake coaches", () => {
    const dir = peopleDirectory(
      { players: [{ name: "Ryan Wingo", position: "WR", jersey: "5" }, { name: "Arch Manning", position: "QB", jersey: "16" }], coaches: [{ name: "Steve Sarkisian", title: "Head Coach" }], opponents: ["Georgia"] },
      ["Tony Salazar"],
    );
    expect(dir.get("Steve Sarkisian")).toMatchObject({ short: "Sarkisian", role: "Texas football head coach", slug: "steve-sarkisian" });
    expect(dir.get("Ryan Wingo")).toMatchObject({ short: "Wingo", role: "Texas WR #5", topic: "texas-football" });
    expect(dir.get("Arch Manning")).toMatchObject({ short: "Arch", role: "Texas QB" });
    expect(dir.get("Tony Salazar")).toMatchObject({ topic: "westlake" });
    expect(dir.has("Georgia")).toBe(false);
  });
});
