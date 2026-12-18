import { describe, expect, it } from "vitest";
import { matchesTopic, matchTopics } from "./topic-match";
import type { Topic, TopicId } from "./types";
import { buildTopics, TOPICS } from "../config/topics";
import type { TeamEntities } from "./entities";

const ALL: TopicId[] = ["texas-football", "texas-athletics", "westlake"];
const filtered = { topics: ALL, needsFilter: true };

describe("matchTopics", () => {
  it("accepts everything for its topics when the feed needs no filter", () => {
    expect(matchTopics({ topics: ["westlake"], needsFilter: false }, "Anything at all", undefined)).toEqual(["westlake"]);
  });

  it("routes football and other UT sports to separate topics", () => {
    expect(matchTopics(filtered, "No. 3 Texas falls to No. 1 Georgia 34-17 in final SEC Championship Game", undefined)).toEqual(
      ["texas-football"],
    );
    expect(matchTopics(filtered, "Texas volleyball sweeps Pepperdine, advances in NCAA Tournament", undefined)).toEqual([
      "texas-athletics",
    ]);
  });

  it("uses the snippet as well as the title", () => {
    expect(matchTopics(filtered, "Longhorns thankful for week off", "Texas hosts Boise State in the College Football Playoff.")).toEqual([
      "texas-football",
    ]);
  });

  it("does not count other Texas schools as UT", () => {
    expect(matchTopics(filtered, "Texas State to play Western Michigan in bowl game", undefined)).toEqual([]);
    expect(matchTopics(filtered, "Texas A&M football hires coordinator", undefined)).toEqual([]);
    expect(matchTopics(filtered, "How to watch the UIL Texas high school football state championships", undefined)).toEqual([]);
  });

  it("still matches UT when a rival is named alongside", () => {
    expect(matchTopics(filtered, "Texas football beats Texas A&M in rivalry game", undefined)).toEqual(["texas-football"]);
  });

  it("matches Westlake but not other Westlakes or other sports", () => {
    // On a broad feed a bare "Westlake" needs a high-school URL (or an Austin-area rival) to anchor.
    const hsUrl = "https://www.kvue.com/article/sports/high-school/westlake-semifinal/269-abc";
    expect(
      matchTopics(filtered, "Westlake's season ends in state semifinals after collapse against C.E. King", undefined, TOPICS, hsUrl),
    ).toEqual(["westlake"]);
    expect(matchTopics(filtered, "Westlake Village hosts football camp", undefined)).toEqual([]);
    expect(matchTopics(filtered, "Westlake boys basketball wins district opener", undefined)).toEqual([]);
  });

  it("enforces the minors policy for Westlake: no crime, discipline or medical stories", () => {
    expect(matchTopics(filtered, "Westlake quarterback injured in practice", undefined)).toEqual([]);
    expect(matchTopics(filtered, "Westlake player arrested after game", undefined)).toEqual([]);
    expect(matchTopics(filtered, "Westlake players suspended for playoff opener", undefined)).toEqual([]);
  });

  it("returns topics in the feed's order", () => {
    const text = "Texas football and Texas basketball both win";
    expect(matchTopics({ topics: ["texas-athletics", "texas-football"], needsFilter: true }, text, undefined)).toEqual([
      "texas-athletics",
      "texas-football",
    ]);
  });
});

describe("matchesTopic", () => {
  const topic: Topic = {
    ...TOPICS.westlake,
    include: ["Chaps"],
    require: undefined,
    ignore: [],
    exclude: ["soccer"],
  };

  it("is case-insensitive and whole-word", () => {
    expect(matchesTopic(topic, "CHAPS roll on")).toBe(true);
    expect(matchesTopic(topic, "Chapstick sales up")).toBe(false);
    expect(matchesTopic(topic, "Chaps’ defense dominates")).toBe(true);
  });

  it("lets any exclude phrase veto a match", () => {
    expect(matchesTopic(topic, "Chaps soccer advances")).toBe(false);
  });

  it("requires a context phrase when require is set", () => {
    const withRequire = { ...topic, require: ["football"] };
    expect(matchesTopic(withRequire, "Chaps roll on")).toBe(false);
    expect(matchesTopic(withRequire, "Chaps football rolls on")).toBe(true);
  });

  it("treats keyword punctuation literally", () => {
    const amp = { ...topic, include: ["Texas"], ignore: ["Texas A&M"] };
    expect(matchesTopic(amp, "Texas A&M wins")).toBe(false);
    expect(matchesTopic(amp, "Texas A.M wins")).toBe(true);
  });
});

