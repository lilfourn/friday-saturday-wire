import type { CalendarEvent } from "../calendar";
import { attr, findAll, parseHtml, textContent } from "./dom";
import { atpPlayers, atpSchedule, lpgaPlayers, lpgaSchedule, LPGA, TENNIS } from "./tour-pages";
import type { PoliteClient } from "./polite";

const PGA = "https://www.pgatour.com";
const WTA = "https://api.wtatennis.com/tennis/tournaments";
const tours = ["", "/pgatour-champions", "/korn-ferry-tour"];
const normalize = (name: string) => name.normalize("NFD").replace(/[\p{M}.'’]/gu, "").replaceAll("-", " ").trim().toLowerCase();
const shift = (date: string, days: number) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);

export interface Tournament extends CalendarEvent {
  endDate: string;
  fieldUrl: string;
  fieldId: string;
  sport: "Golf" | "Tennis";
}

interface GolfSchedule {
  season: number;
  tournaments: {
    tournamentId: string;
    name: string;
    displayDate: string;
    status: string;
    courseData?: { city: string; stateCode?: string; countryCode: string };
  }[];
}

// Read the public schedule and field embedded in the tour's rendered pages. Other page
// sections include former champions and unrelated live leaderboards.
function tourQuery<T>(doc: ReturnType<typeof parseHtml>, key: string): T {
  const script = findAll(doc, (e) => attr(e, "id") === "__NEXT_DATA__")[0];
  const queries = script && JSON.parse(textContent(script)).props?.pageProps?.dehydratedState?.queries;
  const data = queries?.find((q: { queryKey: string[] }) => q.queryKey[0] === key)?.state?.data;
  if (!data) throw new Error(`missing PGA ${key}`);
  return data;
}

/** `skip` receives each tournament left out because its dates or field link could not be read. */
export function golfSchedule(html: string, year: number, today: string, until: string,
  skip: (tournamentId: string, message: string) => void = () => undefined): Tournament[] {
  const doc = parseHtml(html);
  const schedule = tourQuery<GolfSchedule>(doc, "schedule");
  if (Number(schedule.season) !== year || !schedule.tournaments.length) throw new Error("missing PGA season");
  const paths = findAll(doc, (e) => e.tagName === "a").map((e) => attr(e, "href"));
  return schedule.tournaments.flatMap(({ tournamentId, name, displayDate, status, courseData }) => {
    if (/cancel|completed/i.test(status)) return [];
    // One odd entry (dates to be announced, an off-site team event) must not cost the tour its schedule.
    const parts = /^(\w+) (\d+)\s*[-–]\s*(?:(\w+) )?(\d+)$/.exec(displayDate);
    const first = parts ? Date.parse(`${parts[1]} ${parts[2]}, ${year} UTC`) : NaN;
    const last = parts ? Date.parse(`${parts[3] ?? parts[1]} ${parts[4]}, ${year} UTC`) : NaN;
    if (Number.isNaN(first) || Number.isNaN(last)) {
      skip(tournamentId, `unknown PGA dates for ${name}: ${displayDate}`);
      return [];
    }
    const date = new Date(first).toISOString().slice(0, 10);
    const endDate = new Date(last).toISOString().slice(0, 10);
    if (date > until || endDate < today) return [];
    const path = paths.find((p) => p.includes("/tournaments/") && p.split("/").includes(tournamentId));
    if (!path?.startsWith("/")) {
      skip(tournamentId, `missing PGA field link for ${name}`);
      return [];
    }
    const fieldUrl = PGA + path.slice(0, path.indexOf("/" + tournamentId)) + "/" + tournamentId + "/field";
    const venue = [courseData?.city, courseData?.stateCode || courseData?.countryCode].filter(Boolean).join(", ");
    return [{ date, endDate, sport: "Golf", title: name, venue, fieldUrl, fieldId: tournamentId }];
  });
}

interface TennisSchedule {
  content: {
    tournamentGroup: { id: number; name: string };
    year: number;
    title: string;
    city: string;
    startDate: string;
    endDate: string;
    status: string;
  }[];
}

function tennisSchedule(body: string, today: string, until: string): Tournament[] {
  const { content }: TennisSchedule = JSON.parse(body);
  return content.flatMap(({ tournamentGroup, year, title, city, startDate, endDate, status }) => {
    if (endDate < today || startDate > until || /cancel/i.test(status)) return [];
    const slug = normalize(tournamentGroup.name || city).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const fieldUrl = `https://www.wtatennis.com/tournaments/${tournamentGroup.id}/${slug}/${year}/player-list`;
    const [name, venue] = title.split(" - ");
    return [{ sport: "Tennis", date: startDate, endDate, title: name || tournamentGroup.name,
      venue: venue || city, fieldId: `${tournamentGroup.id}/${year}`, fieldUrl }];
  });
}

interface GolfField {
  id: string;
  players: { firstName: string; lastName: string; alternate: boolean; withdrawn: boolean; status: string }[];
}
interface TennisField {
  events: { eventPlayers: { players: { fullName: string }[]; entryType: string }[] }[];
}

export function matchField(event: Tournament, body: string, names: string[]): CalendarEvent | undefined {
  const known = new Map(names.map((name) => [normalize(name), name]));
  const entries = new Map<string, boolean>();
  function add(fullName: string, qualifying = false) {
    const name = known.get(normalize(fullName));
    if (name) entries.set(name, qualifying && entries.get(name) !== false);
  }
  if (event.tour) {
    const players = event.tour === "LPGA" ? lpgaPlayers(body, event) : atpPlayers(body);
    for (const name of players) add(name);
  } else if (event.sport === "Golf") {
    const field = tourQuery<GolfField>(parseHtml(body), "field");
    if (field.id !== event.fieldId) throw new Error("wrong PGA field");
    for (const p of field.players) {
      if (!p.alternate && !p.withdrawn && p.status === "IN") add(p.firstName + " " + p.lastName);
    }
  } else {
    const field: TennisField = JSON.parse(body);
    for (const draw of field.events) {
      for (const entry of draw.eventPlayers) {
        if (/^(ALT|WD|W\/D)$/i.test(entry.entryType)) continue;
        for (const player of entry.players) add(player.fullName, entry.entryType === "Q");
      }
    }
  }
  const athletes = [...entries.keys()].sort();
  const qualifying = athletes.filter((name) => entries.get(name));
  if (athletes.length) return { ...event, athletes, ...(qualifying.length && { qualifying }) };
}

export async function tournaments(client: Pick<PoliteClient, "get">, sport: "Golf" | "Tennis", names: string[],
  today: string, previous: CalendarEvent[], warn: (message: string) => void, atpNames = names): Promise<CalendarEvent[]> {
  const until = shift(today, 35);
  async function read(url: string) {
    const html = !url.startsWith(WTA);
    const res = await client.get(url, html ? "text/html" : "application/json", { purpose: html ? "crawl" : "feed" });
    if (res.status !== "ok") throw new Error("missing tournament response");
    return res.body;
  }
  const events = new Map<string, CalendarEvent>();
  const prior = previous.filter((e) => e.endDate && e.endDate >= today);
  const keep = (e: CalendarEvent) => events.set(e.fieldId!, e);
  const fields: Tournament[] = [];
  const extra = async () => {
    const tour = sport === "Golf" ? "LPGA" : "ATP";
    try {
      if (tour === "LPGA") return lpgaSchedule(await read(LPGA));
      const draws = new Map<string, Tournament>();
      for (let month = today.slice(0, 7); month <= until.slice(0, 7); month = shift(month + "-01", 32).slice(0, 7)) {
        const url = `${TENNIS}?year=${month.slice(0, 4)}&month=${month.slice(5)}`;
        for (const event of atpSchedule(await read(url), month)) draws.set(event.fieldId, event);
      }
      return [...draws.values()];
    } catch (error) {
      warn(`calendar ${tour}: ${error}`);
      prior.filter((e) => e.tour === tour).forEach(keep);
      return [];
    }
  };
  const extraFields = extra();
  if (sport === "Tennis") {
    const url = `${WTA}/?page=0&pageSize=100&from=${shift(today, -21)}&to=${until}`;
    try {
      fields.push(...tennisSchedule(await read(url), today, until));
    } catch (error) {
      warn(`calendar WTA: ${error}`);
      prior.filter((e) => !e.tour).forEach(keep);
    }
  } else {
    for (const year of new Set([today.slice(0, 4), until.slice(0, 4)])) {
      for (const tour of tours) {
        const url = `${PGA}${tour}/schedule/${year}`;
        try {
          fields.push(...golfSchedule(await read(url), Number(year), today, until, (id, message) => {
            warn(`calendar ${url}: ${message}`);
            // Keep the entries already stored for the tournament that could not be read.
            prior.filter((e) => e.fieldId === id).forEach(keep);
          }));
        } catch (error) {
          warn(`calendar ${url}: ${error}`);
          prior.filter((e) => e.fieldUrl?.startsWith(PGA + tour + "/tournaments/" + year + "/")).forEach(keep);
        }
      }
    }
  }
  fields.push(...(await extraFields).filter((event) => event.endDate >= today && event.date <= until));
  await Promise.all(fields.map(async (event) => {
    try {
      const body = await read(event.tour || sport === "Golf" ? event.fieldUrl : `${WTA}/${event.fieldId}/players`);
      const match = matchField(event, body, event.tour === "ATP" ? atpNames : names);
      if (match) keep(match);
    } catch (error) {
      // The WTA returns 404 before publishing entries. A failed read is not a withdrawal.
      const stored = prior.find((e) => e.fieldId === event.fieldId);
      if (stored) keep(stored);
      if (stored || String(error) !== "Error: HTTP 404") warn(`calendar ${event.title}: ${error}`);
    }
  }));
  return [...events.values()].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}
