import raw from "../../../data/alerts.json";
import { type Cluster, displayLead, otherOutletArticles } from "../cluster";
import { allClusters, BUILD_TIME } from "../streams";
import type { Article } from "../types";
import { parseAlerts, pruneAlerts } from "./select";
import type { Alert } from "./types";

/** Alerts still kept, newest first. Each has a page at /alerts/<id>/. */
export const ALERTS: Alert[] = pruneAlerts(parseAlerts(raw), BUILD_TIME);

export interface AlertStory {
  cluster: Cluster;
  article: Article;
  also: Article[];
}

const HOUR_MS = 60 * 60 * 1000;
const MAX_GAME_STORIES = 6;

/** The story behind a news alert as it stands now: the same cluster, or the one its articles moved into. */
function newsStory(alert: Alert, clusters: readonly Cluster[]): Cluster | undefined {
  const ids = new Set(alert.articleIds);
  return (
    clusters.find((c) => c.id === alert.clusterId) ??
    clusters.find((c) => c.articles.some((a) => ids.has(a.id)))
  );
}

/**
 * Coverage of a final score: stories naming the opponent that broke after kickoff (so no
 * previews), most outlets first. Westlake has no kickoff times; its games are evening games.
 */
function gameStories(alert: Alert, clusters: readonly Cluster[]): Cluster[] {
  const game = alert.game!;
  const from = game.kickoff ? Date.parse(game.kickoff) : Date.parse(`${game.date}T23:00:00Z`);
  const until = from + 36 * HOUR_MS;
  const opponent = game.opponent.toLowerCase();
  return clusters
    .filter((c) => {
      const first = Date.parse(c.lead.publishedAt);
      return (
        c.topics.includes(alert.topic) &&
        first >= from &&
        first <= until &&
        (c.entities.includes(game.opponent) || c.articles.some((a) => a.title.toLowerCase().includes(opponent)))
      );
    })
    .sort((a, b) => b.outlets.length - a.outlets.length || b.newestAt - a.newestAt)
    .slice(0, MAX_GAME_STORIES);
}

/** What an alert's page shows, best first. Empty once the articles have aged out of the store. */
export function alertStories(alert: Alert): AlertStory[] {
  const clusters = allClusters().filter((c) => c.topics.length > 0);
  const picked = alert.kind === "score" ? gameStories(alert, clusters) : [newsStory(alert, clusters)].filter((c): c is Cluster => Boolean(c));
  return picked.map((cluster) => {
    const article = displayLead(cluster, cluster.topics.includes(alert.topic) ? alert.topic : undefined);
    return { cluster, article, also: otherOutletArticles(cluster, article) };
  });
}
