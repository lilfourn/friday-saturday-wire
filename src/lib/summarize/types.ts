import type { Article } from "../types";

/** `clusterId` comes from the ingest's story clustering; until that lands, every article is its own story. */
export type SummarizableArticle = Article & { clusterId?: string };

/**
 * Publisher text beyond the stored one-sentence snippet, read from data/source-material.json.
 * The ingest may write it; the file is gitignored and used only as model input, never shown or committed.
 * Everything here must come from the publisher's own feed item or the page's link-preview
 * metadata. Article pages are never fetched for body text.
 */
export interface SourceMaterial {
  /** The full feed description (RSS description, Atom summary) or og:description / JSON-LD description, as plain text. */
  description?: string;
  /** Full item text, only when the publisher's own feed item carried it (RSS content:encoded, Atom content). */
  feedContent?: string;
}

/** Article id to material. */
export type MaterialStore = Record<string, SourceMaterial>;

export interface CoverageItem {
  source: string;
  title: string;
  /** The stored one-sentence snippet. */
  snippet?: string;
}

/** Everything the model sees about one story. */
export interface SummaryInput {
  id: string;
  /** Westlake stories, which have stricter rules about students. */
  highSchool: boolean;
  /** `description` and `feedContent` come from the transient material store and are left out of the input hash. */
  main: CoverageItem & { description?: string; feedContent?: string };
  /** Other outlets' reports in the same cluster. */
  coverage: CoverageItem[];
}

export interface SummaryEntry {
  /** null when the model skipped the story or its output failed validation. */
  summary: string | null;
  model: string;
  inputHash: string;
  createdAt: string;
  /** Outlets whose reporting went into the summary, main story first. */
  sources: string[];
}

/** data/summaries.json: article id to entry. */
export type SummaryCache = Record<string, SummaryEntry>;
