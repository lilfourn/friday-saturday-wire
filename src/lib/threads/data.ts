import raw from "../../../data/threads.json";
import type { StreamKey } from "../streams";
import { BUILD_TIME } from "../streams";
import { type ThreadStore, type TrendingThread, trendingThreads } from "./threads";

const STORE = raw as ThreadStore;
const cache = new Map<string, TrendingThread[]>();

/** Surly Horns' hottest threads for a stream: all forums on the home page, none for Westlake. */
export function hotThreads(key: StreamKey, limit = 5): TrendingThread[] {
  if (key === "westlake") return [];
  const cacheKey = `${key}:${limit}`;
  let hit = cache.get(cacheKey);
  if (!hit) {
    hit = trendingThreads(STORE, BUILD_TIME, { ...(key === "all" ? {} : { topic: key }), limit });
    cache.set(cacheKey, hit);
  }
  return hit;
}

/** "162 replies", "2.2k replies". */
export function formatReplies(n: number): string {
  const text = n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1).replace(/\.0$/, "")}k` : String(n);
  return `${text} ${n === 1 ? "reply" : "replies"}`;
}
