import { buildClusters, displayLead } from "../cluster";
import { dedupeHeadlines } from "../select";
import type { FeedKind } from "../types";
import {
  attachMaterial,
  buildSummaryInput,
  clusterIndex,
  clusterSources,
  concernsMinorSafety,
  inputHash,
  inputSources,
  isHighSchoolStory,
  isThin,
} from "./inputs";
import type { MaterialStore, SummarizableArticle, SummaryCache, SummaryEntry, SummaryInput } from "./types";
import type { Outcome } from "./validate";

const HOUR_MS = 60 * 60 * 1000;
export const MAX_AGE_DAYS = 7;
/** A story whose inputs changed is rewritten at most this often. */
export const REFRESH_AFTER_HOURS = 6;
/** Videos, podcasts and discussion threads keep their own description; only news articles get a summary. */
export const SUMMARY_KINDS: readonly FeedKind[] = ["article"];

export interface Job {
  article: SummarizableArticle;
  input: SummaryInput;
  hash: string;
  sources: string[];
  /** In a story at least two outlets cover. */
  trending: boolean;
}

export interface PlanStats {
  /** Articles the pages show, of a summarized kind, within MAX_AGE_DAYS. */
  candidates: number;
  /** Up to date: same input hash as the stored entry. */
  cached: number;
  /** Inputs changed, but the entry is younger than REFRESH_AFTER_HOURS. */
  deferred: number;
  /** Headline only. */
  thin: number;
  /** High-school stories held back by the minor-safety filter. */
  unsafe: number;
  /** Over SUMMARY_MAX_PER_RUN; picked up by a later run. */
  overBudget: number;
  /** Entries removed: article gone from data/articles.json, or now caught by the minor-safety filter. */
  removed: number;
}

export interface Plan {
  /** The stored entries after pruning, before any new results. */
  cache: SummaryCache;
  /** Stories to send to the model: trending first, then newest first. */
  jobs: Job[];
  stats: PlanStats;
}

export interface PlanOptions {
  now: Date;
  model: string;
  maxPerRun: number;
  materials?: MaterialStore;
}

/** Articles that actually render as a story card on the home page or any topic page. */
function displayedLeadIds(articles: SummarizableArticle[]): Set<string> {
  const deduped = dedupeHeadlines(articles).map((a) => (a.clusterId ? a : { ...a, clusterId: a.id }));
  const ids = new Set<string>();
  for (const cluster of buildClusters(deduped)) {
    ids.add(displayLead(cluster).id);
    for (const topic of cluster.topics) {
      ids.add(displayLead(cluster, topic).id);
    }
  }
  return ids;
}

export function planRun(articles: SummarizableArticle[], cache: SummaryCache, options: PlanOptions): Plan {
  const { now, model, maxPerRun, materials = {} } = options;
  const cutoff = now.getTime() - MAX_AGE_DAYS * 24 * HOUR_MS;
  const index = clusterIndex(articles);
  const shown = displayedLeadIds(articles);
  const candidates = new Set(
    articles
      .filter((a) => shown.has(a.id) && SUMMARY_KINDS.includes(a.kind) && Date.parse(a.publishedAt) >= cutoff)
      .map((a) => a.id),
  );
  const stats: PlanStats = { candidates: 0, cached: 0, deferred: 0, thin: 0, unsafe: 0, overBudget: 0, removed: 0 };
  const kept: SummaryCache = {};
  const pending: { job: Job; hasMaterial: boolean }[] = [];

  for (const article of articles) {
    const entry = cache[article.id];
    const isCandidate = candidates.has(article.id);
    if (!entry && !isCandidate) continue;
    const highSchool = isHighSchoolStory(article, index);
    if (!isCandidate) {
      if (highSchool && concernsMinorSafety(buildSummaryInput(article, index, materials))) continue;
      if (entry) kept[article.id] = entry;
      continue;
    }

    // Only clean heavy transient material upfront when high-school minor-safety filtering requires it.
    let input = buildSummaryInput(article, index, materials, { includeMaterial: highSchool });
    let hasMaterial = highSchool;
    if (highSchool && concernsMinorSafety(input)) {
      stats.unsafe++;
      continue;
    }
    if (entry) kept[article.id] = entry;
    stats.candidates++;

    if (isThin(input)) {
      if (!hasMaterial && materials[article.id]) {
        input = attachMaterial(input, materials[article.id]);
        hasMaterial = true;
      }
      if (isThin(input)) {
        stats.thin++;
        continue;
      }
    }

    const hash = inputHash(input, model);
    if (entry?.inputHash === hash) {
      stats.cached++;
      continue;
    }
    if (entry && now.getTime() - Date.parse(entry.createdAt) < REFRESH_AFTER_HOURS * HOUR_MS) {
      stats.deferred++;
      continue;
    }
    pending.push({
      hasMaterial,
      job: { article, input, hash, sources: inputSources(input), trending: clusterSources(article, index) >= 2 },
    });
  }

  pending.sort(
    (a, b) =>
      Number(b.job.trending) - Number(a.job.trending) ||
      b.job.article.publishedAt.localeCompare(a.job.article.publishedAt) ||
      a.job.article.id.localeCompare(b.job.article.id),
  );
  const selected = pending.slice(0, Math.max(0, maxPerRun));
  const jobs = selected.map(({ job, hasMaterial }) =>
    hasMaterial || !materials[job.article.id] ? job : { ...job, input: attachMaterial(job.input, materials[job.article.id]) },
  );
  stats.overBudget = pending.length - jobs.length;
  stats.removed = Object.keys(cache).length - Object.keys(kept).length;
  return { cache: kept, jobs, stats };
}

/** The entry for a finished job. Skips and rejected outputs are stored as null so they aren't retried until the inputs change. */
export function entryFor(job: Job, outcome: Outcome, model: string, now: Date): SummaryEntry {
  return {
    summary: outcome.kind === "summary" ? outcome.text : null,
    model,
    inputHash: job.hash,
    createdAt: now.toISOString(),
    sources: job.sources,
  };
}

function isEntry(value: unknown): value is SummaryEntry {
  if (typeof value !== "object" || value === null) return false;
  const e = value as Record<string, unknown>;
  return (
    (typeof e.summary === "string" || e.summary === null) &&
    typeof e.model === "string" &&
    typeof e.inputHash === "string" &&
    typeof e.createdAt === "string" &&
    Array.isArray(e.sources) &&
    e.sources.every((s) => typeof s === "string")
  );
}

/** Drops malformed entries, so a hand edit can't break a run. */
export function parseCache(raw: unknown): SummaryCache {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([, entry]) => isEntry(entry))) as SummaryCache;
}

/** Sorted ids and fixed field order, so a run that changes nothing writes the same bytes. */
export function serializeCache(cache: SummaryCache): string {
  const sorted = Object.fromEntries(
    Object.keys(cache)
      .sort()
      .map((id) => {
        const { createdAt, inputHash, model, sources, summary } = cache[id]!;
        return [id, { createdAt, inputHash, model, sources, summary }];
      }),
  );
  return `${JSON.stringify(sorted, null, 2)}\n`;
}
