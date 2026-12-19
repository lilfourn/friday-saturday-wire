import { attr, findAll, parseHtml, textContent, walk, type Element } from "./dom";
import type { Tournament } from "./tournaments";

export const LPGA = "https://www.lpga.com/tournaments";
export const TENNIS = "https://www.tennis.com/tournaments";

const dates = /^([A-Za-z]+) (\d{1,2})\s*[-–]\s*(?:([A-Za-z]+)\s+)?(\d{1,2})$/;
const text = (e: Element) => textContent(e).trim().replace(/\s+/g, " ");

// A January schedule can contain a tournament starting in late December.
function range(value: string, year: number, month: number) {
  const parts = dates.exec(value);
  if (!parts) throw new Error("unknown tournament dates: " + value);
  const startYear = month === 1 && parts[1]!.startsWith("Dec") ? year - 1 : year;
  const endYear = parts[3]?.startsWith("Jan") && parts[1]!.startsWith("Dec") ? startYear + 1 : startYear;
  const iso = (month: string, day: string, y: number) =>
    new Date(`${month} ${day}, ${y} UTC`).toISOString().slice(0, 10);
  return { date: iso(parts[1]!, parts[2]!, startYear), endDate: iso(parts[3] ?? parts[1]!, parts[4]!, endYear) };
}

export function lpgaSchedule(html: string): Tournament[] {
  const events: Tournament[] = [];
  let year = 0;
  let period = "";
  walk(parseHtml(html), (e) => {
    if (e.tagName === "span" && e.childNodes.length === 1) {
      const heading = /^[A-Z][a-z]+ (20\d\d)$/.exec(text(e));
      if (heading) year = Number(heading[1]);
    }
    if (e.tagName === "p" && dates.test(text(e))) period = text(e);
    if (!period || !year || e.tagName !== "a") return;
    const slug = /^\/tournaments\/([a-z0-9-]+)\/overview$/.exec(attr(e, "href"))?.[1];
    const title = findAll(e, (n) => n.tagName === "p")[0];
    if (!slug || !title) return;
    events.push({ sport: "Golf", tour: "LPGA", title: text(title), ...range(period, year, 0),
      fieldId: `lpga/${year}/${slug}`, fieldUrl: `${LPGA}/${slug}/entries` });
    period = "";
  });
  if (!events.length) throw new Error("missing LPGA schedule");
  return events;
}

export function lpgaPlayers(html: string, event: Tournament): string[] {
  const doc = parseHtml(html);
  // Entry links roll over to next year's event. Don't reuse an earlier edition's field.
  const header = findAll(doc, (e) => e.tagName === "p").map(text).find((s) => /, 20\d\d\s*\|/.test(s));
  if (header && !header.includes(event.date.slice(0, 4))) throw new Error("wrong LPGA season");
  const rows = findAll(doc, (e) => attr(e, "role") === "row");
  if (!rows.length) throw new Error("LPGA entries unavailable");
  return rows.flatMap((row) => {
    const cells = findAll(row, (e) => attr(e, "role") === "cell");
    if (!cells[0] || !cells[1] || text(cells[1]) !== "Entered") return [];
    // The visible label is abbreviated. Only the athlete link carries the full name.
    const link = findAll(cells[0], (e) => e.tagName === "a")[0];
    const slug = link && /^\/athletes\/([a-z0-9-]+)\/\d+\/overview$/.exec(attr(link, "href"))?.[1];
    return slug ? [slug.replaceAll("-", " ")] : [];
  });
}

export function atpSchedule(html: string, month: string): Tournament[] {
  const cards = findAll(parseHtml(html), (e) => e.tagName === "a" && /^\/tournaments\/[a-z0-9-]+$/.test(attr(e, "href"))
    && findAll(e, (child) => child.tagName === "h3").length > 0);
  if (!cards.length) throw new Error("missing Tennis.com calendar for " + month);
  return cards.flatMap((card) => {
    const badge = findAll(card, (e) => ["atp", "grand-slam"].includes(attr(e, "data-tour")))[0];
    if (!badge) return [];
    const heading = findAll(card, (e) => e.tagName === "h3")[0]!;
    const labels = findAll(card, (e) => e.tagName === "span").map(text);
    const index = labels.findIndex((label) => dates.test(label));
    if (index < 0) throw new Error("missing ATP dates for " + text(heading));
    const when = range(labels[index]!, Number(month.slice(0, 4)), Number(month.slice(5)));
    const path = attr(card, "href");
    const title = attr(badge, "data-tour") === "grand-slam" ? text(heading) : labels[index - 1] || text(heading);
    return [{ sport: "Tennis", tour: "ATP", title, ...when,
      fieldId: `atp/${when.date.slice(0, 4)}/${path.split("/").pop()}`, fieldUrl: TENNIS + path.slice("/tournaments".length) + "/draws" }];
  });
}

export function atpPlayers(html: string): string[] {
  const doc = parseHtml(html);
  const links = findAll(doc, (e) => e.tagName === "a" && attr(e, "aria-label").startsWith("Match details: "));
  if (!links.length) {
    if (textContent(doc).includes("Draw not yet available")) return [];
    throw new Error("missing Tennis.com draw");
  }
  return links.flatMap((link) => attr(link, "aria-label").slice("Match details: ".length)
    .split(/ vs |\s*\/\s*/).map((name) => name.replace(/^([^,]+), (.+)$/, "$2 $1")));
}
