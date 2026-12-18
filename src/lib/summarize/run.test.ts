import { describe, expect, it, vi } from "vitest";
import type { TopicId } from "../types";
import { buildSummaryInput, clusterIndex, inputHash, inputSources } from "./inputs";
import type { Job } from "./plan";
import { summarizeJob } from "./run";
import type { SummarizableArticle } from "./types";

const article: SummarizableArticle = {
  id: "a",
  title: "Arch Manning donates $100K to Austin nonprofit to help NICU families",
  url: "https://example.com/a",
  source: "KVUE",
  kind: "article",
  publishedAt: "2026-12-16T00:34:36.000Z",
  snippet: "Manning's donation builds on his relationship with families and patients at St. David's HealthCare hospitals.",
  topics: ["texas-football"] as TopicId[],
  feedId: "kvue",
};
const input = buildSummaryInput(article, clusterIndex([article]));
const job: Job = { article, input, hash: inputHash(input, "m"), sources: inputSources(input), trending: false };

function reply(summary: string | null, finishReason = "stop"): Response {
  const body = { choices: [{ message: { content: JSON.stringify({ summary }) }, finish_reason: finishReason }], usage: { prompt_tokens: 100, completion_tokens: 20 } };
  return new Response(JSON.stringify(body));
}

function settings(...responses: Response[]) {
  const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => responses.shift()!);
  return {
    fetchImpl,
    settings: {
      model: "m",
      structured: true,
      maxTokens: 2048,
      reasoningEffort: "medium" as const,
      client: { apiKey: "k", siteUrl: "https://s", siteName: "S", fetch: fetchImpl, sleep: async () => {} },
    },
  };
}

const DETAIL = " The gift builds on his relationship with families and patients at St. David's HealthCare hospitals.";
const QB = `Texas quarterback Arch Manning donated $100,000 to an Austin nonprofit that helps NICU families.${DETAIL}`;
const CLEAN = `Arch Manning donated $100,000 to an Austin nonprofit that helps NICU families.${DETAIL}`;
const RESTATED = "Arch Manning donated $100,000 to an Austin nonprofit that helps NICU families.";

describe("summarizeJob", () => {
  it("sends a summary that only rewords the headline back for the key details", async () => {
    const { settings: s } = settings(reply(RESTATED), reply(CLEAN));
    const result = await summarizeJob(job, s);
    expect(result).toMatchObject({ outcome: { kind: "summary", text: CLEAN }, repaired: true, firstRejection: "restates the headline" });
  });

  it("returns a passing summary after one call", async () => {
    const { fetchImpl, settings: s } = settings(reply(CLEAN));
    const result = await summarizeJob(job, s);
    expect(result).toMatchObject({ outcome: { kind: "summary", text: CLEAN }, repaired: false });
    expect(result.usage).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries once with the rejected reply and a correction, and keeps the fixed summary", async () => {
    const { fetchImpl, settings: s } = settings(reply(QB), reply(CLEAN));
    const result = await summarizeJob(job, s);
    expect(result).toMatchObject({ outcome: { kind: "summary", text: CLEAN }, repaired: true, firstRejection: "terms not in the inputs: quarterback" });
    expect(result.usage).toHaveLength(2);
    const messages = JSON.parse(fetchImpl.mock.calls[1]![1]!.body as string).messages;
    expect(messages.map((m: { role: string }) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(messages[2].content).toBe(JSON.stringify({ summary: QB }));
    expect(messages[3].content).toContain('"quarterback"');
  });

  it("stores the second reply's verdict when the retry fails too, and never tries a third time", async () => {
    const { fetchImpl, settings: s } = settings(reply(QB), reply(QB));
    const result = await summarizeJob(job, s);
    expect(result.outcome).toMatchObject({ kind: "rejected", reason: "terms not in the inputs: quarterback (after retry: terms not in the inputs: quarterback)" });
    expect(result.repaired).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("accepts a skip on the retry", async () => {
    const { settings: s } = settings(reply(QB), reply(null));
    expect((await summarizeJob(job, s)).outcome).toEqual({ kind: "skip" });
  });

  it("drops a summary with an unsupported number without retrying", async () => {
    const { fetchImpl, settings: s } = settings(reply(`Arch Manning donated $250,000 to an Austin nonprofit.${DETAIL}`));
    const result = await summarizeJob(job, s);
    expect(result.outcome).toMatchObject({ kind: "rejected", reason: "numbers not in the inputs: 250000" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects a reply cut off at max_tokens", async () => {
    const { fetchImpl, settings: s } = settings(reply(CLEAN, "length"));
    expect((await summarizeJob(job, s)).outcome).toMatchObject({ kind: "rejected", reason: "hit max_tokens (2048)" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
