import { describe, expect, it, vi } from "vitest";
import { FEEDS } from "../../config/feeds";
import { mergeArticles, toArticle } from "../articles";
import { alumniNames, athleteMatcher, upcoming, type CalendarData } from "../calendar";
import { collegeEvents, footballEvents, refreshCalendar, teamEvents } from "./calendar";
import { parseIngestState, serializeIngestState } from "./pipeline";
import type { PoliteClient } from "./polite";

const now = new Date("2026-12-19T01:00:00Z");
const college = String.raw`BEGIN:VCALENDAR
BEGIN:VEVENT
UID:1
DTSTART:20261219T003000Z
SUMMARY:University of Texas Women's Basketball vs
  Duke
LOCATION:Austin\, Texas
DESCRIPTION:UT\nTV: ESPN2\n
END:VEVENT
BEGIN:VEVENT
UID:2
DTSTART;VALUE=DATE:20270119
SUMMARY:University of Texas Men's Golf at Invitational
END:VEVENT
BEGIN:VEVENT
UID:3
DTSTART;VALUE=DATE:20270119
SUMMARY:University of Texas Football vs TBA
STATUS:CANCELLED
END:VEVENT
END:VCALENDAR`;
const meet = (uid: number, start: string, end: string, sport = "Men's Golf") => `BEGIN:VEVENT
UID:${uid}
DTSTART${start}
DTEND${end}
SUMMARY:University of Texas ${sport} at Invitational
END:VEVENT
`;

