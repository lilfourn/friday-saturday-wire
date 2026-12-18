import { normalizeTitle } from "./text";
import type { Article } from "./types";

/** Same normalized headline within this window is the same story; a recurring column title further apart is not. */
const HEADLINE_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Drops later copies of a headline (same story syndicated at another URL), keeping the
 * earliest. Input and output are newest first.
 */
export function dedupeHeadlines(newestFirst: Article[]): Article[] {
  const seen = new Map<string, number | number[]>();
  const kept: Article[] = [];
  for (let i = newestFirst.length - 1; i >= 0; i--) {
    const article = newestFirst[i]!;
    const key = normalizeTitle(article.title);
    if (!key) {
      kept.push(article);
      continue;
    }
    const time = Date.parse(article.publishedAt);
    const prev = seen.get(key);
    if (prev === undefined) {
      seen.set(key, time);
      kept.push(article);
    } else if (typeof prev === "number") {
      if (Math.abs(time - prev) <= HEADLINE_WINDOW_MS) continue;
      seen.set(key, [prev, time]);
      kept.push(article);
    } else {
      let duplicate = false;
      for (let j = 0; j < prev.length; j++) {
        if (Math.abs(time - prev[j]!) <= HEADLINE_WINDOW_MS) {
          duplicate = true;
          break;
        }
      }
      if (duplicate) continue;
      prev.push(time);
      kept.push(article);
    }
  }
  return kept.reverse();
}
