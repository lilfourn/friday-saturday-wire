import { tournaments } from "./tournaments";
import { PRO_TEAMS } from "../../config/pro-teams";
import { backfill, registerSports, type Sport } from "./alumni";
import { centralDate, pastPlayers, type CalendarData, type CalendarEvent } from "../calendar";
import { kickoffInstant, parseRoster, SIDEARM_BASE } from "./sidearm";
import type { PoliteClient } from "./polite";

// Sleeper omits some LPGA alumni and has no college affiliations for tennis.
const LPGA_ALUMNI = ["Kaitlyn Papp", "Emilee Hoffman", "Sophie Guo", "Bertine Strauss"];
const WTA_ALUMNI = ["Peyton Stearns", "Lulu Sun", "Bianca Turati", "Anna Turati", "Fernanda Labrana"];
const ATP_ALUMNI = [
  "Eliot Spizzirri", "Cleeve Harper", "Christian Sigsgaard", "Micah Braswell", "Richard Ciamarra",
  "Siem Woldeab", "Yuya Ito", "Harrison Scott", "Leonardo Telles",
];

function timed(start: string) {
  const instant = new Date(start);
  return { start: instant.toISOString(), date: centralDate(instant) };
}

const stamp = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)Z)?$/;
const shiftDay = (date: string, days: number) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);

/** SIDEARM's composite calendar includes multi-day meets and next season's announced dates. */
export function collegeEvents(body: string): CalendarEvent[] {
  if (!body.includes("END:VCALENDAR")) throw new Error("incomplete Texas calendar");
  const events = new Map<string, CalendarEvent>();
  for (const block of body.replace(/\r?\n[ \t]/g, "").split("BEGIN:VEVENT").slice(1)) {
    const field = (name: string) => block.match(new RegExp("^" + name + "(?:;[^:]*)?:(.*)$", "m"))?.[1]
      ?.replace(/\\([,;])/g, "$1").trim() ?? "";
    const summary = field("SUMMARY").match(/University of Texas (.+?) (vs|at) (.+)/);
    const dt = field("DTSTART").match(stamp);
    const end = field("DTEND").match(stamp);
    if (!summary || !dt || field("STATUS") === "CANCELLED" || /cancelled|canceled|postponed/i.test(field("SUMMARY"))) continue;
    const date = `${dt[1]}-${dt[2]}-${dt[3]}`;
    const venue = field("LOCATION");
    const tv = field("DESCRIPTION").split("\\n").find((s) => s.startsWith("TV: "))?.slice(4);
    const title = `Texas ${summary[2]} ${summary[3]}`.replace(/ - presented by .*/i, "");
    const when = dt[4] ? timed(`${date}T${dt[4]}:${dt[5]}:${dt[6]}Z`) : { date };
    // SIDEARM ends a one-day listing on the next date but gives a longer meet its actual last day
    // (`enddate` in its schedule API), so a two-day date-only meet reads as one day. A timed
    // DTEND marks a meet only when it runs a day or longer.
    let endDate: string | undefined;
    if (end && !end[4]) {
      const last = `${end[1]}-${end[2]}-${end[3]}`;
      if (last > shiftDay(date, 1)) endDate = last;
    } else if (end && "start" in when) {
      const finish = Date.parse(`${end[1]}-${end[2]}-${end[3]}T${end[4]}:${end[5]}:${end[6]}Z`);
      if (finish - Date.parse(when.start) >= 86400000) endDate = centralDate(new Date(finish - 1));
    }
    events.set(field("UID") || field("SUMMARY") + dt[0], {
      sport: summary[1]!, title, ...when, ...(endDate && endDate > when.date && { endDate }),
      ...(venue && { venue }), ...(tv && { tv }),
    });
  }
  if (!events.size) throw new Error("no Texas events");
  return [...events.values()];
}

interface Player {
  player_id?: string;
  full_name: string;
  high_school?: string;
  college?: string;
  active: boolean;
  team?: string;
  metadata?: { college?: string; mlbam_id?: string };
}
interface Fixture {
  DateUtc: string;
  HomeTeam: string;
  AwayTeam: string;
  Location: string;
}

