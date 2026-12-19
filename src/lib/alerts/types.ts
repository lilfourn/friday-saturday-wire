import type { TopicId } from "../types";

/** A push alert. Stored in data/alerts.json, newest first, and shown at /alerts/<id>/. */
export interface Alert {
  /** URL-safe: the cluster id for news, `<team>-<date>` for a final score. */
  id: string;
  kind: "news" | "score";
  /** The notification headline, in our words: short, facts only. */
  title: string;
  /** The notification's second line: the section, or "Final" and the event for a score. */
  body: string;
  topic: TopicId;
  createdAt: string;
  /** Articles in the story when the alert went out. A later story containing any of them is not alerted again. */
  articleIds: string[];
  clusterId?: string;
  game?: AlertGame;
}

export interface AlertGame {
  team: "Texas" | "Westlake";
  opponent: string;
  /** Local date in Austin, YYYY-MM-DD. */
  date: string;
  /** As published, team's score first: "W 38-17". */
  result: string;
  kickoff?: string;
  event?: string;
}

/** What a notification carries. The service worker opens `url` when it is tapped. */
export interface AlertPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

export function alertPath(alert: Pick<Alert, "id">): string {
  return `/alerts/${alert.id}/`;
}

export function alertPayload(alert: Alert): AlertPayload {
  return { title: alert.title, body: alert.body, url: alertPath(alert), tag: alert.id };
}
