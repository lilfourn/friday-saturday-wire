import type { Coach, Player, ScheduleGame, TeamEntities } from "../entities";
import { collapseWhitespace } from "../text";
import type { FetchState } from "./http";
import type { PoliteClient } from "./polite";

/**
 * Texas Athletics runs on SIDEARM. Season ids change every year, so the schedule and roster
 * ids are looked up from /api/v2/sports and cached with TTLs + HTTP validators. Robots-allowed;
 * SIDEARM terms are personal, non-commercial use.
 */
export const SIDEARM_BASE = "https://texaslonghorns.com";

const HOUR_MS = 60 * 60 * 1000;
/** Season ids change at most once a year. */
export const SIDEARM_SPORTS_TTL_MS = 24 * HOUR_MS;
/** Roster and coaching staff change rarely. */
export const SIDEARM_ROSTER_TTL_MS = 6 * HOUR_MS;
/** Schedule refreshes every 6 h normally, and hourly within ±18 h of a scheduled game. */
export const SIDEARM_SCHEDULE_TTL_MS = 6 * HOUR_MS;
export const SIDEARM_GAMEDAY_SCHEDULE_TTL_MS = 1 * HOUR_MS;
const GAMEDAY_WINDOW_MS = 18 * HOUR_MS;

export interface SidearmCache {
  sports?: FetchState & { scheduleId?: number; rosterId?: number; checkedAt?: string };
  schedule?: FetchState & { checkedAt?: string };
  roster?: FetchState & { checkedAt?: string };
}

export interface FetchTeamOptions {
  previous?: SidearmCache;
  existingTeam?: TeamEntities;
  existingSchedule?: ScheduleGame[];
  now?: Date;
  force?: boolean;
  /** Override API origin (defaults to SIDEARM_BASE; useful in tests). */
  baseUrl?: string;
}

export interface FetchTeamResult {
  entities: TeamEntities;
  schedule: ScheduleGame[];
  state: SidearmCache;
  changed: boolean;
  skipped: boolean;
}

type Json = Record<string, unknown>;

function str(value: unknown): string {
  return typeof value === "string" ? collapseWhitespace(value) : typeof value === "number" ? String(value) : "";
}

function obj(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

function list(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter((v): v is Json => !!v && typeof v === "object") : [];
}

export function findSport(sports: unknown, shortName: string): { scheduleId: number; rosterId: number } {
  const sport = list(sports).find((s) => s.globalSportShortName === shortName || s.shortName === shortName);
  const scheduleId = Number(sport?.scheduleId);
  const rosterId = Number(sport?.rosterId);
  if (!sport || !scheduleId || !rosterId) throw new Error(`no ${shortName} schedule or roster in /api/v2/sports`);
  return { scheduleId, rosterId };
}

function byName<T extends { name: string }>(a: T, b: T): number {
  return a.name.localeCompare(b.name);
}

export function parseRoster(roster: unknown): Pick<TeamEntities, "players" | "coaches"> {
  const data = obj(roster);
  const players: Player[] = list(data.players).flatMap((p) => {
    const name = collapseWhitespace(`${str(p.firstName)} ${str(p.lastName)}`);
    if (!name) return [];
    const position = str(p.positionShort) || str(obj(p.position).abbreviation);
    const jersey = str(p.jerseyNumber);
    const highSchool = str(p.highSchool);
    const hometown = str(p.hometown);
    return [
      {
        name,
        ...(position ? { position } : {}),
        ...(jersey ? { jersey } : {}),
        ...(highSchool ? { highSchool } : {}),
        ...(hometown ? { hometown } : {}),
      },
    ];
  });
  const coaches: Coach[] = list(data.coaches).flatMap((c) => {
    const name = collapseWhitespace(`${str(c.firstName)} ${str(c.lastName)}`);
    const title = str(c.title);
    return name ? [{ name, ...(title ? { title } : {}) }] : [];
  });
  return { players: players.sort(byName), coaches: coaches.sort(byName) };
}

const ZONE_FORMATS: Record<string, Intl.DateTimeFormat> = {
  ET: new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "shortOffset" }),
  CT: new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", timeZoneName: "shortOffset" }),
  MT: new Intl.DateTimeFormat("en-US", { timeZone: "America/Denver", timeZoneName: "shortOffset" }),
  PT: new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", timeZoneName: "shortOffset" }),
};

const FIXED_OFFSETS: Record<string, number> = {
  EST: -300,
  EDT: -240,
  CST: -360,
  CDT: -300,
  MST: -420,
  MDT: -360,
  PST: -480,
  PDT: -420,
};

