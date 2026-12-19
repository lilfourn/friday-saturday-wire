import { expect, it, vi } from "vitest";
import { upcoming, type CalendarData } from "../calendar";
import type { PoliteClient } from "./polite";
import { golfSchedule, matchField, tournaments } from "./tournaments";

function page(key: string, data: unknown) {
  const queries = [{ queryKey: [key], state: { data } }];
  return `<script id="__NEXT_DATA__">${JSON.stringify({ props: { pageProps: { dehydratedState: { queries } } } })}</script>`;
}

it("uses the actual PGA field, excluding past winners, alternates and withdrawals", () => {
  const schedule = page("schedule", {
    season: 2027,
    tournaments: [{
      tournamentId: "R2027004", name: "Open", displayDate: "Jan 29 - Feb 1",
      status: "UPCOMING", champions: [{ displayName: "Jordan Spieth" }],
    }],
  }) + '<a href="/tournaments/2027/open/R2027004/leaderboard">Open</a>';
  const [event] = golfSchedule(schedule, 2027, "2027-01-24", "2027-02-28");
  expect(event).toMatchObject({ date: "2027-01-29", endDate: "2027-02-01",
    fieldUrl: "https://www.pgatour.com/tournaments/2027/open/R2027004/field" });
  const field = page("field", {
    id: "R2027004",
    players: [
      { firstName: "Scottie", lastName: "Scheffler", status: "IN" },
      { firstName: "Jordan", lastName: "Spieth", status: "IN", withdrawn: true },
      { firstName: "Doug", lastName: "Ghim", status: "IN", alternate: true },
    ],
  });
  expect(matchField(event!, field, ["Jordan Spieth", "Doug Ghim"])).toBeUndefined();
  const match = matchField(event!, field, ["Scottie Scheffler"])!;
  expect(match.athletes).toEqual(["Scottie Scheffler"]);
  const data: CalendarData = { events: [], rosters: {}, pros: { Golf: { names: [], events: [match] } } };
  expect(upcoming(data, new Date("2027-02-01T23:00:00Z"))).toEqual([match]);
  expect(upcoming(data, new Date("2027-02-02T06:00:00Z"))).toEqual([]);
});

it("joins WTA singles and doubles across New Year and distinguishes withdrawals from a failed fetch", async () => {
  const tournament = { tournamentGroup: { id: 800, name: "BRISBANE" }, year: 2027, title: "Brisbane International - Brisbane, AUS",
    startDate: "2027-01-03", endDate: "2027-01-10", status: "future" };
  const draw = (entryType: string, ...names: string[]) => ({ entryType, players: names.map((fullName) => ({ fullName })) });
  const get = vi.fn().mockImplementation(async (url: string) => {
    if (url.includes("?page=")) return { status: "ok", body: JSON.stringify({ content: [tournament] }) };
    expect(url).toBe("https://api.wtatennis.com/tennis/tournaments/800/2027/players");
    return { status: "ok", body: JSON.stringify({ events: [
      { eventPlayers: [draw("M", "PEYTON STEARNS"), draw("Q", "Lulu Sun")] },
      { eventPlayers: [draw("", "Other Player", "Peyton Stearns")] },
    ] }) };
  });
  const client = {
    get: (url: string) => url.startsWith("https://www.tennis.com/")
      ? Promise.resolve({ status: "ok", body: '<a href="/tournaments/other"><h3>Other</h3><li data-tour="wta">WTA</li></a>' })
      : get(url),
  } as unknown as PoliteClient;
  const warn = vi.fn();
  const names = ["Peyton Stearns", "Lulu Sun"];
  const first = await tournaments(client, "Tennis", names, "2026-12-19", [], warn);
  expect(first).toMatchObject([{ athletes: ["Lulu Sun", "Peyton Stearns"], qualifying: ["Lulu Sun"] }]);
  const schedule = { status: "ok", body: JSON.stringify({ content: [tournament] }) };
  get.mockResolvedValueOnce(schedule).mockRejectedValueOnce(new Error("offline"));
  expect(await tournaments(client, "Tennis", names, "2026-12-20", first, warn)).toEqual(first);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("Brisbane International: Error: offline"));
  get.mockResolvedValueOnce(schedule).mockResolvedValueOnce({ status: "ok", body: '{"events":[]}' });
  expect(await tournaments(client, "Tennis", names, "2026-12-21", first, warn)).toEqual([]);
});

