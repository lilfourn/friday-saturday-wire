import { TRACKED_PEOPLE, type TrackedPerson } from "../config/people";
import { WESTLAKE_COACHES } from "../config/westlake-schedule";
import type { TeamEntities } from "./entities";
import type { TopicId } from "./types";

/** URL slug for a person: "T'Vondre Sweat" -> "tvondre-sweat". */
export function personSlug(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’.]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

interface Matcher {
  name: string;
  ambiguous: boolean;
  regexes: RegExp[];
  notWhen?: RegExp;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function compile(people: readonly TrackedPerson[]): Matcher[] {
  return people.map((p) => ({
    name: p.name,
    ambiguous: Boolean(p.ambiguous),
    // Whole words, case-sensitive: "Sark" never matches inside "Sarkisian", "Bijan" never "bijan".
    regexes: [p.name, ...(p.aliases ?? [])].map((phrase) => new RegExp(`(?<![\\p{L}\\p{N}'])${escape(phrase)}(?![\\p{L}\\p{N}])`, "u")),
    ...(p.notWhen?.length ? { notWhen: new RegExp(p.notWhen.map(escape).join("|"), "gu") } : {}),
  }));
}

let matchers: Matcher[] | undefined;

/**
 * Tracked people (src/config/people.ts) named in the title or snippet, in order of first
 * mention. A story with no topic (`topical: false`) must be about the person: only its title
 * counts, and names marked ambiguous are skipped.
 */
export function matchTrackedPeople(
  title: string,
  snippet: string | undefined,
  topical: boolean,
  people: readonly TrackedPerson[] = TRACKED_PEOPLE,
): string[] {
  const list = people === TRACKED_PEOPLE ? (matchers ??= compile(people)) : compile(people);
  const text = (topical && snippet ? `${title}\n${snippet}` : title).replace(/’/g, "'");
  const found: [string, number][] = [];
  for (const m of list) {
    if (m.ambiguous && !topical) continue;
    // Blank phrases like an award named for the person, keeping offsets for the mention order.
    const own = m.notWhen ? text.replace(m.notWhen, (s) => " ".repeat(s.length)) : text;
    let at = -1;
    for (const re of m.regexes) {
      const i = own.search(re);
      if (i >= 0 && (at < 0 || i < at)) at = i;
    }
    if (at >= 0) found.push([m.name, at]);
  }
  return found.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([name]) => name);
}

/** A person who can get a ring: tracked, on the Texas football roster or staff, or a Westlake coach. */
export interface PersonEntry {
  name: string;
  slug: string;
  /** Under the ring. */
  short: string;
  role: string;
  topic: TopicId;
}

const SUFFIX = /\s+(Jr\.?|Sr\.?|II|III|IV|V)$/i;
const lastName = (name: string) => name.replace(SUFFIX, "").split(/\s+/).pop()!;

/** Every person by entity name. Tracked entries win over the roster's, for their role and short name. */
export function peopleDirectory(team: TeamEntities, westlakeCoaches: readonly string[] = WESTLAKE_COACHES): Map<string, PersonEntry> {
  const byName = new Map<string, PersonEntry>();
  const add = (entry: Omit<PersonEntry, "slug" | "short"> & { short?: string }) => {
    if (byName.has(entry.name)) return;
    byName.set(entry.name, { ...entry, slug: personSlug(entry.name), short: entry.short ?? lastName(entry.name) });
  };
  for (const p of TRACKED_PEOPLE) add({ name: p.name, role: p.role, topic: p.topic, ...(p.short ? { short: p.short } : {}) });
  for (const c of team.coaches) add({ name: c.name, role: c.title ? `Texas football: ${c.title}` : "Texas football coach", topic: "texas-football" });
  for (const p of team.players) {
    add({ name: p.name, role: ["Texas", p.position, p.jersey ? `#${p.jersey}` : undefined].filter(Boolean).join(" "), topic: "texas-football" });
  }
  for (const name of westlakeCoaches) add({ name, role: "Westlake football coach", topic: "westlake" });
  return byName;
}
