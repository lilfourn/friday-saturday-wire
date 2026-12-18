import { TIME_ZONE } from "../config/site";

const FEED_DATE_SHAPE = /\d{4}|\d{1,2} [a-z]{3} \d{2}\b/i;

/**
 * Parses RSS pubDate (RFC 822), Atom published/updated and dc:date (ISO 8601).
 * Returns undefined for anything unparseable or outside 2000..next year, because
 * V8's lenient Date.parse turns junk such as "12" into a real date.
 */
export function parseFeedDate(value: unknown, now?: Date): Date | undefined {
  if (typeof value !== "string" || !FEED_DATE_SHAPE.test(value)) return undefined;
  const time = Date.parse(value.trim());
  if (Number.isNaN(time)) return undefined;
  const date = new Date(time);
  const year = date.getUTCFullYear();
  const maxYear = (now ? now.getUTCFullYear() : new Date().getUTCFullYear()) + 1;
  return year >= 2000 && year <= maxYear ? date : undefined;
}

// AP style: March through July are never abbreviated.
const AP_MONTHS = ["Jan.", "Feb.", "March", "April", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."];
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const partsFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  weekday: "long",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

export interface CentralParts {
  year: number;
  month: number;
  day: number;
  weekday: string;
  hour: number;
  minute: string;
  pm: boolean;
  dayNumber: number;
}

const centralCache = new Map<number, CentralParts>();

function centralMs(ms: number, date?: Date): CentralParts {
  const hit = centralCache.get(ms);
  if (hit) return hit;

  const formatted = partsFormat.formatToParts(date ?? new Date(ms));
  let year = 0;
  let month = 0;
  let day = 0;
  let weekday = "";
  let hour = 0;
  let minute = "";
  let pm = false;
  for (let i = 0; i < formatted.length; i++) {
    const part = formatted[i]!;
    switch (part.type) {
      case "year":
        year = Number(part.value);
        break;
      case "month":
        month = Number(part.value);
        break;
      case "day":
        day = Number(part.value);
        break;
      case "weekday":
        weekday = part.value;
        break;
      case "hour":
        hour = Number(part.value);
        break;
      case "minute":
        minute = part.value;
        break;
      case "dayPeriod":
        pm = part.value === "PM";
        break;
    }
  }
  const parts: CentralParts = {
    year,
    month,
    day,
    weekday,
    hour,
    minute,
    pm,
    dayNumber: Date.UTC(year, month - 1, day) / DAY_MS,
  };
  if (!Number.isNaN(ms)) {
    if (centralCache.size >= 2048) centralCache.clear();
    centralCache.set(ms, parts);
  }
  return parts;
}

/** Date and clock parts in Austin (`America/Chicago`), cached by timestamp. */
export function central(date: Date): CentralParts {
  return centralMs(date.getTime(), date);
}

function formatClockParts({ hour, minute, pm }: Pick<CentralParts, "hour" | "minute" | "pm">): string {
  if (hour === 12 && minute === "00") return pm ? "noon" : "midnight";
  return `${hour}${minute === "00" ? "" : `:${minute}`} ${pm ? "p.m." : "a.m."}`;
}

/** "3:10 p.m.", "7 p.m.", "noon" in Central time (AP style). */
export function formatClock(date: Date): string {
  return formatClockParts(central(date));
}

/** "Wednesday, Dec. 16, 2026" in Central time. */
export function formatDateline(date: Date): string {
  const { weekday, month, day, year } = central(date);
  return `${weekday}, ${AP_MONTHS[month - 1]} ${day}, ${year}`;
}

/** "Sat., Dec. 19" for a calendar date ("2026-12-19"), which is already local to Austin. */
export function formatGameDate(isoDate: string): string {
  const date = new Date(`${isoDate}T12:00:00Z`);
  const weekday = date.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  return `${weekday}., ${AP_MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/**
 * Time left before kickoff as two number-unit pairs: days and hours from a day out, else hours
 * and minutes. src/scripts/top.js repeats this rule for the live countdown.
 */
export function countdownParts(ms: number): [number, string][] {
  const MIN_MS = 60 * 1000;
  const left = Math.max(0, ms);
  const plural = (n: number, one: string, many: string): [number, string] => [n, n === 1 ? one : many];
  if (left >= DAY_MS) {
    return [plural(Math.floor(left / DAY_MS), "day", "days"), plural(Math.floor((left % DAY_MS) / HOUR_MS), "hour", "hours")];
  }
  return [plural(Math.floor(left / HOUR_MS), "hour", "hours"), [Math.floor((left % HOUR_MS) / MIN_MS), "min"]];
}

let stampCacheNowMs = Number.NaN;
let stampCacheNowDay = 0;
const stampCache = new Map<string, string>();

/** A story time relative to the build: "1:41 p.m." on the same Central day, "Yesterday", then "Dec. 11". */
export function formatStamp(iso: string, now: Date): string {
  const nowMs = now.getTime();
  if (nowMs !== stampCacheNowMs) {
    stampCache.clear();
    stampCacheNowMs = nowMs;
    stampCacheNowDay = centralMs(nowMs, now).dayNumber;
  } else {
    const cached = stampCache.get(iso);
    if (cached !== undefined) return cached;
  }

  const storyMs = Date.parse(iso);
  const story = centralMs(storyMs);
  const days = stampCacheNowDay - story.dayNumber;
  let result: string;
  if (days === 0 || (days === -1 && storyMs - nowMs <= HOUR_MS)) {
    result = formatClockParts(story);
  } else if (days === 1) {
    result = "Yesterday";
  } else {
    result = `${AP_MONTHS[story.month - 1]} ${story.day}`;
  }
  if (!Number.isNaN(storyMs)) {
    if (stampCache.size >= 2048) stampCache.clear();
    stampCache.set(iso, result);
  }
  return result;
}