describe("Longhorns calendar", () => {
  it("unfolds SIDEARM lines, preserves date-only meets and groups evening events in Central time", () => {
    const events = collegeEvents(college);
    expect(events).toEqual([
      { sport: "Women's Basketball", date: "2026-12-18", start: "2026-12-19T00:30:00.000Z",
        title: "Texas vs Duke", venue: "Austin, Texas", tv: "ESPN2" },
      { sport: "Men's Golf", date: "2027-01-19", title: "Texas at Invitational" },
    ]);
    expect(upcoming({ events, rosters: {}, pros: {} }, new Date("2026-12-19T06:00:00Z"))).toEqual([events[1]]);
    expect(() => collegeEvents("BEGIN:VCALENDAR")).toThrow();
  });

  it("keeps current college players out of alumni news even when a pro directory lists them", () => {
    const names = alumniNames({ events: [], rosters: {}, pros: { Golf: { names: ["Current Player"], events: [] } } }, ["Current Player"]);
    expect(names.has("Current Player")).toBe(false);
    expect(names.has("Scottie Scheffler")).toBe(true);
  });

  it("uses Eastern NFL times, resolves the Rams code and leaves placeholder kickoffs open", () => {
    const schedule = [
      "game_id,season,game_type,week,gameday,weekday,gametime,away_team,away_score,home_team,home_score",
      "1,2026,REG,16,2026-12-25,Friday,20:15,LA,,SEA,",
      "2,2026,REG,18,2027-01-10,Sunday,13:00,SEA,,LA,",
    ].join("\n");
    const games = footballEvents(schedule, new Map([["Seattle Seahawks", ["Michael Dickson"]]]), "2026-12-18");
    expect(games[0]).toMatchObject({ date: "2026-12-25", start: "2026-12-26T01:15:00.000Z" });
    expect(games[1]).not.toHaveProperty("start");
  });

  it("lists a matchup once with alumni from both clubs and drops unrelated games", () => {
    const game = { DateUtc: "2026-12-19 02:30:00Z", AwayTeam: "Houston Rockets", HomeTeam: "Cleveland Cavaliers", Location: "Cleveland" };
    const teams = new Map([["Houston Rockets", ["Kevin Durant"]], ["Cleveland Cavaliers", ["Jarrett Allen"]]]);
    expect(teamEvents("NBA", [game, { ...game, HomeTeam: "A", AwayTeam: "B" }], teams)).toEqual([
      expect.objectContaining({ date: "2026-12-18", athletes: ["Kevin Durant", "Jarrett Allen"] }),
    ]);
  });

  it("reuses good sources, retains failed ones and uses fresh roster matches in both news passes", async () => {
    const data: CalendarData = { events: collegeEvents(college), rosters: {}, pros: {} };
    const get = vi.fn(async (url: string) => {
      if (url.endsWith("/players/nba")) return { status: "ok", body: JSON.stringify({
        a: { full_name: "Jarrett Allen", team: "CLE", active: true, college: "Texas" },
        b: { full_name: "Other Player", team: "CLE", active: true, college: "Texas Tech" },
      }) };
      if (url.includes("nba-2026")) return { status: "ok", body: JSON.stringify([
        { DateUtc: "2026-12-20 00:00:00Z", HomeTeam: "Cleveland Cavaliers", AwayTeam: "Miami Heat" },
      ]) };
      throw new Error("offline");
    });
    const cache = {};
    const warn = vi.fn();
    await refreshCalendar({ get } as unknown as PoliteClient, data, cache, now, warn);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("calendar events"));
    expect(data.events).toEqual(collegeEvents(college));
    expect(data.pros.NBA?.events[0]?.athletes).toEqual(["Jarrett Allen"]);
    const state = serializeIngestState({ calendar: cache, robots: {}, feeds: {}, failedMeta: {} }, []);
    // Only a downloaded player directory waits a day. The MLB download failed, so it is retried next run.
    const polled = parseIngestState(JSON.parse(state)).calendar;
    expect(polled).toMatchObject({ NBA: now.getTime() });
    expect(polled).not.toHaveProperty("MLB");
    const athletes = athleteMatcher(data);
    const nba = FEEDS.find((feed) => feed.id === "yahoo-nba")!;
    const mlb = FEEDS.find((feed) => feed.id === "yahoo-mlb")!;
    const item = { title: "Jarrett Allen wins award", sourceName: "News", publishedAt: now, url: "https://example.org/story" };
    const article = toArticle(nba, item, now, undefined, athletes);
    expect(article?.topics).toEqual([]);
    expect(toArticle(mlb, item, now, undefined, athletes)).toBeNull();
    expect(toArticle(nba, { ...item, title: "Other Player wins award" }, now, undefined, athletes)).toBeNull();
    const [stored] = mergeArticles([article!], [], { feeds: [nba], now, athletes });
    expect(stored?.athletes).toEqual(["Jarrett Allen"]);
    expect(stored).not.toHaveProperty("entities");
  });

  it("keeps a multi-day meet listed through its last day", async () => {
    const body = "BEGIN:VCALENDAR\n" +
      meet(1, ";VALUE=DATE:20270119", ";VALUE=DATE:20270122") +
      meet(2, ";VALUE=DATE:20270119", ";VALUE=DATE:20270120") +
      meet(3, ":20270122T160000Z", ":20270123T160000Z", "Men's Swimming and Diving") +
      meet(4, ":20270120T010000Z", ":20270120T040000Z", "Men's Basketball") + "END:VCALENDAR";
    const events = collegeEvents(body);
    expect(events).toEqual([
      // Texas Athletics writes a longer meet's DTEND as its last day and a one-day event's as the next date.
      { sport: "Men's Golf", title: "Texas at Invitational", date: "2027-01-19", endDate: "2027-01-22" },
      { sport: "Men's Golf", title: "Texas at Invitational", date: "2027-01-19" },
      { sport: "Men's Swimming and Diving", title: "Texas at Invitational", date: "2027-01-22",
        start: "2027-01-22T16:00:00.000Z", endDate: "2027-01-23" },
      { sport: "Men's Basketball", title: "Texas at Invitational", date: "2027-01-19", start: "2027-01-20T01:00:00.000Z" },
    ]);
    const data: CalendarData = { events: [], rosters: {}, pros: {} };
    const get = async (url: string) => {
      if (url.endsWith("calendar.ics?sport_id=0")) return { status: "ok", body };
      throw new Error("offline");
    };
    const during = new Date("2027-01-21T18:00:00Z");
    await refreshCalendar({ get } as unknown as PoliteClient, data, {}, during, vi.fn());
    expect(data.events).toEqual([events[0], events[2]]);
    expect(upcoming(data, during)).toEqual([events[0], events[2]]);
    expect(upcoming(data, new Date("2027-01-22T18:00:00Z"))).toEqual([events[0], events[2]]);
    expect(upcoming(data, new Date("2027-01-23T18:00:00Z"))).toEqual([events[2]]);
    expect(upcoming(data, new Date("2027-01-24T18:00:00Z"))).toEqual([]);
  });

  it("never applies roster names to a Westlake-only story", () => {
    const data: CalendarData = { events: [], rosters: { "Men's Golf": ["Sam Student"] }, pros: {},
      history: { Baseball: { slug: "baseball", current: 1, pending: [], completed: [], schools: { "Pat Senior": "Westlake" } } } };
    const athletes = athleteMatcher(data);
    const local = FEEDS.find((feed) => feed.id === "fox7-high-school")!;
    const title = "Westlake edges Lake Travis in football thriller behind Pat Senior and Sam Student";
    expect(athletes(local, title, "Sam Student scored twice.", ["westlake"])).toEqual([]);
    expect(athletes(local, title, undefined, [])).toEqual([]);
    expect(athletes(local, title, "Sam Student scored twice.", ["westlake", "texas-athletics"])).toEqual(["Pat Senior", "Sam Student"]);
    const story = { id: "a", title, url: "https://example.org/a", source: "News", kind: "article" as const,
      publishedAt: now.toISOString(), topics: [], feedId: local.id };
    const [stored] = mergeArticles([story], [], { feeds: [local], now, athletes });
    expect(stored?.topics).toEqual(["westlake"]);
    expect(stored).not.toHaveProperty("athletes");
  });

  it("allows for early scheduled runs and stops at the time budget without marking sources done", async () => {
    const minutes = (n: number) => now.getTime() - n * 60000;
    const calls: string[] = [];
    const get = async (url: string) => {
      calls.push(url);
      throw new Error("offline");
    };
    const stamps = { events: minutes(104), rosters: minutes(106), history: minutes(23), NFL: 0 };
    const cache: Record<string, number> = { ...stamps, NBA: now.getTime(), WNBA: now.getTime(), MLB: now.getTime(),
      Golf: now.getTime(), "Golf fields": minutes(346), "Tennis fields": minutes(340) };
    const data: CalendarData = { events: [], rosters: {}, pros: {}, history: {} };
    await refreshCalendar({ get } as unknown as PoliteClient, data, cache, now, vi.fn());
    const hosts = new Set(calls.map((url) => new URL(url).host));
    // 106 and 346 minutes are due at the 2- and 6-hour checks. 104 and 340 are not.
    expect(calls.some((url) => url.endsWith("/api/v2/sports"))).toBe(true);
    expect(calls.some((url) => url.includes("calendar.ics"))).toBe(false);
    expect(hosts.has("www.pgatour.com")).toBe(true);
    expect(hosts.has("api.wtatennis.com")).toBe(false);
    expect(cache.NFL).toBe(0);

    const before = { ...cache, NFL: 0, "Tennis fields": 0 };
    const stopped = { ...before };
    const report = vi.fn();
    const signal = AbortSignal.abort();
    const refused = vi.fn(async (_url: string, _accept: string, options: { signal?: AbortSignal }) => {
      options.signal!.throwIfAborted();
      return { status: "ok", body: "" };
    });
    await refreshCalendar({ get: refused } as unknown as PoliteClient, data, stopped, now, report, signal);
    expect(refused).toHaveBeenCalled();
    expect(stopped).toEqual(before);
    expect(report.mock.calls).toEqual([[expect.stringContaining("time budget")]]);
  });
});
