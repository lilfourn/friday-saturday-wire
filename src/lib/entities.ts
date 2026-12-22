import { classifyWordCode, isSafeWordCharAt, scanWordSpans, type WordSpans } from "./text";
import type { TopicId } from "./types";

export interface Player {
  name: string;
  position?: string;
  jersey?: string;
  highSchool?: string;
  hometown?: string;
}

export interface Coach {
  name: string;
  title?: string;
}

/** data/entities.json: the Texas football roster, staff and this season's opponents. */
export interface TeamEntities {
  players: Player[];
  coaches: Coach[];
  opponents: string[];
}

/**
 * Westlake High School entities. Coaches and opponents only: players are minors and never get
 * entity tags or pages.
 */
export interface WestlakeEntities {
  coaches: string[];
  opponents: string[];
}

/** data/schedule.json entries. */
export interface ScheduleGame {
  /** Local calendar date in Austin, YYYY-MM-DD. */
  date: string;
  /** Kickoff as published, e.g. "2:30 p.m. CT". */
  time?: string;
  /** Kickoff instant when the time is known. */
  kickoff?: string;
  opponent: string;
  /** Home, away or neutral site. */
  location: "H" | "A" | "N";
  venue?: string;
  /** "W 24-23", "L 17-34"; absent until played. */
  result?: string;
  tv?: string;
  /** Postseason or tournament name, e.g. "CFP First Round". */
  event?: string;
}

export const EMPTY_TEAM: TeamEntities = { players: [], coaches: [], opponents: [] };

const SUFFIX = /\s+(Jr\.?|Sr\.?|II|III|IV|V)$/i;

/** Very common surnames never match on their own; the full name is needed. */
const COMMON_SURNAMES = new Set(
  (
    "Smith Johnson Williams Brown Jones Garcia Miller Davis Rodriguez Martinez Hernandez Lopez Gonzalez Wilson " +
    "Anderson Thomas Taylor Moore Jackson Martin Lee Perez Thompson White Harris Sanchez Clark Ramirez Lewis " +
    "Robinson Walker Young Allen King Wright Scott Torres Nguyen Hill Flores Green Adams Nelson Baker Hall " +
    "Rivera Campbell Mitchell Carter Roberts Gomez Phillips Evans Turner Diaz Parker Cruz Edwards Collins " +
    "Reyes Stewart Morris Morales Murphy Cook Rogers Gutierrez Ortiz Morgan Cooper Peterson Bailey Reed Kelly " +
    "Howard Ramos Kim Cox Ward Richardson Watson Brooks Chavez Wood James Bennett Gray Mendoza Ruiz Hughes " +
    "Price Alvarez Castillo Sanders Patel Myers Long Ross Foster Jimenez Powell Jenkins Perry Russell Sullivan " +
    "Bell Coleman Butler Henderson Barnes Gonzales Fisher Vasquez Simmons Romero Jordan Patterson Alexander " +
    "Hamilton Graham Reynolds Griffin Wallace Moreno West Cole Hayes Bryant Herrera Gibson Ellis Tran Medina " +
    "Aguilar Stevens Murray Ford Castro Marshall Owens Harrison Fernandez McDonald Woods Washington Kennedy " +
    "Wells Vargas Henry Chen Freeman Webb Tucker Guzman Burns Crawford Olson Simpson Porter Hunter Gordon " +
    "Mendez Silva Shaw Snyder Mason Dixon Munoz Hunt Hicks Holmes Palmer Wagner Black Robertson Boyd Rose " +
    "Stone Salazar Fox Warren Mills Meyer Rice Schmidt Garza Daniels Ferguson Nichols Stephens Soto Weaver " +
    "Ryan Gardner Payne Grant Dunn Kelley Spencer Hawkins Arnold Pierce Vazquez Hansen Peters Santos Hart " +
    "Bradley Knight Elliott Cunningham Duncan Armstrong Hudson Carroll Lane Riley Andrews Alvarado Ray Delgado " +
    "Berry Perkins Hoffman Johnston Matthews Pena Richards Contreras Willis Carpenter Lawrence Sandoval Banks " +
    "Love Terry Booker Texas Austin Houston Dallas Georgia Florida Carolina Virginia Washington"
  ).split(" "),
);

