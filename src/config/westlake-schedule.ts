/**
 * Westlake High School (Austin) football, maintained by hand: there is no reliable public
 * machine-readable schedule (westlakenation.com sits behind a Cloudflare challenge, and MaxPreps
 * is excluded by its terms). Opponents listed here become entity tags on Westlake stories.
 *
 * Coaches and opponents only. Westlake players are minors: never add them here or anywhere else
 * that creates an entity tag or page.
 */
export interface WestlakeGame {
  /** Local date in Austin, YYYY-MM-DD. */
  date: string;
  opponent: string;
  location: "H" | "A" | "N";
  /** "W 35-10"; absent until played. */
  result?: string;
  /** Playoff round, e.g. "Region IV final". */
  event?: string;
  /** The name is also a common place or word, so it never tags or anchors a story. */
  ambiguous?: boolean;
}

/**
 * The 2026 season (6A Division II), checked 2026-12-21 against two independent score listings and
 * news coverage of the playoffs. When every game has a result, the Westlake page says the season is over.
 * TODO: replace with the 2027 schedule when Eanes ISD publishes it.
 */
export const WESTLAKE_SCHEDULE: WestlakeGame[] = [
  { date: "2026-08-28", opponent: "Inglewood (Calif.)", location: "H", result: "W 33-26", ambiguous: true },
  { date: "2026-09-04", opponent: "Euless Trinity", location: "H", result: "W 35-10" },
  { date: "2026-09-11", opponent: "Prosper", location: "A", result: "L 40-49", ambiguous: true },
  { date: "2026-09-25", opponent: "Midland Legacy", location: "H", result: "W 49-6" },
  { date: "2026-10-01", opponent: "Round Rock", location: "H", result: "W 38-17" },
  { date: "2026-10-08", opponent: "Westwood", location: "A", result: "W 57-0" },
  { date: "2026-10-16", opponent: "McNeil", location: "H", result: "W 70-6" },
  { date: "2026-10-23", opponent: "Lake Travis", location: "A", result: "W 38-17" },
  { date: "2026-10-30", opponent: "Cedar Ridge", location: "H", result: "W 56-21" },
  { date: "2026-11-06", opponent: "Stony Point", location: "A", result: "W 68-33" },
  { date: "2026-11-12", opponent: "Hays", location: "H", result: "W 45-0", event: "Bi-district", ambiguous: true },
  { date: "2026-11-19", opponent: "Pieper", location: "N", result: "W 59-14", event: "Area round" },
  { date: "2026-11-27", opponent: "Edinburg Vela", location: "N", result: "W 65-7", event: "Regional semifinal" },
  { date: "2026-12-04", opponent: "Dripping Springs", location: "N", result: "W 41-22", event: "Region IV final" },
  { date: "2026-12-11", opponent: "C.E. King", location: "N", result: "L 27-30", event: "State semifinal" },
];

/** Head coach per Talk 1370 and FOX 7 Austin coverage of the 2026 season. */
export const WESTLAKE_COACHES: string[] = ["Tony Salazar"];