export function teamEvents(sport: string, fixtures: Fixture[], teams: Map<string, string[]>): CalendarEvent[] {
  if (!fixtures.length) throw new Error("empty schedule");
  return fixtures.flatMap(({ DateUtc, HomeTeam, AwayTeam, Location }) => {
    const athletes = [...(teams.get(AwayTeam) ?? []), ...(teams.get(HomeTeam) ?? [])];
    if (!athletes.length) return [];
    const when = timed(DateUtc.replace(" ", "T"));
    return [{ sport, ...when, title: `${AwayTeam} at ${HomeTeam}`, athletes, ...(Location && { venue: Location }) }];
  });
}

/** nflverse publishes Eastern kickoff times. Only the first ten, unquoted CSV columns are needed. */
export function footballEvents(csv: string, teams: Map<string, string[]>, today: string): CalendarEvent[] {
  if (!csv.startsWith("game_id,season,game_type,week,gameday,weekday,gametime,away_team,away_score,home_team,")) {
    throw new Error("unknown NFL schedule format");
  }
  const club = (code: string) => PRO_TEAMS.NFL![code === "LA" ? "LAR" : code];
  const games = csv.split("\n").slice(1).map((line) => line.split(",", 10)).filter((g) => g[4] && g[4] >= today.slice(0, 4) + "-01-01");
  // Week 18 has placeholder 1 p.m. slots until the league assigns its Saturday and Sunday games.
  const assigned = new Set(games.filter((g) => g[3] === "18" && g[6] !== "13:00").map((g) => g[1]));
  return games.flatMap(([, season, , week, date, , time, away, , home]) => {
    if (!date || date < today || !away || !home) return [];
    const visitor = club(away);
    const host = club(home);
    if (!visitor || !host) return [];
    const athletes = [...(teams.get(visitor) ?? []), ...(teams.get(host) ?? [])];
    if (!athletes.length) return [];
    const [hour = 0, minute = 0] = (time ?? "").split(":").map(Number);
    const start = time && !(week === "18" && !assigned.has(season))
      ? kickoffInstant(date, `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"} ET`) : undefined;
    return [{ sport: "NFL", title: `${visitor} at ${host}`, athletes, ...(start ? timed(start) : { date }) }];
  });
}

type Read = (url: string) => Promise<string>;
const mlb = "https://statsapi.mlb.com/api/v1";
interface BaseballGame {
  gameDate: string;
  officialDate: string;
  status: { detailedState: string; startTimeTBD: boolean };
  teams: Record<"away" | "home", { team: { id: number; name: string } }>;
}

async function baseball(read: Read, players: Player[], year: number) {
  const { people }: {people: {id: number; currentTeam?: {id: number}}[]} = JSON.parse(
    await read(mlb + "/sports/1/players?fields=people,id,fullName,currentTeam,active"));
  const clubs = new Map(people.map((p) => [p.id, p.currentTeam?.id]));
  const teams = new Map<number, string[]>();
  for (const player of players) {
    // Sleeper has no MLBAM link for Milner. Use his MLB identifier, never a name-only join.
    const mlbam = player.metadata?.mlbam_id ?? (player.player_id === "2110" && player.full_name === "Hoby Milner" ? "571948" : undefined);
    const id = clubs.get(Number(mlbam));
    if (id) teams.set(id, [...(teams.get(id) ?? []), player.full_name]);
  }
  if (!teams.size) throw new Error("no MLB roster matches");
  const { dates }: { dates: {games: BaseballGame[]}[] } = JSON.parse(await read(
    mlb + "/schedule?sportId=1&season=" + year + "&fields=dates,games,gamePk,gameDate,officialDate,status,startTimeTBD,detailedState,teams,away,home,team,id,name"));
  if (!dates.length) throw new Error("empty MLB schedule");
  return dates.flatMap((day) => day.games.flatMap(({ gameDate, officialDate, status, teams: { away, home } }) => {
    const athletes = [...(teams.get(away.team.id) ?? []), ...(teams.get(home.team.id) ?? [])];
    if (!athletes.length || /postponed|cancel/i.test(status.detailedState)) return [];
    return [{ sport: "MLB", title: `${away.team.name} at ${home.team.name}`, athletes,
      ...(status.startTimeTBD ? { date: officialDate } : timed(gameDate)) }];
  }));
}

