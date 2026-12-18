import { describe, expect, it } from "vitest";
import { central, countdownParts, formatClock, formatDateline, formatGameDate, formatStamp, parseFeedDate } from "./dates";

const NOW = new Date("2026-12-16T21:00:00Z");
const iso = (value: string) => parseFeedDate(value, NOW)?.toISOString();

describe("parseFeedDate", () => {
  it("parses RSS pubDate variants", () => {
    expect(iso("Wed, 16 Dec 2026 16:49:15 +0000")).toBe("2026-12-16T16:49:15.000Z");
    expect(iso("Tue, 15 Dec 2026 18:41:11 GMT")).toBe("2026-12-15T18:41:11.000Z");
    expect(iso("Wed, 16 Dec 2026 10:00:00 CST")).toBe("2026-12-16T16:00:00.000Z");
    expect(iso("16 Dec 2026 10:00 -0600")).toBe("2026-12-16T16:00:00.000Z");
  });

  it("parses Atom and dc:date ISO 8601 timestamps with offsets", () => {
    expect(iso("2026-12-16T14:41:35-05:00")).toBe("2026-12-16T19:41:35.000Z");
    expect(iso("2026-12-16T19:41:35Z")).toBe("2026-12-16T19:41:35.000Z");
  });

  it("rejects junk that Date.parse would accept", () => {
    expect(iso("12")).toBeUndefined();
    expect(iso("yesterday")).toBeUndefined();
    expect(iso("")).toBeUndefined();
    expect(iso("Mon, 01 Jan 1990 00:00:00 GMT")).toBeUndefined();
    expect(parseFeedDate(undefined, NOW)).toBeUndefined();
  });
});

describe("Austin time formatting (AP style)", () => {
  it("formats clock times in Central time", () => {
    expect(formatClock(new Date("2026-12-16T21:10:00Z"))).toBe("3:10 p.m.");
    expect(formatClock(new Date("2026-12-16T13:00:00Z"))).toBe("7 a.m.");
    expect(formatClock(new Date("2026-07-04T17:00:00Z"))).toBe("noon");
    expect(formatClock(new Date("2026-12-17T06:00:00Z"))).toBe("midnight");
  });

  it("writes the dateline", () => {
    expect(formatDateline(NOW)).toBe("Wednesday, Dec. 16, 2026");
    expect(formatDateline(new Date("2026-09-05T15:00:00Z"))).toBe("Saturday, Sept. 5, 2026");
    expect(formatDateline(new Date("2026-03-02T15:00:00Z"))).toBe("Monday, March 2, 2026");
    // 11 p.m. in Austin is already the next day in UTC.
    expect(formatDateline(new Date("2026-12-17T05:00:00Z"))).toBe("Wednesday, Dec. 16, 2026");
  });

  it("stamps stories relative to the build's Central day", () => {
    expect(formatStamp("2026-12-16T19:41:35Z", NOW)).toBe("1:41 p.m.");
    expect(formatStamp("2026-12-16T04:30:00Z", NOW)).toBe("Yesterday"); // 10:30 p.m. Dec. 15 in Austin
    expect(formatStamp("2026-12-16T06:30:00Z", NOW)).toBe("12:30 a.m.");
    expect(formatStamp("2026-12-15T15:03:14Z", NOW)).toBe("Yesterday");
    expect(formatStamp("2026-12-12T05:17:42Z", NOW)).toBe("Dec. 11");
    expect(formatStamp("2026-08-30T17:00:00Z", NOW)).toBe("Aug. 30");
  });

  it("formats slight future clock skew across midnight Central as clock time instead of tomorrow's date", () => {
    // 11:30 p.m. CST Dec. 16 in Austin; article timestamp is 45 min ahead at 12:15 a.m. CST Dec. 17.
    const lateNight = new Date("2026-12-17T05:30:00Z");
    expect(formatStamp("2026-12-17T06:15:00Z", lateNight)).toBe("12:15 a.m.");
    // Midnight exactly within the 1-hour future tolerance.
    expect(formatStamp("2026-12-17T06:00:00Z", lateNight)).toBe("midnight");
    // Genuinely tomorrow (> 1 hour ahead) still renders the calendar date.
    expect(formatStamp("2026-12-17T18:00:00Z", lateNight)).toBe("Dec. 17");
  });

  it("exposes Central time parts consistently across repeated calls", () => {
    const a = central(NOW);
    const b = central(new Date(NOW.getTime()));
    expect(a).toEqual(b);
    expect(a.year).toBe(2026);
    expect(a.month).toBe(12);
    expect(a.day).toBe(16);
    expect(a.weekday).toBe("Wednesday");
  });

  it("updates formatStamp accurately when the reference clock changes", () => {
    const storyIso = "2026-12-16T19:41:35Z";
    expect(formatStamp(storyIso, new Date("2026-12-16T21:00:00Z"))).toBe("1:41 p.m.");
    expect(formatStamp(storyIso, new Date("2026-12-17T21:00:00Z"))).toBe("Yesterday");
    expect(formatStamp(storyIso, new Date("2026-12-20T21:00:00Z"))).toBe("Dec. 16");
    expect(formatStamp(storyIso, new Date("2026-12-16T21:00:00Z"))).toBe("1:41 p.m.");
  });
});

describe("formatGameDate", () => {
  it("uses AP month style and keeps the calendar date", () => {
    expect(formatGameDate("2026-12-19")).toBe("Sat., Dec. 19");
    expect(formatGameDate("2026-09-05")).toBe("Sat., Sept. 5");
    expect(formatGameDate("2027-01-01")).toBe("Fri., Jan. 1");
  });
});

describe("countdownParts", () => {
  const H = 60 * 60 * 1000;
  it("shows days and hours from a day out, else hours and minutes", () => {
    expect(countdownParts(49 * H + 5 * 60 * 1000)).toEqual([
      [2, "days"],
      [1, "hour"],
    ]);
    expect(countdownParts(24 * H)).toEqual([
      [1, "day"],
      [0, "hours"],
    ]);
    expect(countdownParts(21 * H + 14 * 60 * 1000 + 59 * 1000)).toEqual([
      [21, "hours"],
      [14, "min"],
    ]);
    expect(countdownParts(-5)).toEqual([
      [0, "hours"],
      [0, "min"],
    ]);
  });
});