function zoneOffsetMinutes(zone: string, instant: number): number {
  const fixed = FIXED_OFFSETS[zone];
  if (fixed !== undefined) return fixed;
  const format = ZONE_FORMATS[zone] ?? ZONE_FORMATS.CT!;
  const name = format.formatToParts(new Date(instant)).find((p) => p.type === "timeZoneName")?.value ?? "GMT-6";
  const offset = /GMT([+-]\d+)(?::(\d+))?/.exec(name);
  return offset ? Number(offset[1]) * 60 + Math.sign(Number(offset[1])) * Number(offset[2] ?? 0) : -360;
}

/** "2026-12-19" + "2:30 p.m. CT" (or ET/MT/PT, or "Noon") → the UTC instant, or undefined for "TBA". */
export function kickoffInstant(date: string, time: string): string | undefined {
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!day) return undefined;
  const trimmed = time.trim();
  let hour: number;
  let minute: number;
  let rest: string;
  const noon = /^noon\b/i.exec(trimmed);
  if (noon) {
    hour = 12;
    minute = 0;
    rest = trimmed.slice(noon[0].length);
  } else {
    const match = /^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?/i.exec(trimmed);
    if (!match) return undefined;
    const rawHour = Number(match[1]);
    minute = Number(match[2] ?? 0);
    if (rawHour < 1 || rawHour > 12 || minute > 59) return undefined;
    hour = rawHour % 12;
    if (match[3]!.toLowerCase() === "p") hour += 12;
    rest = trimmed.slice(match[0].length);
  }
  const zone = /\b(E[SD]?T|C[SD]?T|M[SD]?T|P[SD]?T)\b/i.exec(rest)?.[1]?.toUpperCase() ?? "CT";
  const asUtc = Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]), hour, minute);
  // The offset at the wall-clock time read as UTC can be the wrong side of a DST change, so
  // look it up again at the first estimate.
  const estimate = asUtc - zoneOffsetMinutes(zone, asUtc) * 60_000;
  return new Date(asUtc - zoneOffsetMinutes(zone, estimate) * 60_000).toISOString();
}

