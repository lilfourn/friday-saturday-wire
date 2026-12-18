import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PoliteClient } from "./polite";
import { fetchTeam, findSport, isNearGame, kickoffInstant, parseRoster, parseSchedule } from "./sidearm";

const SPORTS = [
  { id: 1, title: "Baseball", shortName: "baseball", globalSportShortName: "baseball", scheduleId: 901, rosterId: 801 },
  { id: 4, title: "Football", shortName: "fb", globalSportShortName: "football", scheduleId: 1234, rosterId: 5678 },
  { id: 9, title: "Women's Soccer", shortName: "wsoc", globalSportShortName: "wsoc", scheduleId: 911, rosterId: 811 },
];

const SCHEDULE = {
  games: [
    {
      date: "2026-12-19T14:30:00",
      time: "2:30 p.m. CT",
      opponent: { title: "Ohio State" },
      location: "Arlington, Texas",
      locationIndicator: "N",
      result: null,
      media: { tv: "ABC" },
      tournament: { title: "CFP First Round" },
    },
    {
      date: "2026-09-12T18:30:00",
      time: "6:30 p.m. CT",
      opponent: { title: "Sam Houston" },
      location: "Austin, Texas",
      locationIndicator: "H",
      result: { status: "W", teamScore: "24", opponentScore: "23" },
      media: { tv: "SEC Network" },
      tournament: null,
    },
    {
      date: "2026-10-10T00:00:00",
      time: "TBA",
      opponent: { title: "Oklahoma" },
      location: "Dallas, Texas",
      locationIndicator: "N",
      result: { status: "L", teamScore: "17", opponentScore: "34" },
      media: null,
      tournament: null,
    },
    {
      date: "2026-11-28T11:00:00",
      time: "11 a.m. CT",
      opponent: { title: "Texas A&M" },
      location: "College Station, Texas",
      locationIndicator: "A",
      result: null,
      media: { tv: "" },
      tournament: null,
    },
    { date: "2026-10-03T00:00:00", time: "TBA", opponent: { title: "" }, locationIndicator: "H" },
    { date: "TBD", time: "TBA", opponent: { title: "Vanderbilt" }, locationIndicator: "A" },
  ],
};

const ROSTER = {
  players: [
    {
      firstName: "Ryan",
      lastName: "Wingo",
      jerseyNumber: "",
      positionShort: null,
      position: { abbreviation: "WR" },
      highSchool: "",
      hometown: "St. Louis, Mo.",
    },
    {
      firstName: "Arch",
      lastName: "Manning",
      jerseyNumber: "16",
      positionShort: "QB",
      highSchool: "Isidore Newman",
      hometown: "New Orleans, La.",
    },
    { firstName: "  ", lastName: "", jerseyNumber: "99" },
    {
      firstName: "Colin",
      lastName: "Simmons",
      jerseyNumber: 4,
      positionShort: "EDGE",
      highSchool: "Duncanville",
      hometown: "Duncanville,  Texas",
    },
  ],
  coaches: [
    { firstName: "Steve", lastName: "Sarkisian", title: "Head Coach" },
    { firstName: "Kyle", lastName: "Flood", title: "Offensive Coordinator" },
    { firstName: "Pete", lastName: "Kwiatkowski", title: "" },
  ],
};

describe("findSport", () => {
  it("finds football by globalSportShortName and returns its schedule and roster ids", () => {
    expect(findSport(SPORTS, "football")).toEqual({ scheduleId: 1234, rosterId: 5678 });
  });

  it("throws when the sport or either id is missing", () => {
    expect(() => findSport(SPORTS.filter((s) => s.globalSportShortName !== "football"), "football")).toThrow(/football/);
    expect(() => findSport([{ ...SPORTS[1]!, scheduleId: null }], "football")).toThrow();
    expect(() => findSport([{ ...SPORTS[1]!, rosterId: 0 }], "football")).toThrow();
    expect(() => findSport({ data: SPORTS }, "football")).toThrow();
  });
});

