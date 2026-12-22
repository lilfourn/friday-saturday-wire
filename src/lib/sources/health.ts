import { pollIntervalMs } from "../../config/feeds";
import type { Feed } from "../types";
import type { IngestState } from "./pipeline";

/** A source with no successful fetch for this long, beyond its own poll interval, is down. */
export const DOWN_AFTER_MS = 24 * 60 * 60 * 1000;

export interface DownSource {
  id: string;
  name: string;
  url: string;
  /** Last successful fetch. */
  since: string;
}

/**
 * Sources that have stopped working. A failed fetch keeps the source's previous state, so
 * `checkedAt` is its last success. Single misses are routine (a publisher's bot filter, a timeout)
 * and don't count, nor does a new source that hasn't loaded yet (see untriedSources).
 */
export function downSources(feeds: readonly Feed[], state: Pick<IngestState, "feeds">, now: Date): DownSource[] {
  return feeds.flatMap((feed) => {
    const since = state.feeds[feed.id]?.checkedAt;
    if (!since || now.getTime() - Date.parse(since) <= DOWN_AFTER_MS + pollIntervalMs(feed)) return [];
    return [{ id: feed.id, name: feed.name, url: feed.url, since }];
  });
}

/** Sources with no successful fetch on record: just added, or wrong from the start. */
export function untriedSources(feeds: readonly Feed[], state: Pick<IngestState, "feeds">): string[] {
  return feeds.filter((feed) => !state.feeds[feed.id]?.checkedAt).map((feed) => feed.id);
}

/** The issue body: one line per source, longest outage first, so an unchanged list gives the same text. */
export function downReport(down: readonly DownSource[]): string {
  const lines = [...down]
    .sort((a, b) => a.since.localeCompare(b.since) || a.id.localeCompare(b.id))
    .map((d) => `- **${d.name}** (\`${d.id}\`): last worked ${d.since.slice(0, 16).replace("T", " ")} UTC. ${d.url}`);
  return `These sources have not loaded for more than a day, so their stories are missing from the site.\n\n${lines.join("\n")}\n\nThis issue updates itself and closes when they all work again.\n`;
}

export const ISSUE_TITLE = "News sources are down";

export interface OpenIssue {
  number: number;
  title: string;
  body: string;
}

/** The one `gh` command that brings the open issue in line with the list, if any is needed. */
export function issueCommand(down: readonly DownSource[], open: readonly OpenIssue[]): string[] | undefined {
  const issue = open.find((i) => i.title === ISSUE_TITLE);
  const report = downReport(down);
  if (down.length === 0) return issue && ["issue", "close", String(issue.number), "--comment", "All sources work again."];
  if (!issue) return ["issue", "create", "--title", ISSUE_TITLE, "--body", report];
  return issue.body.trim() === report.trim() ? undefined : ["issue", "edit", String(issue.number), "--body", report];
}
