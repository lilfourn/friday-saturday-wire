import { describe, expect, it } from "vitest";
import { buildClusters } from "./cluster";
import type { ScheduleGame } from "./entities";
import { eventParts, focusGame, gameMatcher, guideSections, guideStories, seasonRecord } from "./gameday";
import { finishedSeason } from "./streams";
import type { Article } from "./types";

const BOISE: ScheduleGame = { date: "2026-12-19", kickoff: "2026-12-19T20:30:00.000Z", opponent: "Boise State", location: "H", result: "W 44-18", event: "CFP First Round" };
const ROSE: ScheduleGame = { date: "2027-01-01", kickoff: "2027-01-02T01:00:00.000Z", opponent: "Wake Forest", location: "N", event: "CFP Quarterfinal / Rose Bowl" };
const SCHEDULE = [BOISE, ROSE];
const at = (iso: string) => new Date(iso);

describe("focusGame", () => {
  it("shows the next game, stays on a game through its final, then moves on", () => {
    const { result: _result, ...unplayed } = BOISE;
    expect(focusGame([unplayed, ROSE], at("2026-12-19T12:00:00Z"))).toEqual(unplayed);
    expect(focusGame(SCHEDULE, at("2026-12-20T18:00:00Z"))).toBe(BOISE);
    expect(focusGame(SCHEDULE, at("2026-12-22T02:00:00Z"))).toBe(ROSE);
    // Under way or awaiting a result, long after the next-game card has given up on it.
    expect(focusGame(SCHEDULE, at("2027-01-02T09:00:00Z"))).toBe(ROSE);
  });

  it("keeps the last game once the season is over, so the page always has one", () => {
    expect(focusGame(SCHEDULE, at("2027-03-01T00:00:00Z"))).toBe(ROSE);
    expect(focusGame([], at("2027-03-01T00:00:00Z"))).toBeUndefined();
  });
});

describe("eventParts and seasonRecord", () => {
  it("splits the bowl from the round and counts results", () => {
    expect(eventParts(ROSE.event)).toEqual({ bowl: "Rose Bowl", round: "CFP Quarterfinal" });
    expect(eventParts("SEC Championship")).toEqual({ round: "SEC Championship" });
    expect(eventParts(undefined)).toEqual({});
    expect(seasonRecord([{ result: "W 1-0" }, { result: "L 0-1" }, { result: "W 2-0 (OT)" }, {}])).toBe("2-1");
  });
});

function story(id: string, title: string, publishedAt: string, extra: Partial<Article> = {}): Article {
  return { id, title, url: `https://example.com/${id}`, source: id, kind: "article", publishedAt, topics: ["texas-football"], feedId: "f", clusterId: id, ...extra };
}

describe("guide", () => {
  const now = at("2026-12-22T02:00:00Z");
  const articles = [
    story("odds", "Texas opens as slim favorite over Wake Forest", "2026-12-20T16:00:00Z"),
    story("scout", "3 Wake Forest players Texas must prepare for", "2026-12-21T17:00:00Z"),
    story("bowl", "The Rose Bowl has a special place in Sarkisian's heart", "2026-12-20T23:00:00Z"),
    story("pod", "Previewing Wake Forest", "2026-12-21T10:00:00Z", { kind: "podcast" }),
    story("recap", "Texas beats Boise State to reach the Rose Bowl", "2026-12-20T01:00:00Z"),
    story("other", "Texas lands a transfer", "2026-12-21T10:00:00Z"),
    story("hoops", "Texas basketball beats Wake Forest", "2026-12-21T10:00:00Z", { topics: ["texas-athletics"] }),
    story("ancient", "Wake Forest wins", "2026-10-01T10:00:00Z"),
  ];
  const ids = (list: Article[], when: Date) =>
    guideSections(ROSE, SCHEDULE, guideStories(ROSE, SCHEDULE, buildClusters(list), when)).map((s) => [s.title, s.stories.map((x) => x.article.id)]);

  it("sorts stories about the game into sections and leaves out recaps of other games", () => {
    expect(ids(articles, now)).toEqual([
      ["Odds and predictions", ["odds"]],
      ["Wake Forest", ["scout"]],
      ["Road to the Rose Bowl", ["bowl"]],
      ["Podcasts and video", ["pod"]],
    ]);
  });

  it("keeps schools with longer names apart, both for and against a story", () => {
    const georgia: ScheduleGame = { date: "2026-12-05", opponent: "Georgia", location: "N", event: "SEC Championship" };
    const florida: ScheduleGame = { date: "2026-10-17", opponent: "Florida", location: "H" };
    const sec = gameMatcher(georgia, [florida, georgia, ROSE]);
    expect(sec("Georgia Tech eyes Texas assistant").game).toBe(false);
    expect(sec("Texas falls to Georgia in Atlanta")).toEqual({ opponent: true, game: true, other: false });
    const vols: ScheduleGame = { date: "2026-09-26", opponent: "Tennessee", location: "A" };
    expect(gameMatcher(vols, [vols])("T'Vondre Sweat starts for the Tennessee Titans").game).toBe(false);
    const rose = gameMatcher(ROSE, [florida, georgia, ROSE]);
    expect(rose("Texas hosts Florida State transfer ahead of Rose Bowl")).toEqual({ opponent: false, game: true, other: false });
    expect(rose("Texas lost to Florida on the way to the Rose Bowl").other).toBe(true);
  });

  it("files only betting and forecasts under odds", () => {
    const list = [
      story("a", "Wake Forest transfer picks Texas", "2026-12-21T17:00:00Z"),
      story("b", "Wake Forest fan favorite returns", "2026-12-21T16:00:00Z"),
      story("c", "Texas opens 3.5-point favorite vs. Wake Forest", "2026-12-21T15:00:00Z"),
    ];
    expect(ids(list, now)).toEqual([["Odds and predictions", ["c"]], ["Wake Forest", ["a", "b"]]]);
  });

  it("puts coverage of the result first after the game, not updates during it", () => {
    const during = story("during", "Texas takes fourth-quarter lead over Wake Forest", "2027-01-02T03:45:00Z");
    expect(ids([during], at("2027-01-02T04:00:00Z"))).toEqual([["Wake Forest", ["during"]]]);
    const after = story("final", "Texas beats Wake Forest in Rose Bowl", "2027-01-02T05:10:00Z");
    expect(ids([...articles, after], at("2027-01-02T06:00:00Z"))[0]).toEqual(["After the game", ["final"]]);
  });
});

describe("finishedSeason", () => {
  it("sums up a season only once every game has a result", () => {
    const games = [
      { date: "2026-12-04", opponent: "Dripping Springs", location: "N" as const, result: "W 41-22" },
      { date: "2026-12-11", opponent: "C.E. King", location: "N" as const, result: "L 27-30", event: "State semifinal" },
    ];
    expect(finishedSeason(games)).toMatchObject({ year: "2026", record: "1-1", lastLine: "Lost to C.E. King 30-27 in the state semifinal" });
    expect(finishedSeason([...games, { date: "2027-08-27", opponent: "X", location: "H" }])).toBeUndefined();
    expect(finishedSeason([])).toBeUndefined();
    expect(finishedSeason([{ ...games[1]!, result: "W (forfeit)" }])!.lastLine).toBe("C.E. King, W (forfeit), in the state semifinal");
  });
});