describe("parseRoster", () => {
  it("keeps named players and coaches, sorted by name, without empty fields", () => {
    expect(parseRoster(ROSTER)).toEqual({
      players: [
        { name: "Arch Manning", position: "QB", jersey: "16", highSchool: "Isidore Newman", hometown: "New Orleans, La." },
        { name: "Colin Simmons", position: "EDGE", jersey: "4", highSchool: "Duncanville", hometown: "Duncanville, Texas" },
        { name: "Ryan Wingo", position: "WR", hometown: "St. Louis, Mo." },
      ],
      coaches: [
        { name: "Kyle Flood", title: "Offensive Coordinator" },
        { name: "Pete Kwiatkowski" },
        { name: "Steve Sarkisian", title: "Head Coach" },
      ],
    });
  });

  it("returns empty lists for a payload without players or coaches", () => {
    expect(parseRoster(null)).toEqual({ players: [], coaches: [] });
    expect(parseRoster({ players: "nope" })).toEqual({ players: [], coaches: [] });
  });
});

describe("parseSchedule", () => {
  it("maps games to dated rows with result, location, venue, tv, event and kickoff", () => {
    expect(parseSchedule(SCHEDULE)).toEqual([
      {
        date: "2026-09-12",
        time: "6:30 p.m. CT",
        kickoff: "2026-09-12T23:30:00.000Z",
        opponent: "Sam Houston",
        location: "H",
        venue: "Austin, Texas",
        result: "W 24-23",
        tv: "SEC Network",
      },
      {
        date: "2026-10-10",
        time: "TBA",
        opponent: "Oklahoma",
        location: "N",
        venue: "Dallas, Texas",
        result: "L 17-34",
      },
      {
        date: "2026-11-28",
        time: "11 a.m. CT",
        kickoff: "2026-11-28T17:00:00.000Z",
        opponent: "Texas A&M",
        location: "A",
        venue: "College Station, Texas",
      },
      {
        date: "2026-12-19",
        time: "2:30 p.m. CT",
        kickoff: "2026-12-19T20:30:00.000Z",
        opponent: "Ohio State",
        location: "N",
        venue: "Arlington, Texas",
        tv: "ABC",
        event: "CFP First Round",
      },
    ]);
  });

  it("returns nothing for a payload without games", () => {
    expect(parseSchedule({})).toEqual([]);
    expect(parseSchedule(undefined)).toEqual([]);
  });
});

