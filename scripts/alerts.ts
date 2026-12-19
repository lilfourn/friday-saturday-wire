// Picks this run's push alerts: final scores, and at most one big news story (headline written
// by the summary model). Writes data/alerts.json for the build and data/alerts-outbox.json for
// scripts/send-alerts.ts, which runs after the deploy so every alert's page is live when it lands.
import { readFile, writeFile } from "node:fs/promises";
import { DEFAULT_SITE_URL, SITE_NAME } from "../src/config/site";
import { WESTLAKE_SCHEDULE } from "../src/config/westlake-schedule";
import { chooseHeadline, prepareCandidates } from "../src/lib/alerts/headline";
import { newsAlert, newsBlocked, newsCandidates, parseAlerts, pruneAlerts, scoreAlerts, serializeAlerts } from "../src/lib/alerts/select";
import type { Alert } from "../src/lib/alerts/types";
import type { ScheduleGame } from "../src/lib/entities";
import { clusterIndex } from "../src/lib/summarize/inputs";
import { fetchModelInfo, OpenRouterError } from "../src/lib/summarize/openrouter";
import type { Article } from "../src/lib/types";

const ARTICLES_PATH = new URL("../data/articles.json", import.meta.url);
const SCHEDULE_PATH = new URL("../data/schedule.json", import.meta.url);
const ALERTS_PATH = new URL("../data/alerts.json", import.meta.url);
const OUTBOX_PATH = new URL("../data/alerts-outbox.json", import.meta.url);

const DEFAULT_MODEL = "mistralai/mistral-5-nano";
const MAX_TOKENS = 2048;

async function readJson<T>(path: URL, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}

function warn(message: string): void {
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : `warning: ${message}`);
}

async function newsAlerts(articles: Article[], stored: Alert[], now: Date): Promise<Alert[]> {
  const blocked = newsBlocked(stored, now);
  if (blocked) {
    console.log(`alerts: no news alert (${blocked})`);
    return [];
  }
  const prepared = prepareCandidates(newsCandidates(articles, stored, now), clusterIndex(articles));
  if (prepared.length === 0) {
    console.log("alerts: no story is big and fresh enough for a news alert");
    return [];
  }
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    console.log(`alerts: OPENROUTER_API_KEY is not set; skipping ${prepared.length} news candidates`);
    return [];
  }
  const model = process.env.ALERTS_MODEL || process.env.OPENROUTER_MODEL || DEFAULT_MODEL;
  const info = await fetchModelInfo(model, {});
  try {
    const { outcome, firstRejection } = await chooseHeadline(prepared, {
      model,
      structured: info?.structured ?? false,
      maxTokens: MAX_TOKENS,
      reasoningEffort: "low",
      client: { apiKey, siteUrl: process.env.SITE_URL || DEFAULT_SITE_URL, siteName: SITE_NAME },
    });
    const listed = prepared.map((p, i) => `  ${i + 1}. (${p.candidate.cluster.outlets.length} outlets) ${p.candidate.lead.title}`).join("\n");
    console.log(`alerts: ${prepared.length} news candidates with ${model}:\n${listed}`);
    const retry = firstRejection ? ` [retried: ${firstRejection}]` : "";
    if (outcome.kind === "none") console.log(`alerts: the model picked none${retry}`);
    if (outcome.kind === "rejected") warn(`alerts: headline rejected: ${outcome.reason}: ${outcome.text}`);
    if (outcome.kind !== "headline") return [];
    console.log(`alerts: picked ${outcome.pick + 1}: "${outcome.text}"${retry}`);
    return [newsAlert(prepared[outcome.pick]!.candidate, outcome.text, now)];
  } catch (error) {
    if (!(error instanceof OpenRouterError)) throw error;
    warn(`alerts: headline request failed: ${error.message}`);
    return [];
  }
}

async function main(): Promise<void> {
  const now = new Date();
  const [articles, schedule, rawStored] = await Promise.all([
    readJson<Article[]>(ARTICLES_PATH, []),
    readJson<ScheduleGame[]>(SCHEDULE_PATH, []),
    readJson<unknown>(ALERTS_PATH, []),
  ]);
  const stored = parseAlerts(rawStored);
  const scores = scoreAlerts({ texas: schedule, westlake: WESTLAKE_SCHEDULE }, stored, now);
  for (const alert of scores) console.log(`alerts: final score: "${alert.title}" (${alert.body})`);
  const news = await newsAlerts(articles, stored, now);
  const fresh = [...scores, ...news];

  const alerts = pruneAlerts([...fresh, ...stored], now);
  const next = serializeAlerts(alerts);
  if ((await readFile(ALERTS_PATH, "utf8").catch(() => "")) !== next) await writeFile(ALERTS_PATH, next);
  // The send step reads only this run's alerts, so a failed or skipped send is never repeated later.
  await writeFile(OUTBOX_PATH, `${JSON.stringify(fresh.map((a) => a.id))}\n`);
  console.log(`alerts: ${fresh.length} new, ${alerts.length} stored`);
}

await main();