/** Schools whose name extends an opponent's ("Georgia Tech" is not "Georgia"). */
const LONGER_SCHOOL_AFTER = /^(\s+(State|Tech|Southern|Atlantic|International|A&M|Christian|Baptist|Gulf Coast|Valley|Titans)\b|\s*[-–]\s*\p{Lu})/u;
const LONGER_SCHOOL_BEFORE = /\b(North|South|East|West|Central|Northern|Southern|Eastern|Western|Middle|Northwest|Southeast)\s+$/;

function escape(phrase: string): string {
  return phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function wordRegex(phrase: string, caseSensitive: boolean): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escape(phrase)}(?![\\p{L}\\p{N}])`, caseSensitive ? "gu" : "giu");
}

interface RawEntitySpec {
  name: string;
  fullPhrase: string;
  lastPhrase?: string;
  school?: boolean;
}

interface RegexMatcher {
  name: string;
  full: RegExp;
  last?: RegExp;
  school?: boolean;
}

interface LowerMultiEntry {
  name: string;
  lower: string;
  len: number;
}

interface ExactMultiEntry {
  name: string;
  exact: string;
  len: number;
}

interface EntityGroup {
  specs: RawEntitySpec[];
  fullSingleLower: Map<string, string[]>;
  fullMultiLower: Map<string, LowerMultiEntry[]>;
  lastSingleExact: Map<string, string>;
  lastMultiExact: Map<string, ExactMultiEntry[]>;
  schoolSingleExact: Map<string, string>;
  schoolMultiExact: Map<string, ExactMultiEntry[]>;
  /** True when any exact-case last name or school starts with a lowercase ASCII letter. */
  hasLowercaseExact: boolean;
  /** Specs that could not be indexed by a safe word start (exotic Unicode or punctuation start). */
  fallbackSpecs: RawEntitySpec[];
  /** Lazily compiled regex matchers for fallbackSpecs only. */
  fallbackRegex?: RegexMatcher[];
  /** Lazily compiled full regex matchers for exotic-Unicode input text. */
  allRegex?: RegexMatcher[];
}

export interface EntityIndex {
  texas: EntityGroup;
  westlake: EntityGroup;
}

function lastName(name: string): string {
  const parts = name.replace(SUFFIX, "").trim().split(/\s+/);
  return parts.length > 1 ? parts.at(-1)! : "";
}

function isSafeWordStartPhrase(phrase: string): number {
  if (phrase.length === 0) return -1;
  if (classifyWordCode(phrase.charCodeAt(0)) !== 1) return -1;
  let firstEnd = 1;
  let inFirst = true;
  for (let i = 1; i < phrase.length; i++) {
    const cls = classifyWordCode(phrase.charCodeAt(i));
    if (cls === -1) return -1;
    if (inFirst) {
      if (cls === 1) firstEnd++;
      else inFirst = false;
    }
  }
  return firstEnd;
}

function buildGroup(people: string[], opponents: string[]): EntityGroup {
  const lastCounts = new Map<string, number>();
  for (let i = 0; i < people.length; i++) {
    const last = lastName(people[i]!);
    if (last) lastCounts.set(last, (lastCounts.get(last) ?? 0) + 1);
  }

  const specs: RawEntitySpec[] = [];
  const fullSingleLower = new Map<string, string[]>();
  const fullMultiLower = new Map<string, LowerMultiEntry[]>();
  const lastSingleExact = new Map<string, string>();
  const lastMultiExact = new Map<string, ExactMultiEntry[]>();
  const schoolSingleExact = new Map<string, string>();
  const schoolMultiExact = new Map<string, ExactMultiEntry[]>();
  const fallbackSpecs: RawEntitySpec[] = [];
  let hasLowercaseExact = false;

  const checkLowerStart = (s: string) => {
    const c = s.charCodeAt(0);
    if (c >= 97 && c <= 122) hasLowercaseExact = true;
  };

  for (let i = 0; i < people.length; i++) {
    const name = people[i]!;
    const stripped = name.replace(SUFFIX, "").trim();
    const last = lastName(name);
    const unambiguous = last.length >= 4 && lastCounts.get(last) === 1 && !COMMON_SURNAMES.has(last);
    const spec: RawEntitySpec = { name, fullPhrase: stripped, ...(unambiguous ? { lastPhrase: last } : {}) };
    specs.push(spec);

    const fullFirstEnd = isSafeWordStartPhrase(stripped);
    const lastFirstEnd = unambiguous ? isSafeWordStartPhrase(last) : 0;
    if (fullFirstEnd === -1 || (unambiguous && lastFirstEnd === -1)) {
      fallbackSpecs.push(spec);
      continue;
    }

    const lower = stripped.toLowerCase();
    if (fullFirstEnd === stripped.length) {
      let arr = fullSingleLower.get(lower);
      if (!arr) {
        arr = [];
        fullSingleLower.set(lower, arr);
      }
      arr.push(name);
    } else {
      const firstWord = lower.slice(0, fullFirstEnd);
      let arr = fullMultiLower.get(firstWord);
      if (!arr) {
        arr = [];
        fullMultiLower.set(firstWord, arr);
      }
      arr.push({ name, lower, len: lower.length });
    }

    if (unambiguous) {
      checkLowerStart(last);
      if (lastFirstEnd === last.length) {
        lastSingleExact.set(last, name);
      } else {
        const firstWord = last.slice(0, lastFirstEnd);
        let arr = lastMultiExact.get(firstWord);
        if (!arr) {
          arr = [];
          lastMultiExact.set(firstWord, arr);
        }
        arr.push({ name, exact: last, len: last.length });
      }
    }
  }

  for (let i = 0; i < opponents.length; i++) {
    const name = opponents[i]!;
    const spec: RawEntitySpec = { name, fullPhrase: name, school: true };
    specs.push(spec);

    const firstEnd = isSafeWordStartPhrase(name);
    if (firstEnd === -1) {
      fallbackSpecs.push(spec);
      continue;
    }
    checkLowerStart(name);
    if (firstEnd === name.length) {
      schoolSingleExact.set(name, name);
    } else {
      const firstWord = name.slice(0, firstEnd);
      let arr = schoolMultiExact.get(firstWord);
      if (!arr) {
        arr = [];
        schoolMultiExact.set(firstWord, arr);
      }
      arr.push({ name, exact: name, len: name.length });
    }
  }

  return {
    specs,
    fullSingleLower,
    fullMultiLower,
    lastSingleExact,
    lastMultiExact,
    schoolSingleExact,
    schoolMultiExact,
    hasLowercaseExact,
    fallbackSpecs,
  };
}

function uniqueSorted(names: string[]): string[] {
  return [...new Set(names.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

export function buildEntityIndex(texas: TeamEntities, westlake: WestlakeEntities): EntityIndex {
  const people = uniqueSorted([...texas.coaches.map((c) => c.name), ...texas.players.map((p) => p.name)]);
  return {
    texas: buildGroup(people, uniqueSorted(texas.opponents)),
    westlake: buildGroup(uniqueSorted(westlake.coaches), uniqueSorted(westlake.opponents)),
  };
}

function compileRegexMatchers(specs: RawEntitySpec[]): RegexMatcher[] {
  return specs.map((s) => ({
    name: s.name,
    full: wordRegex(s.fullPhrase, Boolean(s.school)),
    ...(s.lastPhrase ? { last: wordRegex(s.lastPhrase, true) } : {}),
    ...(s.school ? { school: true } : {}),
  }));
}

/** Position of the first match that is not part of a longer school name, or -1. */
function firstMatch(regex: RegExp, text: string, school: boolean): number {
  regex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (school) {
      const after = text.slice(match.index + match[0].length);
      const before = text.slice(0, match.index);
      if (LONGER_SCHOOL_AFTER.test(after) || LONGER_SCHOOL_BEFORE.test(before)) continue;
    }
    return match.index;
  }
  return -1;
}

function recordMin(found: Map<string, number>, name: string, pos: number): void {
  const prev = found.get(name);
  if (prev === undefined || pos < prev) found.set(name, pos);
}

function considerRegex(matchers: RegexMatcher[], text: string, teamContext: boolean, found: Map<string, number>): void {
  for (let i = 0; i < matchers.length; i++) {
    const m = matchers[i]!;
    let at = m.school ? (teamContext ? firstMatch(m.full, text, true) : -1) : firstMatch(m.full, text, false);
    if (at === -1 && m.last && teamContext) at = firstMatch(m.last, text, false);
    if (at !== -1) recordMin(found, m.name, at);
  }
}

function considerGroup(group: EntityGroup, span: WordSpans, teamContext: boolean, found: Map<string, number>): void {
  if (span.exotic) {
    group.allRegex ??= compileRegexMatchers(group.specs);
    considerRegex(group.allRegex, span.raw, teamContext, found);
    return;
  }

  const { raw, lower, starts, ends, wordsLower } = span;
  const textLen = raw.length;
  const { fullSingleLower, fullMultiLower, lastSingleExact, lastMultiExact, schoolSingleExact, schoolMultiExact } = group;
  const hasFullSingle = fullSingleLower.size > 0;
  const hasFullMulti = fullMultiLower.size > 0;
  const checkExact =
    teamContext &&
    (lastSingleExact.size > 0 || lastMultiExact.size > 0 || schoolSingleExact.size > 0 || schoolMultiExact.size > 0);

  let foundPersonFull: Map<string, number> | undefined;
  let foundLast: Map<string, number> | undefined;
  let foundSchool: Map<string, number> | undefined;

  for (let i = 0; i < wordsLower.length; i++) {
    const wLower = wordsLower[i]!;
    const pos = starts[i]!;
    const end = ends[i]!;

    if (hasFullSingle) {
      const names = fullSingleLower.get(wLower);
      if (names) {
        foundPersonFull ??= new Map();
        for (let j = 0; j < names.length; j++) {
          const name = names[j]!;
          if (!foundPersonFull.has(name)) foundPersonFull.set(name, pos);
        }
      }
    }

    if (hasFullMulti) {
      const list = fullMultiLower.get(wLower);
      if (list) {
        for (let j = 0; j < list.length; j++) {
          const entry = list[j]!;
          const mEnd = pos + entry.len;
          if (
            (!foundPersonFull || !foundPersonFull.has(entry.name)) &&
            mEnd <= textLen &&
            lower.startsWith(entry.lower, pos) &&
            (mEnd === textLen || !isSafeWordCharAt(lower, mEnd))
          ) {
            foundPersonFull ??= new Map();
            foundPersonFull.set(entry.name, pos);
          }
        }
      }
    }

    if (checkExact) {
      const firstChar = raw.charCodeAt(pos);
      if (!group.hasLowercaseExact && firstChar >= 97 && firstChar <= 122) continue;
      const wExact = raw.slice(pos, end);

      if (lastSingleExact.size > 0) {
        const name = lastSingleExact.get(wExact);
        if (name !== undefined && (!foundLast || !foundLast.has(name))) {
          foundLast ??= new Map();
          foundLast.set(name, pos);
        }
      }

      if (lastMultiExact.size > 0) {
        const list = lastMultiExact.get(wExact);
        if (list) {
          for (let j = 0; j < list.length; j++) {
            const entry = list[j]!;
            const mEnd = pos + entry.len;
            if (
              (!foundLast || !foundLast.has(entry.name)) &&
              mEnd <= textLen &&
              raw.startsWith(entry.exact, pos) &&
              (mEnd === textLen || !isSafeWordCharAt(raw, mEnd))
            ) {
              foundLast ??= new Map();
              foundLast.set(entry.name, pos);
            }
          }
        }
      }

      if (schoolSingleExact.size > 0) {
        const name = schoolSingleExact.get(wExact);
        if (name !== undefined && (!foundSchool || !foundSchool.has(name))) {
          if (!LONGER_SCHOOL_AFTER.test(raw.slice(end)) && !LONGER_SCHOOL_BEFORE.test(raw.slice(0, pos))) {
            foundSchool ??= new Map();
            foundSchool.set(name, pos);
          }
        }
      }

      if (schoolMultiExact.size > 0) {
        const list = schoolMultiExact.get(wExact);
        if (list) {
          for (let j = 0; j < list.length; j++) {
            const entry = list[j]!;
            const mEnd = pos + entry.len;
            if (
              (!foundSchool || !foundSchool.has(entry.name)) &&
              mEnd <= textLen &&
              raw.startsWith(entry.exact, pos) &&
              (mEnd === textLen || !isSafeWordCharAt(raw, mEnd)) &&
              !LONGER_SCHOOL_AFTER.test(raw.slice(mEnd)) &&
              !LONGER_SCHOOL_BEFORE.test(raw.slice(0, pos))
            ) {
              foundSchool ??= new Map();
              foundSchool.set(entry.name, pos);
            }
          }
        }
      }
    }
  }

  if (foundPersonFull) {
    for (const [name, at] of foundPersonFull) recordMin(found, name, at);
  }
  if (foundLast) {
    for (const [name, at] of foundLast) {
      if (!foundPersonFull?.has(name)) recordMin(found, name, at);
    }
  }
  if (foundSchool) {
    for (const [name, at] of foundSchool) recordMin(found, name, at);
  }

  if (group.fallbackSpecs.length > 0) {
    group.fallbackRegex ??= compileRegexMatchers(group.fallbackSpecs);
    considerRegex(group.fallbackRegex, raw, teamContext, found);
  }
}

/**
 * Entities named in the title or snippet, in order of first mention. Full names match in any
 * story; unambiguous last names and opponents only in a story already tagged with the team's topic.
 */
export function tagEntities(index: EntityIndex, title: string, snippet: string | undefined, topics: TopicId[]): string[] {
  const hasTexasFootball = topics.includes("texas-football");
  const hasTexas = hasTexasFootball || topics.includes("texas-athletics");
  const hasWestlake = topics.includes("westlake");
  if (!hasTexas && !hasWestlake) return [];

  const text = snippet ? `${title}\n${snippet}` : title;
  const span = scanWordSpans(text);
  const found = new Map<string, number>();

  if (hasTexas) considerGroup(index.texas, span, hasTexasFootball, found);
  if (hasWestlake) considerGroup(index.westlake, span, true, found);

  if (found.size === 0) return [];
  if (found.size === 1) return [found.keys().next().value!];
  return [...found.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([name]) => name);
}

const WESTLAKE_WORD = /\bWestlake\b/i;
const AUSTIN_WORD = /\bAustin\b/i;

/** UT players who went to Westlake High School in Austin (not the Westlakes in Georgia, Ohio or California). */
export function westlakeAlumni(team: TeamEntities): string[] {
  return team.players
    .filter((p) => WESTLAKE_WORD.test(p.highSchool ?? "") && AUSTIN_WORD.test(`${p.hometown ?? ""} ${p.highSchool ?? ""}`))
    .map((p) => p.name)
    .sort((a, b) => a.localeCompare(b));
}

/** Full names of the players and coaches, for use as strong topic anchors. */
export function peopleNames(team: TeamEntities): string[] {
  return uniqueSorted([...team.coaches.map((c) => c.name), ...team.players.map((p) => p.name)]);
}
