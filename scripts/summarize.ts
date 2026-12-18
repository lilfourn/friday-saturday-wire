import { readFile, writeFile } from "node:fs/promises";
import { DEFAULT_SITE_URL, SITE_NAME } from "../src/config/site";
import { fetchModelInfo, type ModelInfo, OpenRouterError, type Usage } from "../src/lib/summarize/openrouter";
import { entryFor, type Job, parseCache, planRun, serializeCache } from "../src/lib/summarize/plan";
import { summarizeJob } from "../src/lib/summarize/run";
import type { MaterialStore, SummarizableArticle } from "../src/lib/summarize/types";
import type { Outcome } from "../src/lib/summarize/validate";

const ARTICLES_PATH = new URL("../data/articles.json", import.meta.url);
const SUMMARIES_PATH = new URL("../data/summaries.json", import.meta.url);
const MATERIAL_PATH = new URL("../data/source-material.json", import.meta.url);

/**
 * Chosen 2026-12-18 on 30 real stories against prompt v2: 30/30 passed validation, about 43
 * words, 2.0 s median, $0.14 per 1,000 stories. Claude Haiku 5.5 passed 10/12 at $0.38; GLM 5.3
 * Flash passed 28/30 at $0.22 (faster, at 1.2 s); Gemma 4 26B ran out of tokens on most stories.
 */
const DEFAULT_MODEL = "mistralai/mistral-5-nano";
const DEFAULT_MAX_PER_RUN = 40;
const DEFAULT_CONCURRENCY = 8;
const MAX_CONCURRENCY = 16;
/** Room for the model's reasoning as well as the summary; billing is by tokens used. */
const MAX_TOKENS = 2048;
/** Low: the model comparison above ran at low effort, and every reply passed the grounding checks. */
const REASONING_EFFORT = "low";

async function readJson<T>(path: URL, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}

async function writeIfChanged(path: URL, content: string): Promise<boolean> {
  const current = await readFile(path, "utf8").catch(() => null);
  if (current === content) return false;
  await writeFile(path, content);
  return true;
}

function warn(message: string): void {
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : `warning: ${message}`);
}

function concurrencyLimit(): number {
  const raw = process.env.SUMMARY_CONCURRENCY;
  if (!raw) return DEFAULT_CONCURRENCY;
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 1 && n <= MAX_CONCURRENCY) return n;
  warn(`SUMMARY_CONCURRENCY=${raw} must be an integer 1..${MAX_CONCURRENCY}; using ${DEFAULT_CONCURRENCY}`);
  return DEFAULT_CONCURRENCY;
}

function maxPerRun(): number {
  const raw = process.env.SUMMARY_MAX_PER_RUN;
  if (!raw) return DEFAULT_MAX_PER_RUN;
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 0) return n;
  warn(`SUMMARY_MAX_PER_RUN=${raw} is not a whole number; using ${DEFAULT_MAX_PER_RUN}`);
  return DEFAULT_MAX_PER_RUN;
}

function costOf(usage: Usage, info: ModelInfo | undefined): number | undefined {
  if (usage.cost !== undefined) return usage.cost;
  if (!info?.pricing) return undefined;
  return usage.promptTokens * info.pricing.prompt + usage.completionTokens * info.pricing.completion;
}

function describe(job: Job): string {
  const title = job.article.title.length > 70 ? `${job.article.title.slice(0, 69)}…` : job.article.title;
  return `${job.article.id} (${job.article.source}) "${title}"`;
}

async function main(): Promise<void> {
  const now = new Date();
  const model = process.env.OPENROUTER_MODEL || DEFAULT_MODEL;
  const [articles, rawStored, materials] = await Promise.all([
    readJson<SummarizableArticle[]>(ARTICLES_PATH, []),
    readJson<unknown>(SUMMARIES_PATH, {}),
    readJson<MaterialStore>(MATERIAL_PATH, {}),
  ]);
  const stored = parseCache(rawStored);

  const plan = planRun(articles, stored, { now, model, maxPerRun: maxPerRun(), materials });
  const { stats } = plan;
  console.log(
    `summarize: ${stats.candidates} candidates, ${stats.cached} up to date, ${stats.deferred} deferred (<6h), ` +
      `${stats.thin} headline-only, ${stats.unsafe} held by minor-safety filter, ${plan.jobs.length} to write, ` +
      `${stats.overBudget} over budget, ${stats.removed} removed`,
  );

  const cache = { ...plan.cache };
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    console.log(`summarize: OPENROUTER_API_KEY is not set; skipping ${plan.jobs.length} summaries`);
  } else if (plan.jobs.length > 0) {
    const info = await fetchModelInfo(model, {});
    const structured = info?.structured ?? false;
    if (!info) warn(`summarize: could not look up ${model} on OpenRouter; using plain-text replies`);
    const settings = {
      model,
      structured,
      maxTokens: MAX_TOKENS,
      reasoningEffort: REASONING_EFFORT,
      client: { apiKey, siteUrl: process.env.SITE_URL || DEFAULT_SITE_URL, siteName: SITE_NAME },
    } as const;
    const totals = { calls: 0, promptTokens: 0, completionTokens: 0, reasoningTokens: 0, cost: 0, costKnown: true };
    const counts: Record<Outcome["kind"] | "failed" | "repaired", number> = { summary: 0, skip: 0, rejected: 0, failed: 0, repaired: 0 };
    let fatal: OpenRouterError | undefined;

    const queue = [...plan.jobs];
    const worker = async () => {
      for (let job = queue.shift(); job && !fatal; job = queue.shift()) {
        try {
          const { outcome, usage, repaired, firstRejection } = await summarizeJob(job, settings);
          for (const call of usage) {
            totals.calls++;
            totals.promptTokens += call.promptTokens;
            totals.completionTokens += call.completionTokens;
            totals.reasoningTokens += call.reasoningTokens;
            const cost = costOf(call, info);
            if (cost === undefined) totals.costKnown = false;
            else totals.cost += cost;
          }
          counts[outcome.kind]++;
          if (repaired) counts.repaired++;
          cache[job.article.id] = entryFor(job, outcome, model, now);
          const retry = firstRejection ? ` [retried: ${firstRejection}]` : "";
          if (outcome.kind === "summary") console.log(`summary  ${describe(job)}${retry}: ${outcome.text}`);
          else if (outcome.kind === "skip") console.log(`skip     ${describe(job)}${retry}`);
          else warn(`summarize: rejected ${describe(job)}: ${outcome.reason}: ${outcome.text}`);
        } catch (error) {
          if (!(error instanceof OpenRouterError)) throw error;
          counts.failed++;
          if (error.fatal) fatal = error;
          else warn(`summarize: ${describe(job)} failed: ${error.message}`);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrencyLimit(), plan.jobs.length) }, worker));

    if (fatal) warn(`summarize: stopped early: ${fatal.message}`);
    const cost = totals.costKnown ? `$${totals.cost.toFixed(5)}` : "unknown";
    console.log(
      `summarize: ${counts.summary} written (${counts.repaired} on a retry), ${counts.skip} skipped, ${counts.rejected} rejected, ${counts.failed} failed; ` +
        `${totals.calls} calls, ${totals.promptTokens} input + ${totals.completionTokens} output tokens ` +
        `(${totals.reasoningTokens} reasoning), cost ${cost} with ${model}${structured ? "" : " (plain-text replies)"}`,
    );
  }

  const changed = await writeIfChanged(SUMMARIES_PATH, serializeCache(cache));
  console.log(`summarize: ${Object.keys(cache).length} stored; ${changed ? "data/summaries.json updated" : "no changes"}`);
}

await main();
