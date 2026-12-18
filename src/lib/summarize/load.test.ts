import { describe, expect, it } from "vitest";
import { summaryFor } from "./load";
import type { SummaryCache } from "./types";

const ENTRY_BASE = { model: "test/model", inputHash: "abc", createdAt: "2026-12-16T12:00:00.000Z" };

describe("summaryFor", () => {
  const preview = { id: "preview", source: "Hook 'Em Headlines" };
  const recap = { id: "recap", source: "KXAN" };

  it("never borrows a postgame recap for a preview, including after a rejected summary", () => {
    const cache: SummaryCache = {
      recap: { ...ENTRY_BASE, summary: "Nebraska won.", sources: ["KXAN", "KVUE"] },
    };
    expect(summaryFor(preview, cache)).toBeUndefined();
    cache.preview = { ...ENTRY_BASE, summary: null, sources: [preview.source] };
    expect(summaryFor(preview, cache)).toBeUndefined();
    expect(summaryFor(recap, cache)).toEqual({ text: "Nebraska won.", sources: ["KXAN", "KVUE"] });
  });

  it("credits the article's publisher if the summary has no source list", () => {
    expect(summaryFor(recap, { recap: { ...ENTRY_BASE, summary: "Nebraska won.", sources: [] } }))
      .toEqual({ text: "Nebraska won.", sources: ["KXAN"] });
  });

  it("returns undefined for an unknown article", () => {
    expect(summaryFor({ id: "missing-id", source: "KXAN" })).toBeUndefined();
  });
});