describe("live-feed rules (feed-research notes, 2026-12-16)", () => {
  const team: TeamEntities = {
    players: [
      { name: "Colin Simmons", position: "EDGE", highSchool: "Duncanville", hometown: "Duncanville, Texas" },
      { name: "Colton Vasek", position: "EDGE", highSchool: "Westlake", hometown: "Austin, Texas" },
      { name: "Kade Phillips", position: "WR", highSchool: "Westlake", hometown: "Atlanta, Ga." },
    ],
    coaches: [{ name: "Steve Sarkisian", title: "Head Coach, Football" }],
    opponents: ["Boise State"],
  };
  const topics = buildTopics(team);
  const broad = { topics: ALL, needsFilter: true, scope: "broad" as const };
  const teamFeed = { topics: ["texas-football", "texas-athletics"] as TopicId[], needsFilter: true, scope: "team" as const };
  const westlakeTeam = { topics: ["westlake"] as TopicId[], needsFilter: true, scope: "team" as const };
  const match = (feed: Parameters<typeof matchTopics>[0], title: string, snippet?: string, url?: string) =>
    matchTopics(feed, title, snippet, topics, url);

  it("never treats Texas Tech headlines as Texas", () => {
    for (const title of [
      "Texas Tech regent blasts NCAA as QB Thomas Castellanos remains ineligible for CFP game at Miami",
      "Answering questions about Castellanos' eligibility, Texas Tech and the playoff",
      "Texas Tech's playoff plans hinge on quarterback ruling",
      "TEXAS TECH football: Red Raiders land top transfer portal edge rusher",
    ]) {
      expect(match(broad, title)).toEqual([]);
    }
    expect(match(broad, "Texas Tech vs. Texas: Longhorns open 2027 football season against in-state rival")).toEqual(["texas-football"]);
  });

  it("does not count statewide bodies named Texas as UT (KCEN and KPRC sports feeds, 2026-12-16)", () => {
    expect(
      match(broad, "Texas Sports Hall of Fame announces Class of 2027, featuring nine inductees", "Former football and basketball stars headline the class."),
    ).toEqual([]);
    expect(match(broad, "Texas Association of Basketball Coaches high school rankings")).toEqual([]);
    expect(match(broad, "Texas Association of Sports Officials adds football crews for playoffs")).toEqual([]);
    expect(match(broad, "Longhorns great Vince Young enters the Texas Sports Hall of Fame", "The former quarterback led Texas to a title.")).toEqual([
      "texas-football",
    ]);
  });

  it("counts a bare Texas only in the title, and lets high-school context veto it", () => {
    expect(match(broad, "Boise State prepares for the playoff", "The Broncos face Texas on Saturday in the first round.")).toEqual([]);
    expect(match(broad, "Texas playoff opener set for Saturday", "Boise State visits.")).toEqual(["texas-football"]);
    expect(match(broad, "Texas quarterback rankings: UIL Class 6A leaders")).toEqual([]);
    // A strong anchor is never vetoed by high-school context or another school's name.
    expect(match(broad, "Longhorns land UIL Class 6A quarterback commitment")).toEqual(["texas-football"]);
    expect(match(broad, "Texas beats Texas A&M as Arch Manning throws for 300")).toEqual(["texas-football"]);
  });

  it("uses roster names as strong Longhorns anchors", () => {
    expect(match(broad, "Colin Simmons wins the 2026 Lombardi Award")).toEqual(["texas-football"]);
    expect(match(broad, "Steve Sarkisian talks Boise State")).toEqual(["texas-football"]);
  });

  it("routes team-scope feeds by sport alone, with other sports never claimed by football", () => {
    expect(match(teamFeed, "Preston career-high leads No. 3 Women's Basketball to 99-49 win")).toEqual(["texas-athletics"]);
    expect(match(teamFeed, "No. 5 Football's Goosby wins Orange Bowl courage award")).toEqual(["texas-football"]);
    // Recruiting and "defensive" are football words, but a basketball story is not football.
    expect(match(teamFeed, "Basketball lands commitment from five-star guard")).toEqual(["texas-athletics"]);
    expect(match(teamFeed, "Baseball's defensive struggles cost Longhorns")).toEqual(["texas-athletics"]);
    expect(match(teamFeed, "Football and basketball both win on Saturday")).toEqual(["texas-football", "texas-athletics"]);
    // A diving catch is football, not swimming and diving.
    expect(match(teamFeed, "Ryan Wingo's diving catch sets up touchdown")).toEqual(["texas-football"]);
    // Never bare "track".
    expect(match(teamFeed, "Longhorns on track for playoff bye")).toEqual(["texas-football"]);
  });

  it("routes Featherduster-style team headlines that never say Westlake", () => {
    expect(match(westlakeTeam, "Football defeats Round Rock 38-17")).toEqual(["westlake"]);
    expect(match(westlakeTeam, "Chaps take down Buda Hays 70-38 in basketball")).toEqual([]);
    expect(match(westlakeTeam, "Volleyball sweeps Lake Travis")).toEqual([]);
    expect(match(westlakeTeam, "Student council plans winter formal")).toEqual([]);
  });

  it("anchors a bare Westlake on broad feeds only with Austin context or a high-school URL", () => {
    expect(match(broad, "Westlake falls in state semifinal")).toEqual([]);
    expect(match(broad, "Westlake falls in state semifinal", undefined, "https://www.kvue.com/article/sports/high-school/x")).toEqual([
      "westlake",
    ]);
    expect(match(broad, "Westlake edges Lake Travis in football thriller")).toEqual(["westlake"]);
    expect(match(broad, "Chaps roll into the state semifinals")).toEqual(["westlake"]);
    expect(match(broad, "Eanes ISD celebrates football state title run")).toEqual(["westlake"]);
    expect(match(broad, "Austin Westlake quarterback commits to Texas")).toEqual(expect.arrayContaining(["westlake"]));
  });

  it("keeps out the DFW town of Westlake and Westlakes in other states", () => {
    expect(match(broad, "Westlake town council approves football field lights")).toEqual([]);
    expect(match(broad, "Westlake Academy football wins TAPPS title", "Westlake Academy sits in Westlake, near Fort Worth.")).toEqual([]);
    expect(
      match(broad, "Westlake (Ga.) wins Georgia 6A football title", undefined, "https://www.si.com/high-school/georgia/x"),
    ).toEqual([]);
    expect(
      match(broad, "Westlake football star commits to USC", "The Thousand Oaks standout", "https://www.si.com/high-school/california/x"),
    ).toEqual([]);
    expect(match(broad, "Westlake Chemical sponsors Chaps football", undefined)).toEqual(["westlake"]);
  });

  it("applies the minors policy to every feed, filtered or not", () => {
    const unfiltered = { topics: ["westlake"] as TopicId[], needsFilter: false, scope: "team" as const };
    expect(match(unfiltered, "Westlake quarterback injured in practice")).toEqual([]);
    expect(match(unfiltered, "Prosper wins offensive thriller over Westlake, 49-40")).toEqual(["westlake"]);
    expect(match(westlakeTeam, "Football player suspended for playoff opener")).toEqual([]);
    expect(match(broad, "Chaps football player arrested")).toEqual([]);
  });

  it("adds Westlake to stories about a UT player from Austin Westlake only when they say Westlake", () => {
    const fb = { topics: ["texas-football"] as TopicId[], needsFilter: false, scope: "team" as const };
    expect(match(fb, "Colton Vasek returns for senior season")).toEqual(["texas-football"]);
    expect(match(fb, "Former Westlake star Colton Vasek returns for senior season")).toEqual(["texas-football", "westlake"]);
    // Same high school name, but from Atlanta: not an Austin Westlake alum.
    expect(match(fb, "Former Westlake star Kade Phillips returns")).toEqual(["texas-football"]);
    // The minors policy still applies to the Westlake page.
    expect(match(fb, "Westlake alum Colton Vasek injured in practice")).toEqual(["texas-football"]);
  });

  it("preserves exact ignore ordering and handles emojis, word joiners, accents, and exotic Unicode", () => {
    // Overlapping ignore phrases apply sequentially in array order.
    const aFirst: Topic = { ...TOPICS.westlake, include: ["A&M"], require: undefined, exclude: [], policyExclude: [], ignore: ["Texas", "Texas A&M"] };
    const amFirst: Topic = { ...aFirst, ignore: ["Texas A&M", "Texas"] };
    expect(matchesTopic(aFirst, "Texas A&M wins")).toBe(true);
    expect(matchesTopic(amFirst, "Texas A&M wins")).toBe(false);

    // Emojis, zero-width word joiners, and accented characters match identically to regex.
    expect(match(broad, "⭐\u2060Longhorns football hosts Boise State 🏈")).toEqual(["texas-football"]);
    expect(match(broad, "José talks Texas Longhorns quarterback battle")).toEqual(["texas-football"]);
    // Exotic Unicode case-folding (long-s U+017F folds to s under /iu).
    expect(match(broad, "Longhorn\u017f football advances")).toEqual(["texas-football"]);
    // Non-word-starting phrases still match via fallback.
    const punctTopic: Topic = { ...TOPICS.westlake, include: ["(25-6A)"], require: undefined, exclude: [], policyExclude: [], ignore: [] };
    expect(matchesTopic(punctTopic, "Westlake wins (25-6A) opener")).toBe(true);
  });
});
