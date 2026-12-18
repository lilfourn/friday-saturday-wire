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
  /** Playoff round, e.g. "6A-DI Region IV final". */
  event?: string;
}

// TODO: enter the 2027 schedule when Eanes ISD publishes it.
export const WESTLAKE_SCHEDULE: WestlakeGame[] = [];

/** Head coach per Talk 1370 and FOX 7 Austin coverage of the 2026 season. */
export const WESTLAKE_COACHES: string[] = ["Tony Salazar"];