const collegeSport: Record<string, string> = {
  NFL: "Football", NBA: "Men's Basketball", WNBA: "Women's Basketball", MLB: "Baseball",
};

// Sleeper lists only the final college. These transfers also changed high schools or
// lack consistent school names across the two directories. IDs are league-specific.
const transfers: Record<string, Record<string, string>> = {
  NBA: { "2712": "Jaylon Tyson", "4907": "Dillon Mitchell" },
  NFL: { "6841": "Jordan Elliott", "11934": "Tyler Owens", "13074": "Isaiah Neyor", "13380": "Brenen Thompson" },
  WNBA: { "1386": "Celeste Taylor", "1480": "DeYona Gaston" },
};

function school(value: string) {
  return value.toLowerCase().replace(/\s*\([a-z]{2}\)$/, "").replace(/\b(high school|hs)$/, "").trim();
}

async function proSeason(read: Read, sport: string, today: string, data: CalendarData, downloaded: () => void) {
  const roster: Record<string, Player> = JSON.parse(await read("https://api.sleeper.app/v1/players/" + sport.toLowerCase()));
  downloaded();
  const schools = data.history?.[collegeSport[sport] ?? ""]?.schools;
  const players = Object.entries(roster).filter(([id, p]) => {
    if (!p.full_name) return false;
    if (p.college === "Texas" || p.metadata?.college === "Texas" || transfers[sport]?.[id] === p.full_name) return true;
    const hs = schools?.[p.full_name];
    return hs && p.high_school && school(hs) && school(hs) === school(p.high_school);
  }).map(([, p]) => p)
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
  if (!players.length) throw new Error("no Texas alumni");
  const names = [...new Set(players.map((p) => p.full_name))];
  // The player directory can refresh even while next season's fixtures are unpublished.
  data.pros[sport] = { names, events: data.pros[sport]?.events ?? [] };
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (sport === "Golf") return { names: [...new Set([...names, ...LPGA_ALUMNI])].sort(), events: [] };
  if (sport === "MLB") return { names, events: await baseball(read, players, year + Number(month === 12)) };
  const teams = new Map<string, string[]>();
  for (const p of players) {
    const team = p.active && p.team && PRO_TEAMS[sport]![p.team];
    if (team) teams.set(team, [...(teams.get(team) ?? []), p.full_name]);
  }
  if (!teams.size) throw new Error("no active teams");
  if (sport === "NFL") {
    const csv = await read("https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv");
    return { names, events: footballEvents(csv, teams, today) };
  }
  const season = sport === "WNBA" ? year : year - Number(month < 7);
  const fixtures = JSON.parse(await read(`https://fixturedownload.com/feed/json/${sport.toLowerCase()}-${season}`));
  return { names, events: teamEvents(sport, fixtures, teams) };
}

export type CalendarCache = Record<string, number>;

/**
 * Refreshes `data` in place, one source at a time, so a caller can read it while slow hosts are
 * still pending. Once `signal` aborts, queued requests are dropped and every unfinished source
 * keeps its stored data and stays due for the next run.
 */
