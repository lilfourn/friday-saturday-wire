import raw from "../../../data/summaries.json";
import type { Article } from "../types";
import type { SummaryCache } from "./types";

const SUMMARIES = raw as SummaryCache;

export interface StorySummary {
  text: string;
  /** Outlets whose reporting the summary draws on, main story first. */
  sources: string[];
}

export function summaryFor(
  article: Pick<Article, "id" | "source">,
  cache: SummaryCache = SUMMARIES,
): StorySummary | undefined {
  const entry = cache[article.id];
  if (!entry?.summary) return undefined;
  return { text: entry.summary, sources: entry.sources.length ? entry.sources : [article.source] };
}