it("checks LPGA entry rows inside the window, ignoring previous winners, namesakes and alternates", async () => {
  const row = (slug: string, status: string) => `<div role="row"><div role="cell">
    <a href="/athletes/${slug}/123/overview">S. Schubert</a></div><div role="cell">${status}</div></div>`;
  const schedule = '<span>February 2027</span><p>Feb 4 - 7</p><a href="/tournaments/test-open/overview"><p>Test Open</p></a>';
  const entries = '<p>February 4-7, 2027 | Florida</p><p>Previous winner Kaitlyn Papp</p>' +
    row("sophia-schubert", "Entered") + row("agathe-laisne", "Alternate") + row("sara-schubert", "Entered");
  const get = vi.fn(async (url: string) => {
    if (url.startsWith("https://www.pgatour.com/")) throw new Error("PGA offline");
    return { status: "ok", body: url.endsWith("/entries") ? entries : schedule };
  });
  const client = { get } as unknown as PoliteClient;
  const names = ["Sophia Schubert", "Agathe Laisne", "Kaitlyn Papp"];
  expect(await tournaments(client, "Golf", names, "2026-12-19", [], vi.fn())).toEqual([]);
  expect(get.mock.calls.some(([url]) => url.endsWith("/entries"))).toBe(false);
  const live = await tournaments(client, "Golf", names, "2027-01-15", [], vi.fn());
  expect(live).toMatchObject([{ tour: "LPGA", date: "2027-02-04", endDate: "2027-02-07",
    fieldUrl: "https://www.lpga.com/tournaments/test-open/entries", athletes: ["Sophia Schubert"] }]);
});

it("deduplicates ATP draws across months, handles unpublished draws and isolates outages", async () => {
  const card = (tour: string, slug: string) => `<a href="/tournaments/${slug}"><h3>ATP Brisbane</h3>
    <span>Brisbane International</span><span>December 31 - January 6</span><li data-tour="${tour}"></li></a>`;
  let draw = "Draw not yet available";
  const get = vi.fn(async (url: string) => {
    if (url.includes("wtatennis.com")) throw new Error("WTA offline");
    return { status: "ok", body: url.endsWith("/draws") ? draw : card("atp", "brisbane") + card("wta", "other") };
  });
  const client = { get } as unknown as PoliteClient;
  const names = ["Eliot Spizzirri", "Christian Sigsgaard"];
  expect(await tournaments(client, "Tennis", names, "2026-12-19", [], vi.fn())).toEqual([]);
  expect(get.mock.calls.filter(([url]) => url.endsWith("/draws"))).toHaveLength(1);
  draw = '<a aria-label="Match details: Spizzirri, Eliot vs Landaluce, Martín"></a><p>Last year Christian Sigsgaard</p>';
  const live = await tournaments(client, "Tennis", names, "2026-12-19", [], vi.fn());
  expect(live).toMatchObject([{ date: "2026-12-31", endDate: "2027-01-06", tour: "ATP",
    fieldUrl: "https://www.tennis.com/tournaments/brisbane/draws", athletes: ["Eliot Spizzirri"] }]);
  draw = "unknown document";
  expect(await tournaments(client, "Tennis", names, "2026-12-19", live, vi.fn())).toEqual(live);
});

it("skips a PGA tournament it cannot read without dropping the rest of the schedule", async () => {
  const entry = (tournamentId: string, name: string, displayDate: string) => ({ tournamentId, name, displayDate, status: "UPCOMING" });
  const schedule = page("schedule", { season: 2027, tournaments: [
    entry("R1", "Open", "Jan 29 - Feb 1"), entry("R2", "Later", "TBD"), entry("R3", "Team Cup", "Feb 5 - 8"),
    entry("R4", "Far Off", "Aug 5 - 8"),
  ] }) + '<a href="/tournaments/2027/open/R1/leaderboard">Open</a><a href="https://example.org/tournaments/R3">Team Cup</a>';
  const skip = vi.fn();
  const events = golfSchedule(schedule, 2027, "2027-01-24", "2027-02-28", skip);
  expect(events.map((event) => event.fieldId)).toEqual(["R1"]);
  expect(skip.mock.calls).toEqual([["R2", "unknown PGA dates for Later: TBD"], ["R3", "missing PGA field link for Team Cup"]]);

  const stored = { sport: "Golf", title: "Team Cup", date: "2027-02-05", endDate: "2027-02-08", fieldId: "R3",
    fieldUrl: "https://www.pgatour.com/tournaments/2027/team-cup/R3/field", athletes: ["Scottie Scheffler"] };
  const field = page("field", { id: "R1", players: [{ firstName: "Scottie", lastName: "Scheffler", status: "IN" }] });
  const get = async (url: string) => {
    if (url === "https://www.pgatour.com/schedule/2027") return { status: "ok", body: schedule };
    if (url.endsWith("/R1/field")) return { status: "ok", body: field };
    throw new Error("offline");
  };
  const warn = vi.fn();
  const result = await tournaments({ get } as unknown as PoliteClient, "Golf", ["Scottie Scheffler"], "2027-01-24", [stored], warn);
  expect(result.map((event) => event.fieldId)).toEqual(["R1", "R3"]);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("missing PGA field link for Team Cup"));
});
