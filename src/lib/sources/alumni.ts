import type { CalendarData } from "../calendar";
import { attr, findAll, parseHtml, textContent } from "./dom";
import type { PoliteClient } from "./polite";
import { parseRoster, SIDEARM_BASE } from "./sidearm";

export interface RosterHistory {
  slug: string;
  current: number;
  indexed?: number;
  pending: number[];
  completed: number[];
  // A full name alone is insufficient to identify a transfer in a pro directory.
  schools: Record<string, string>;
}

export interface Sport {
  title: string;
  shortName: string;
  globalSportNameSlug: string;
  rosterId: number;
  scheduleId: number;
}

// The season selector on the official roster page references values in Nuxt's indexed payload.
export function pastRosterIds(html: string, slug: string, current: number): number[] {
  const script = findAll(parseHtml(html), (e) => attr(e, "id") === "__NUXT_DATA__")[0];
  if (!script) throw new Error("missing roster index");
  const values = JSON.parse(textContent(script));
  const ids = new Set<number>();
  for (const row of values) {
    if (!row?.seasonTitle || values[row.globalSportNameSlug] !== slug) continue;
    const id = values[row.rosterId];
    if (Number.isSafeInteger(id) && id > 0) ids.add(id);
  }
  if (!ids.delete(current)) throw new Error("current roster missing from season selector");
  return [...ids];
}

export function registerSports(data: CalendarData, sports: Sport[]) {
  const history = data.history ??= {};
  for (const { title, globalSportNameSlug: slug, rosterId: current } of sports) {
    if (!slug) continue;
    const entry = history[title] ??= { slug, current, pending: [], completed: [], schools: {} };
    entry.slug = slug;
    entry.current = current;
  }
}

/** Spend at most one extra SIDEARM request per ingest. Rotate sports and retry failed seasons last. */
export async function backfill(client: Pick<PoliteClient, "get">, data: CalendarData, cache: Record<string, number>, now: Date) {
  const next = Object.entries(data.history ?? {})
    .filter(([, h]) => h.current !== h.indexed || h.pending.length)
    .sort(([a], [b]) => (cache["history " + a] ?? 0) - (cache["history " + b] ?? 0))[0];
  if (!next) return;
  const [sport, h] = next;
  cache["history " + sport] = now.getTime();
  if (h.indexed !== h.current) {
    const res = await client.get(SIDEARM_BASE + "/sports/" + h.slug + "/roster", "text/html",
      { purpose: "crawl", maxBytes: 8_000_000 });
    if (res.status !== "ok") throw new Error("missing " + sport + " season selector");
    h.pending = pastRosterIds(res.body, h.slug, h.current).filter((id) => !h.completed.includes(id));
    h.indexed = h.current;
    return;
  }
  const id = h.pending[0]!;
  try {
    const res = await client.get(SIDEARM_BASE + "/api/v2/Rosters/" + id, "application/json", { purpose: "feed" });
    if (res.status !== "ok") throw new Error("missing roster " + id);
    const raw = JSON.parse(res.body);
    const { players } = parseRoster(raw);
    if (raw.id !== id || raw.sport?.title !== sport || !players.length) throw new Error("invalid roster " + id);
    for (const { name, highSchool } of players) {
      if (!h.schools[name]) h.schools[name] = highSchool ?? "";
    }
    h.completed.push(id);
    h.pending.shift();
  } catch (error) {
    h.pending.push(h.pending.shift()!);
    throw error;
  }
}
