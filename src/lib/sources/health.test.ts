import { describe, expect, it } from "vitest";
import type { Feed } from "../types";
import { downReport, downSources, ISSUE_TITLE, issueCommand, untriedSources } from "./health";

const NOW = new Date("2026-12-21T12:00:00Z");
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
const feed = (id: string, kind: Feed["kind"] = "article") => ({ id, name: id.toUpperCase(), url: `https://${id}.example/feed`, kind }) as Feed;
const state = (feeds: Record<string, string>) => ({
  feeds: Object.fromEntries(Object.entries(feeds).map(([id, checkedAt]) => [id, { url: "", checkedAt }])),
});

describe("downSources", () => {
  it("reports a source only after a day without a success, not after one miss", () => {
    const feeds = [feed("ok"), feed("missed"), feed("down"), feed("new")];
    const stored = state({ ok: ago(0), missed: ago(3), down: ago(25) });
    expect(downSources(feeds, stored, NOW).map((d) => d.id)).toEqual(["down"]);
    expect(untriedSources(feeds, stored)).toEqual(["new"]);
  });

  it("allows for a source that is polled less often", () => {
    expect(downSources([feed("pod", "podcast")], state({ pod: ago(25) }), NOW)).toEqual([]);
    expect(downSources([feed("pod", "podcast")], state({ pod: ago(27) }), NOW)).toHaveLength(1);
  });

  it("writes the same report for the same outage", () => {
    const down = downSources([feed("a"), feed("b")], state({ a: ago(30), b: ago(50) }), NOW);
    expect(downReport(down)).toBe(downReport([...down].reverse()));
    expect(downReport(down).indexOf("**B**")).toBeLessThan(downReport(down).indexOf("**A**"));
  });
});

describe("issueCommand", () => {
  const down = downSources([feed("a")], state({ a: ago(30) }), NOW);
  const issue = { number: 7, title: ISSUE_TITLE, body: downReport(down) };

  it("keeps a single issue: opens it once, edits it when the list changes, closes it on recovery", () => {
    expect(issueCommand([], [])).toBeUndefined();
    expect(issueCommand(down, [])!.slice(0, 2)).toEqual(["issue", "create"]);
    expect(issueCommand(down, [issue])).toBeUndefined();
    expect(issueCommand(down, [{ ...issue, body: "older list" }])!.slice(0, 3)).toEqual(["issue", "edit", "7"]);
    expect(issueCommand([], [issue])!.slice(0, 3)).toEqual(["issue", "close", "7"]);
    expect(issueCommand([], [{ ...issue, title: "Something else" }])).toBeUndefined();
  });
});
