import { expect, it, vi } from "vitest";
import { FEEDS } from "../../config/feeds";
import { alumniNames, athleteMatcher, type CalendarData } from "../calendar";
import { backfill, registerSports } from "./alumni";
import { refreshCalendar } from "./calendar";
import type { PoliteClient } from "./polite";

const now = new Date("2026-12-19T18:00:00Z");
const sport = { title: "Men's Basketball", shortName: "mbball", globalSportNameSlug: "mens-basketball", rosterId: 3, scheduleId: 7 };
const index = '<script id="__NUXT_DATA__">' + JSON.stringify([
  sport.globalSportNameSlug, 3, 2, 1, "other",
  ...[1, 2, 3].map((rosterId) => ({ globalSportNameSlug: 0, rosterId, seasonTitle: 5 })),
  { globalSportNameSlug: 4, rosterId: 1, seasonTitle: 6 },
]) + "</script>";

it("rotates through official seasons, retries failures and excludes returning players from alumni", async () => {
  const data: CalendarData = { events: [], rosters: {}, pros: {} };
  registerSports(data, [sport]);
  const get = vi.fn().mockResolvedValueOnce({ status: "ok", body: index })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ status: "ok", body: JSON.stringify({ id: 1, sport, players: [
      { firstName: "Returning", lastName: "Player" }, { firstName: "Former", lastName: "Player", highSchool: "Central" },
    ] }) });
  const run = () => backfill({ get } as unknown as PoliteClient, data, {}, now);
  await run();
  const history = data.history![sport.title]!;
  expect(history.pending).toEqual([2, 1]);
  await expect(run()).rejects.toThrow("offline");
  await run();
  expect(history.pending).toEqual([2]);
  expect(history.completed).toEqual([1]);
  const alumni = alumniNames(data, ["Returning Player"]);
  expect(alumni.has("Returning Player")).toBe(false);
  expect(alumni.has("Former Player")).toBe(true);
  expect(athleteMatcher(data)(FEEDS[0]!, "Former Player visits Austin", undefined, ["texas-athletics"])).toEqual(["Former Player"]);
  registerSports(data, [{ ...sport, rosterId: 4 }]);
  expect(history.indexed).not.toBe(history.current);
  expect(history.schools["Former Player"]).toBe("Central");
});

it("matches transfers by league ID or corroborated UT roster history and preserves MLB identity", async () => {
  const data: CalendarData = { events: [], rosters: {}, pros: {} };
  registerSports(data, [sport]);
  data.history![sport.title]!.schools = { "Former Player": "Central HS", "Shared Name": "West" };
  const get = async (url: string) => {
    const ok = (value: unknown) => ({ status: "ok", body: JSON.stringify(value) });
    if (url.endsWith("/players/nba")) return ok({
      4907: { full_name: "Dillon Mitchell", college: "St. John's", team: "BOS", active: true },
      2: { full_name: "Former Player", college: "Other", high_school: "Central (TX)", team: "CLE", active: true },
      3: { full_name: "Shared Name", college: "Other", high_school: "East", team: "CLE", active: true },
    });
    if (url.includes("nba-2026")) return ok([
      { DateUtc: "2026-12-21 00:00:00Z", AwayTeam: "Boston Celtics", HomeTeam: "Cleveland Cavaliers" },
    ]);
    if (url.endsWith("/players/mlb")) return ok({ 2110: { player_id: "2110", full_name: "Hoby Milner", college: "Texas" } });
    if (url.includes("sports/1/players")) return ok({ people: [{ id: 571948, currentTeam: { id: 136 } }] });
    if (url.includes("/schedule?")) return ok({ dates: [{ games: [{
      gameDate: "2027-04-02T20:00:00Z", status: { detailedState: "Scheduled" },
      teams: { away: { team: { id: 136, name: "Seattle Mariners" } }, home: { team: { id: 1, name: "Opponent" } } },
    }] }] });
    throw new Error(url);
  };
  const cache = Object.fromEntries(["rosters", "history", "events", "NFL", "WNBA", "Golf", "Golf fields", "Tennis fields"]
    .map((key) => [key, now.getTime()]));
  const warn = vi.fn();
  await refreshCalendar({ get } as unknown as PoliteClient, data, cache, now, warn);
  expect(warn).not.toHaveBeenCalled();
  expect(data.pros.NBA?.events[0]?.athletes).toEqual(["Dillon Mitchell", "Former Player"]);
  expect(data.pros.MLB?.events[0]?.athletes).toEqual(["Hoby Milner"]);
});

it("keeps new alumni searchable when the schedule fails without losing stored games", async () => {
  const events = [{ title: "Boston Celtics at Miami Heat", sport: "NBA", date: "2026-12-21", athletes: ["Dillon Mitchell"] }];
  const data: CalendarData = { events: [], rosters: {}, pros: { NBA: { names: [], events } } };
  const get = async (url: string) => {
    if (!url.endsWith("/players/nba")) throw new Error("offline");
    return { status: "ok", body: JSON.stringify({
      4907: { full_name: "Dillon Mitchell", college: "St. John's", team: "BOS", active: true },
    }) };
  };
  const cache = Object.fromEntries(["rosters", "events", "NFL", "WNBA", "MLB", "Golf", "Golf fields", "Tennis fields"]
    .map((key) => [key, now.getTime()]));
  await refreshCalendar({ get } as unknown as PoliteClient, data, cache, now, vi.fn());
  expect(data.pros.NBA).toEqual({ names: ["Dillon Mitchell"], events });
  // The directory arrived, so an unpublished schedule waits a day instead of downloading it again.
  expect(cache.NBA).toBe(now.getTime());
});
