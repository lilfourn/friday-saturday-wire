import { describe, expect, it } from "vitest";
import { type Cluster } from "../cluster";
import type { Article } from "../types";
import { judgeHeadline, type PreparedCandidate, prepareCandidates, renderCandidates } from "./headline";

const material = "Outlet A\nNo. 5 Football's McDonald wins 2026 Paycom Jim Thorpe Award\nJelani McDonald was named the winner of the Jim Thorpe Award on Thursday.";
const prepared = [{ candidate: { cluster: { outlets: ["A", "B", "C"] } }, rendered: "<story/>", material }] as unknown as PreparedCandidate[];
const reply = (pick: number | null, headline: string | null) => JSON.stringify({ pick, headline });

describe("judgeHeadline", () => {
  it("accepts a short, grounded headline", () => {
    expect(judgeHeadline(reply(1, "Jelani McDonald wins Jim Thorpe Award."), prepared)).toEqual({
      kind: "headline",
      pick: 0,
      text: "Jelani McDonald wins Jim Thorpe Award",
    });
  });

  it("treats a null pick as no alert", () => {
    expect(judgeHeadline(reply(null, null), prepared)).toEqual({ kind: "none" });
  });

  it("rejects long, hyped or punctuated headlines with a fix", () => {
    const long = judgeHeadline(reply(1, "Jelani McDonald wins the Jim Thorpe Award as the nation's best defensive back"), prepared);
    expect(long).toMatchObject({ kind: "rejected", fix: expect.stringContaining("8 words") });
    // The prompt promises at most 8 words and 60 characters; the check holds to the same limit.
    expect(judgeHeadline(reply(1, "Jelani McDonald of Texas wins the Jim Thorpe Award"), prepared)).toMatchObject({ kind: "rejected", reason: expect.stringContaining("9 words") });
    expect(judgeHeadline(reply(1, "Breaking: McDonald wins Thorpe Award"), prepared)).toMatchObject({ kind: "rejected" });
    expect(judgeHeadline(reply(1, "Huge news for McDonald"), prepared)).toMatchObject({ kind: "rejected", reason: 'hype ("Huge")' });
    expect(judgeHeadline(reply(1, "McDonald wins Thorpe Award — again"), prepared)).toMatchObject({ kind: "rejected", reason: "punctuation" });
  });

  it("rejects facts the material doesn't give", () => {
    expect(judgeHeadline(reply(1, "McDonald wins Thorpe Award, Heisman next"), prepared)).toMatchObject({ kind: "rejected", reason: expect.stringContaining("Heisman") });
    expect(judgeHeadline(reply(1, "McDonald wins third Thorpe Award"), prepared)).toMatchObject({ kind: "rejected", reason: expect.stringContaining("numbers") });
  });

  it("rejects a pick outside the list and malformed replies", () => {
    expect(judgeHeadline(reply(4, "McDonald wins Thorpe Award"), prepared)).toMatchObject({ kind: "rejected" });
    expect(judgeHeadline("not json", prepared)).toMatchObject({ kind: "rejected", reason: "malformed reply" });
  });
});

describe("prepareCandidates", () => {
  const westlake = (id: string, title: string): Article =>
    ({ id, title, url: `https://e.com/${id}`, source: `S${id}`, sourceHomepage: "https://e.com/", kind: "article", publishedAt: "2026-12-19T18:00:00Z", topics: ["westlake"], feedId: "f", clusterId: id }) as Article;

  it("leaves out high-school stories about a minor's injury or discipline", () => {
    const safe = westlake("w1", "Westlake advances to state semifinal");
    const unsafe = westlake("w2", "Westlake player injured in playoff win");
    const cluster = (a: Article) => ({ id: a.id, articles: [a], lead: a, outlets: [a.source], topics: a.topics, entities: [], newestAt: 0 }) as Cluster;
    const out = prepareCandidates(
      [safe, unsafe].map((a) => ({ cluster: cluster(a), lead: a, topic: "westlake" as const, score: 1 })),
      new Map([[safe.id, [safe]], [unsafe.id, [unsafe]]]),
    );
    expect(out.map((p) => p.candidate.lead.id)).toEqual(["w1"]);
    expect(renderCandidates(out)).toContain('<candidate number="1" outlets="1">');
    expect(renderCandidates(out)).toContain('level="high school"');
  });
});