describe("kickoffInstant", () => {
  it("converts Central time to UTC across standard and daylight time", () => {
    expect(kickoffInstant("2026-12-19", "2:30 p.m. CT")).toBe("2026-12-19T20:30:00.000Z");
    expect(kickoffInstant("2026-09-12", "6:30 p.m. CT")).toBe("2026-09-12T23:30:00.000Z");
    expect(kickoffInstant("2026-11-28", "11 a.m. CT")).toBe("2026-11-28T17:00:00.000Z");
    expect(kickoffInstant("2026-09-05T00:00:00", "7 PM")).toBe("2026-09-06T00:00:00.000Z");
  });

  it("treats 12 p.m. as noon and 12 a.m. as midnight", () => {
    expect(kickoffInstant("2026-12-19", "12 p.m.")).toBe("2026-12-19T18:00:00.000Z");
    expect(kickoffInstant("2026-12-19", "12 a.m.")).toBe("2026-12-19T06:00:00.000Z");
    expect(kickoffInstant("2026-09-19", "12:00 p.m. CT")).toBe("2026-09-19T17:00:00.000Z");
  });

  it("parses Noon and explicit US timezone suffixes (ET, CT, MT, PT)", () => {
    expect(kickoffInstant("2026-12-19", "Noon CT")).toBe("2026-12-19T18:00:00.000Z");
    expect(kickoffInstant("2026-09-19", "Noon")).toBe("2026-09-19T17:00:00.000Z");
    expect(kickoffInstant("2026-12-19", "Noon ET")).toBe("2026-12-19T17:00:00.000Z");
    expect(kickoffInstant("2026-12-19", "2:30 p.m. ET")).toBe("2026-12-19T19:30:00.000Z");
    expect(kickoffInstant("2026-09-12", "2:30 p.m. ET")).toBe("2026-09-12T18:30:00.000Z");
    expect(kickoffInstant("2026-12-19", "2:30 p.m. MT")).toBe("2026-12-19T21:30:00.000Z");
    expect(kickoffInstant("2026-12-19", "2:30 p.m. PT")).toBe("2026-12-19T22:30:00.000Z");
    expect(kickoffInstant("2026-12-19", "2:30 p.m. EST")).toBe("2026-12-19T19:30:00.000Z");
  });

  it("uses the offset in force on DST change days for evening games", () => {
    expect(kickoffInstant("2026-03-08", "7 p.m. CT")).toBe("2026-03-09T00:00:00.000Z");
    expect(kickoffInstant("2026-11-01", "7 p.m. CT")).toBe("2026-11-02T01:00:00.000Z");
  });

  it("returns undefined for TBA, TBD and malformed dates", () => {
    expect(kickoffInstant("2026-11-28", "TBA")).toBeUndefined();
    expect(kickoffInstant("2026-11-28", "TBD")).toBeUndefined();
    expect(kickoffInstant("TBD", "2:30 p.m. CT")).toBeUndefined();
  });

  it("round-trips to the same Central wall-clock time on every day of the year", () => {
    const central = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const wallClock = (iso: string) => {
      const parts = Object.fromEntries(central.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
      return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
    };
    const dayOfYear = fc.integer({ min: 0, max: 364 }).map((d) => new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10));
    fc.assert(
      fc.property(dayOfYear, fc.integer({ min: 0, max: 23 }), fc.constantFrom(0, 15, 30, 45), (date, hour, minute) => {
        // 2:00-2:59 a.m. does not exist on the wall clock on the spring DST change day.
        fc.pre(!(date === "2026-03-08" && hour === 2));
        const hour12 = hour % 12 || 12;
        const suffix = hour < 12 ? "a.m." : "p.m.";
        const time = minute === 0 ? `${hour12} ${suffix} CT` : `${hour12}:${String(minute).padStart(2, "0")} ${suffix} CT`;
        const iso = kickoffInstant(date, time);
        expect(iso).toBeDefined();
        expect(wallClock(iso!)).toBe(`${date} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`);
      }),
      { numRuns: 500 },
    );
  });
});