export function parseSchedule(schedule: unknown): ScheduleGame[] {
  return list(obj(schedule).games)
    .flatMap((g): ScheduleGame[] => {
      const opponent = str(obj(g.opponent).title);
      const date = str(g.date).slice(0, 10);
      if (!opponent || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
      const indicator = str(g.locationIndicator);
      const location = indicator === "A" || indicator === "N" ? indicator : "H";
      const time = str(g.time);
      const kickoff = time ? kickoffInstant(date, time) : undefined;
      const result = obj(g.result);
      const status = str(result.status);
      const score = str(result.teamScore) && str(result.opponentScore) ? ` ${str(result.teamScore)}-${str(result.opponentScore)}` : "";
      const tv = str(obj(g.media).tv);
      const venue = str(g.location);
      const event = str(obj(g.tournament).title);
      return [
        {
          date,
          ...(time ? { time } : {}),
          ...(kickoff ? { kickoff } : {}),
          opponent,
          location,
          ...(venue ? { venue } : {}),
          ...(status ? { result: `${status}${score}` } : {}),
          ...(tv ? { tv } : {}),
          ...(event ? { event } : {}),
        },
      ];
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.opponent.localeCompare(b.opponent));
}

function isFresh(checkedAt: string | undefined, ttlMs: number, nowMs: number): boolean {
  if (!checkedAt) return false;
  const ts = Date.parse(checkedAt);
  return !Number.isNaN(ts) && nowMs - ts < ttlMs;
}

/** True when `nowMs` is within ±18 h of any scheduled game, so scores and kickoff times stay fresh. */
export function isNearGame(schedule: readonly ScheduleGame[] | undefined, nowMs: number): boolean {
  if (!schedule || schedule.length === 0) return false;
  for (const game of schedule) {
    const instant = game.kickoff ? Date.parse(game.kickoff) : Date.parse(`${game.date}T18:00:00Z`);
    if (!Number.isNaN(instant) && Math.abs(nowMs - instant) <= GAMEDAY_WINDOW_MS) return true;
  }
  return false;
}

async function getJsonConditional(
  client: PoliteClient,
  url: string,
  previous?: FetchState,
): Promise<{ status: "not-modified" } | { status: "ok"; data: unknown; state: FetchState }> {
  const response = await client.get(url, "application/json", {
    purpose: "feed",
    maxBytes: 3_000_000,
    ...(previous ? { previous, trackContentHash: true } : { trackContentHash: true }),
  });
  if (response.status === "not-modified") return response;
  return { status: "ok", data: JSON.parse(response.body) as unknown, state: response.state };
}

/**
 * Roster, staff and schedule for one sport from the SIDEARM API.
 * Uses TTL caching (24h sport IDs, 6h roster, 6h/1h-gameday schedule) and conditional GETs
 * whenever stored team/schedule data and previous cache state are supplied.
 */
export async function fetchTeam(
  client: PoliteClient,
  shortName = "football",
  options: FetchTeamOptions = {},
): Promise<FetchTeamResult> {
  const { previous, existingTeam, existingSchedule, now = new Date(), force = false, baseUrl = SIDEARM_BASE } = options;
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  const hasTeam = Boolean(existingTeam && (existingTeam.players.length > 0 || existingTeam.coaches.length > 0));
  const hasSchedule = Boolean(existingSchedule && existingSchedule.length > 0);
  const scheduleTtl = isNearGame(existingSchedule, nowMs) ? SIDEARM_GAMEDAY_SCHEDULE_TTL_MS : SIDEARM_SCHEDULE_TTL_MS;

  const needSchedule = force || !hasSchedule || !isFresh(previous?.schedule?.checkedAt, scheduleTtl, nowMs);
  const needRoster = force || !hasTeam || !isFresh(previous?.roster?.checkedAt, SIDEARM_ROSTER_TTL_MS, nowMs);

  const nextState: SidearmCache = {
    ...(previous?.sports ? { sports: { ...previous.sports } } : {}),
    ...(previous?.schedule ? { schedule: { ...previous.schedule } } : {}),
    ...(previous?.roster ? { roster: { ...previous.roster } } : {}),
  };

  if (!needSchedule && !needRoster) {
    return {
      entities: existingTeam!,
      schedule: existingSchedule!,
      state: nextState,
      changed: false,
      skipped: true,
    };
  }

  const sportsUrl = `${baseUrl}/api/v2/sports`;
  const resolveSportIds = async (allowCached: boolean): Promise<{ scheduleId: number; rosterId: number; fromCache: boolean }> => {
    const prevSports = previous?.sports;
    if (
      allowCached &&
      !force &&
      prevSports?.url === sportsUrl &&
      prevSports.scheduleId &&
      prevSports.rosterId &&
      isFresh(prevSports.checkedAt, SIDEARM_SPORTS_TTL_MS, nowMs)
    ) {
      return { scheduleId: prevSports.scheduleId, rosterId: prevSports.rosterId, fromCache: true };
    }
    const canReuseIds = Boolean(prevSports?.url === sportsUrl && prevSports.scheduleId && prevSports.rosterId);
    const res = await getJsonConditional(client, sportsUrl, allowCached && canReuseIds ? prevSports : undefined);
    if (res.status === "not-modified" && prevSports?.scheduleId && prevSports.rosterId) {
      nextState.sports = { ...prevSports, checkedAt: nowIso };
      return { scheduleId: prevSports.scheduleId, rosterId: prevSports.rosterId, fromCache: false };
    }
    if (res.status !== "ok") throw new Error("unexpected not-modified for /api/v2/sports");
    const ids = findSport(res.data, shortName);
    nextState.sports = { ...res.state, ...ids, checkedAt: nowIso };
    return { ...ids, fromCache: false };
  };

  let { scheduleId, rosterId, fromCache: usedCachedIds } = await resolveSportIds(true);

  let schedule = existingSchedule ?? [];
  let players = existingTeam?.players ?? [];
  let coaches = existingTeam?.coaches ?? [];
  let changed = false;

  const loadSchedule = async (id: number, allowConditional: boolean) => {
    const url = `${baseUrl}/api/v2/Schedule/${id}`;
    const res = await getJsonConditional(client, url, allowConditional && hasSchedule ? previous?.schedule : undefined);
    if (res.status === "not-modified") {
      if (previous?.schedule) nextState.schedule = { ...previous.schedule, checkedAt: nowIso };
      return;
    }
    schedule = parseSchedule(res.data);
    nextState.schedule = { ...res.state, checkedAt: nowIso };
    changed = true;
  };

  const loadRoster = async (id: number, allowConditional: boolean) => {
    const url = `${baseUrl}/api/v2/Rosters/${id}`;
    const res = await getJsonConditional(client, url, allowConditional && hasTeam ? previous?.roster : undefined);
    if (res.status === "not-modified") {
      if (previous?.roster) nextState.roster = { ...previous.roster, checkedAt: nowIso };
      return;
    }
    ({ players, coaches } = parseRoster(res.data));
    nextState.roster = { ...res.state, checkedAt: nowIso };
    changed = true;
  };

  const fetchWithStaleIdRetry = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (error) {
      if (usedCachedIds && error instanceof Error && error.message === "HTTP 404") {
        // Season IDs rolled over while cached: refresh /api/v2/sports once and retry.
        ({ scheduleId, rosterId, fromCache: usedCachedIds } = await resolveSportIds(false));
        await fn();
      } else {
        throw error;
      }
    }
  };

  if (needSchedule) await fetchWithStaleIdRetry(() => loadSchedule(scheduleId, !force));
  if (needRoster) await fetchWithStaleIdRetry(() => loadRoster(rosterId, !force));

  const opponents = [...new Set(schedule.map((g) => g.opponent))].sort((a, b) => a.localeCompare(b));
  return { entities: { players, coaches, opponents }, schedule, state: nextState, changed, skipped: false };
}