export async function refreshCalendar(source: Pick<PoliteClient, "get">, data: CalendarData, cache: CalendarCache,
  now: Date, report: (message: string) => void, signal?: AbortSignal) {
  const today = centralDate(now);
  const stopped = () => signal?.aborted ?? false;
  const client: Pick<PoliteClient, "get"> = {
    get: (url, accept, options) => source.get(url, accept, { ...options, ...(signal && { signal }) }),
  };
  const warn = (message: string) => { if (!stopped()) report(message); };
  const read: Read = async (url) => {
    const res = await client.get(url, "*/*", { purpose: "feed", maxBytes: 24_000_000 });
    if (res.status !== "ok") throw new Error("missing response");
    return res.body;
  };
  // Scheduled runs start a few minutes early or late. Without slack, a check due every N hours
  // slips to the following run: 0.5 hours becomes 0.4, 2 hours becomes 1.75.
  const due = (key: string, hours = 24) =>
    now.getTime() - (cache[key] ?? 0) >= (hours - Math.min(0.25, hours / 5)) * 3600000;
  async function update(key: string, task: () => Promise<void>) {
    try {
      await task();
      if (!stopped()) cache[key] = now.getTime();
    } catch (error) {
      if (stopped()) return;
      warn(`calendar ${key}: ${error} (keeping stored data)`);
    }
  }
  const future = (event: CalendarEvent) => (event.endDate ?? event.date) >= today;
  const leagues = Promise.all(["NFL", "NBA", "WNBA", "MLB", "Golf"].filter((sport) => due(sport)).map((sport) =>
    update(sport, async () => {
      // A schedule may be unpublished in the offseason, so a downloaded player directory is not
      // fetched again every poll. A failed download stays due for the next run.
      const season = await proSeason(read, sport, today, data, () => { if (!stopped()) cache[sport] = now.getTime(); });
      data.pros[sport] = { ...season, events: sport === "Golf" ? data.pros.Golf?.events ?? [] : season.events.filter(future) };
    })));
  // Texas Athletics allows one request every 30 seconds, shared with the official feeds.
  const texas = Promise.all([
    due("events", 2) && update("events", async () => {
      data.events = collegeEvents(await read(SIDEARM_BASE + "/calendar.ashx/calendar.ics?sport_id=0")).filter(future);
    }),
    due("rosters", 2) && update("rosters", async () => {
      const sports: Sport[] = JSON.parse(await read(SIDEARM_BASE + "/api/v2/sports"));
      const varsity = sports.filter((s) => s.rosterId && s.scheduleId && s.shortName !== "relays");
      registerSports(data, varsity);
      // SIDEARM requests are 30 seconds apart. Rotate the oldest rosters within the refresh job budget.
      const pending = varsity.filter((s) => s.shortName !== "football")
        .filter((s) => due(s.title) || !data.rosters[s.title])
        .sort((a, b) => (cache[a.title] ?? 0) - (cache[b.title] ?? 0));
      for (const s of pending.slice(0, 3)) {
        await update(s.title, async () => {
          const roster = parseRoster(JSON.parse(await read(SIDEARM_BASE + "/api/v2/Rosters/" + s.rosterId)));
          if (!roster.players.length) throw new Error("empty roster");
          data.rosters[s.title] = roster.players.map((p) => p.name);
        });
      }
    }),
  ]).then(async () => {
    if (data.history && !stopped() && due("history", 0.5)) await update("history", () => backfill(client, data, cache, now));
  });
  // Tour sites are separate hosts, so fields need only the golf directory, not the Texas queue.
  // They read the rosters and history stored so far.
  const fields = leagues.then(() => Promise.all((["Golf", "Tennis"] as const).map(async (sport) => {
    const key = sport + " fields";
    if (stopped() || !due(key, 6)) return;
    await update(key, async () => {
      const names = sport === "Golf"
        ? [...new Set([...(data.pros.Golf?.names ?? []), ...LPGA_ALUMNI])].sort()
        : [...WTA_ALUMNI, ...ATP_ALUMNI];
      const men = [...pastPlayers(data, "Men's " + sport), ...(data.rosters["Men's " + sport] ?? [])];
      const women = [...pastPlayers(data, "Women's " + sport), ...(data.rosters["Women's " + sport] ?? [])];
      // Grand Slam pages can carry both draws. Only men's entries belong in the ATP listing.
      const players = sport === "Tennis" ? [...WTA_ALUMNI, ...women] : [...names, ...men, ...women];
      const events = await tournaments(client, sport, players, today, data.pros[sport]?.events ?? [], warn, [...ATP_ALUMNI, ...men]);
      data.pros[sport] = { names, events };
    });
  })));
  await Promise.all([texas, fields]);
  if (stopped()) report("calendar: time budget spent (unfinished sources keep stored data and retry next run)");
  data.pros = Object.fromEntries(Object.entries(data.pros).sort(([a], [b]) => a.localeCompare(b)));
  return data;
}