describe("fetchTeam caching, conditional GETs & game-day TTLs", () => {
  it("detects game-day proximity within ±18 hours", () => {
    const games = parseSchedule(SCHEDULE);
    expect(isNearGame(games, Date.parse("2026-12-19T20:00:00Z"))).toBe(true);
    expect(isNearGame(games, Date.parse("2026-12-15T12:00:00Z"))).toBe(false);
  });

  it("skips all requests while fresh, refreshes schedule hourly on game day, uses 304, and recovers from 404 season rollover", async () => {
    const hits: string[] = [];
    let currentScheduleId = 1234;
    let currentRosterId = 5678;

    const server = createServer((req, res) => {
      const path = req.url ?? "";
      hits.push(path);
      if (path === "/robots.txt") {
        res.writeHead(404).end();
        return;
      }
      if (path === "/api/v2/sports") {
        const body = JSON.stringify([
          { globalSportShortName: "football", scheduleId: currentScheduleId, rosterId: currentRosterId },
        ]);
        const etag = `"sp-${currentScheduleId}"`;
        if (req.headers["if-none-match"] === etag) {
          res.writeHead(304).end();
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json", ETag: etag }).end(body);
        return;
      }
      if (path === `/api/v2/Schedule/${currentScheduleId}`) {
        const etag = `"sch-${currentScheduleId}"`;
        if (req.headers["if-none-match"] === etag) {
          res.writeHead(304).end();
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json", ETag: etag }).end(JSON.stringify(SCHEDULE));
        return;
      }
      if (path === `/api/v2/Rosters/${currentRosterId}`) {
        const etag = `"ros-${currentRosterId}"`;
        if (req.headers["if-none-match"] === etag) {
          res.writeHead(304).end();
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json", ETag: etag }).end(JSON.stringify(ROSTER));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const makeClient = () => new PoliteClient({ userAgent: "TestBot/1.0", feedGapMs: 0, crawlGapMs: 0 });

    try {
      // 1. Cold fetch (off-day): fetches sports + schedule + roster.
      const t0 = new Date("2026-12-15T12:00:00Z");
      const r1 = await fetchTeam(makeClient(), "football", { baseUrl, now: t0 });
      expect(r1.changed).toBe(true);
      expect(r1.skipped).toBe(false);
      expect(r1.entities.players).toHaveLength(3);
      expect(hits).toEqual(["/robots.txt", "/api/v2/sports", "/api/v2/Schedule/1234", "/api/v2/Rosters/5678"]);

      // 2. Warm run 30 minutes later: 0 HTTP requests!
      hits.length = 0;
      const t1 = new Date("2026-12-15T12:30:00Z");
      const r2 = await fetchTeam(makeClient(), "football", {
        baseUrl,
        now: t1,
        previous: r1.state,
        existingTeam: r1.entities,
        existingSchedule: r1.schedule,
      });
      expect(r2.skipped).toBe(true);
      expect(r2.changed).toBe(false);
      expect(hits).toEqual([]);

      // 3. 7 hours later (off-day): sports IDs still cached (24h TTL!), Schedule & Roster hit 304!
      hits.length = 0;
      const t2 = new Date("2026-12-15T19:00:00Z");
      const r3 = await fetchTeam(makeClient(), "football", {
        baseUrl,
        now: t2,
        previous: r2.state,
        existingTeam: r2.entities,
        existingSchedule: r2.schedule,
      });
      expect(r3.skipped).toBe(false);
      expect(r3.changed).toBe(false);
      expect(hits).toEqual(["/robots.txt", "/api/v2/Schedule/1234", "/api/v2/Rosters/5678"]);

      // 4. Game day (2026-12-19, 2 hours after last check): refreshes ONLY Schedule (not sports or roster)!
      hits.length = 0;
      const gameDayState = {
        ...r3.state,
        sports: { ...r3.state.sports!, checkedAt: "2026-12-19T18:00:00.000Z" },
        schedule: { ...r3.state.schedule!, checkedAt: "2026-12-19T18:00:00.000Z" },
        roster: { ...r3.state.roster!, checkedAt: "2026-12-19T18:00:00.000Z" },
      };
      const r4 = await fetchTeam(makeClient(), "football", {
        baseUrl,
        now: new Date("2026-12-19T20:00:00Z"),
        previous: gameDayState,
        existingTeam: r3.entities,
        existingSchedule: r3.schedule,
      });
      expect(r4.skipped).toBe(false);
      expect(r4.changed).toBe(false);
      expect(hits).toEqual(["/robots.txt", "/api/v2/Schedule/1234"]);

      // 5. Season rollover: cached scheduleId=1234 returns 404 -> automatically refetches /api/v2/sports and retries!
      hits.length = 0;
      currentScheduleId = 9999;
      currentRosterId = 8888;
      const staleState = {
        ...r4.state,
        sports: { ...r4.state.sports!, checkedAt: "2026-12-19T19:00:00.000Z" },
        schedule: { ...r4.state.schedule!, checkedAt: "2026-12-19T10:00:00.000Z" },
        roster: { ...r4.state.roster!, checkedAt: "2026-12-19T19:00:00.000Z" },
      };
      const r5 = await fetchTeam(makeClient(), "football", {
        baseUrl,
        now: new Date("2026-12-19T20:00:00Z"),
        previous: staleState,
        existingTeam: r4.entities,
        existingSchedule: r4.schedule,
      });
      expect(r5.changed).toBe(true);
      expect(r5.state.sports?.scheduleId).toBe(9999);
      expect(hits).toEqual(["/robots.txt", "/api/v2/Schedule/1234", "/api/v2/sports", "/api/v2/Schedule/9999"]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
