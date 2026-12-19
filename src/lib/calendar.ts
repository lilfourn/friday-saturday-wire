import type { RosterHistory } from "./sources/alumni";
import type { AthleteMatcher } from "./articles";
import { TIME_ZONE } from "../config/site";
import { TRACKED_PEOPLE } from "../config/people";

export interface CalendarEvent {
  date: string;
  start?: string;
  endDate?: string;
  tour?: "ATP" | "LPGA";
  fieldUrl?: string;
  fieldId?: string;
  qualifying?: string[];
  title: string;
  sport: string;
  venue?: string;
  tv?: string;
  athletes?: string[];
}

export interface CalendarData {
  history?: Record<string, RosterHistory>;
  rosters: Record<string, string[]>;
  events: CalendarEvent[];
  pros: Record<string, { names: string[]; events: CalendarEvent[] }>;
}

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE });
export const centralDate = (date: Date) => dayFormat.format(date);

export function pastPlayers(data: CalendarData, sport?: string): string[] {
  return Object.entries(data.history ?? {}).flatMap(([title, history]) =>
    !sport || title === sport || title === "Men's " + sport || title === "Women's " + sport
      ? Object.keys(history.schools) : []);
}

export function alumniNames(data: CalendarData, current: string[]): Set<string> {
  const legends = TRACKED_PEOPLE.filter((p) => p.group === "texas-legend" && p.name !== "Mack Brown");
  const names = new Set([...pastPlayers(data), ...legends.map((p) => p.name), ...Object.values(data.pros).flatMap((p) => p.names)]);
  for (const name of current) names.delete(name);
  return names;
}

export function upcoming(data: CalendarData, now: Date): CalendarEvent[] {
  const today = centralDate(now);
  return [...data.events, ...Object.values(data.pros).flatMap((p) => p.events)]
    .filter((event) => (event.endDate ?? event.date) >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? "Z").localeCompare(b.start ?? "Z") || a.title.localeCompare(b.title));
}

// League-specific matching keeps namesakes (for example, MLB's Jordan Hicks) out of alumni news.
export function athleteMatcher(data: CalendarData): AthleteMatcher {
  const compile = (names: string[]) => {
    const phrases = [...new Set(names)].filter((name) => name.includes(" "))
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    // A single expression eventually exceeds V8's regex size limit across decades of rosters.
    const patterns: RegExp[] = [];
    for (let i = 0; i < phrases.length; i += 500) {
      patterns.push(new RegExp(`(?<![\\p{L}\\p{N}'])(?:${phrases.slice(i, i + 500).join("|")})(?![\\p{L}\\p{N}])`, "gu"));
    }
    return (text: string) => patterns.flatMap((pattern) => text.match(pattern) ?? []);
  };
  const leagues = new Map(Object.entries(data.pros).map(([sport, group]) => [sport.toLowerCase(), compile(group.names)]));
  for (const sport of ["Soccer", "Golf", "Tennis"]) {
    leagues.set(sport.toLowerCase(), compile([...pastPlayers(data, sport), ...(data.pros[sport]?.names ?? [])]));
  }
  const all = compile([...pastPlayers(data), ...Object.values(data.rosters).flat(), ...Object.values(data.pros).flatMap((p) => p.names)]);
  return (feed, title, snippet, topics) => {
    // Westlake players are minors. A Westlake story takes no roster names unless it is also a Texas story.
    const texas = topics.includes("texas-football") || topics.includes("texas-athletics");
    if (topics.length && !texas) return [];
    const pattern = feed.peopleOnly ? leagues.get(feed.id.split("-").at(-1)!) : texas ? all : undefined;
    const text = (texas && snippet ? title + "\n" + snippet : title).replace(/’/g, "'");
    return [...new Set(pattern?.(text))];
  };
}
