import { type Cluster, displayLead, otherOutletArticles, outletKey, titleTokens } from "./cluster";
import { clusterLeadTokens, type RankedCluster } from "./rank";
import type { Article, TopicId } from "./types";

const HOUR_MS = 60 * 60 * 1000;

export const FEED_CONFIG = {
  /** Items older than this appear only after every fresher item. */
  staleAfterHours: 7 * 24,
  /** MMR: relevance minus this times the highest headline similarity to the last few items. */
  diversityWeight: 0.3,
  diversityLookback: 3,
  /** Home stream: a Westlake story from this window is placed in the first `westlakeTopSlots`. */
  westlakeRecentHours: 72,
  westlakeTopSlots: 5,
  /** Home stream: then about one Westlake story in every 8 items and one UT-sports story in every 6. */
  westlakeEvery: 8,
  athleticsEvery: 6,
  pageSize: 20,
};

export interface StreamItem {
  cluster: Cluster;
  score: number;
  /** The article shown (displayLead in the stream's topic). */
  article: Article;
  /** One article from each other outlet covering the story. */
  also: Article[];
}

export interface StreamOptions {
  now: Date;
  /** Topic pages: only clusters with an article in the topic, and no topic quotas. */
  topic?: TopicId;
}

interface Candidate {
  item: StreamItem;
  outlet: string;
  tokens: string[];
  westlake: boolean;
  recentWestlake: boolean;
  athletics: boolean;
  /** Position in rank order, for deterministic ties. */
  rank: number;
}

interface PhaseState {
  prevOutlet: string | undefined;
  placedCount: number;
  westlakePlaced: boolean;
  lastWestlakePos: number;
  lastAthleticsPos: number;
  /** Sliding window of the last `diversityLookback` placed candidates' tokens. */
  recentTokens: string[][];
}

interface IntrusiveList {
  head: number;
  next: Int32Array;
  prev: Int32Array;
}

function buildList(indices: number[], size: number): IntrusiveList {
  const next = new Int32Array(size).fill(-1);
  const prev = new Int32Array(size).fill(-1);
  let head = -1;
  for (let k = 0; k < indices.length; k++) {
    const idx = indices[k]!;
    if (k === 0) {
      head = idx;
    } else {
      const prevIdx = indices[k - 1]!;
      next[prevIdx] = idx;
      prev[idx] = prevIdx;
    }
  }
  return { head, next, prev };
}

function removeFromList(list: IntrusiveList, idx: number): void {
  const p = list.prev[idx]!;
  const n = list.next[idx]!;
  if (p !== -1) list.next[p] = n;
  else list.head = n;
  if (n !== -1) list.prev[n] = p;
  list.prev[idx] = -1;
  list.next[idx] = -1;
}

/**
 * Orders one phase (fresh or stale) of the stream. At each position:
 * 1. candidates from the previous item's outlet are skipped while any other outlet remains;
 * 2. on the home stream, a due quota (Westlake in the top slots, then Westlake about 1 in 8,
 *    then UT sports about 1 in 6) takes its best allowed candidate;
 * 3. otherwise MMR picks the best relevance minus redundancy with the last few items.
 *
 * Uses an inverted token index to maintain exact Jaccard similarities against the sliding
 * lookback window in Float64Arrays, plus exact branch-and-bound (`normScore < bestVal`).
 */
function orderPhase(candidates: Candidate[], quotas: boolean, state: PhaseState): StreamItem[] {
  const m = candidates.length;
  if (m === 0) return [];

  let maxScore = 1e-9;
  for (let i = 0; i < m; i++) {
    const s = candidates[i]!.item.score;
    if (s > maxScore) maxScore = s;
  }

  const sorted = candidates.slice().sort((a, b) => b.item.score / maxScore - a.item.score / maxScore || a.rank - b.rank);
  const normScores = new Float64Array(m);
  const tokLens = new Int32Array(m);
  const removed = new Uint8Array(m);
  const outletCounts = new Map<string, number>();
  const postings = new Map<string, number[]>();
  const allNext = new Int32Array(m);
  const allPrev = new Int32Array(m);
  const rwIdx: number[] = [];
  const wIdx: number[] = [];
  const athIdx: number[] = [];

  for (let i = 0; i < m; i++) {
    const x = sorted[i]!;
    normScores[i] = x.item.score / maxScore;
    outletCounts.set(x.outlet, (outletCounts.get(x.outlet) ?? 0) + 1);
    allPrev[i] = i - 1;
    allNext[i] = i + 1 < m ? i + 1 : -1;
    const toks = x.tokens;
    tokLens[i] = toks.length;
    for (let t = 0; t < toks.length; t++) {
      const tok = toks[t]!;
      let list = postings.get(tok);
      if (!list) {
        list = [i];
        postings.set(tok, list);
      } else {
        list.push(i);
      }
    }
    if (quotas) {
      if (x.recentWestlake) rwIdx.push(i);
      if (x.westlake) wIdx.push(i);
      if (x.athletics) athIdx.push(i);
    }
  }

  const allList: IntrusiveList = { head: 0, next: allNext, prev: allPrev };
  const rwList = quotas && rwIdx.length > 0 ? buildList(rwIdx, m) : undefined;
  const wList = quotas && wIdx.length > 0 ? buildList(wIdx, m) : undefined;
  const athList = quotas && athIdx.length > 0 ? buildList(athIdx, m) : undefined;

  const c = FEED_CONFIG;
  const divWeight = c.diversityWeight;
  const lookback = c.diversityLookback;

  // Ring buffer of exact Jaccard similarity arrays against the last `lookback` placed items.
  const simSlots: Float64Array[] = Array.from({ length: lookback }, () => new Float64Array(m));
  const sharedBuf = new Int32Array(m);
  const touchedBuf = new Int32Array(m);
  let activeSlots = 0;
  let nextSlot = 0;

  const fillSlot = (slotIdx: number, toks: readonly string[]) => {
    const slot = simSlots[slotIdx]!;
    slot.fill(0);
    const nb = toks.length;
    if (nb === 0) return;
    let touchedCount = 0;
    for (let t = 0; t < nb; t++) {
      const list = postings.get(toks[t]!);
      if (!list) continue;
      for (let p = 0; p < list.length; p++) {
        const idx = list[p]!;
        if (removed[idx]) continue;
        if (sharedBuf[idx] === 0) touchedBuf[touchedCount++] = idx;
        sharedBuf[idx]!++;
      }
    }
    for (let u = 0; u < touchedCount; u++) {
      const idx = touchedBuf[u]!;
      const s = sharedBuf[idx]!;
      sharedBuf[idx] = 0;
      slot[idx] = s / (tokLens[idx]! + nb - s);
    }
  };

  // Seed ring buffer with any carried-over tokens from the previous phase (fresh -> stale).
  if (lookback > 0) {
    const carried = state.recentTokens;
    for (let k = 0; k < carried.length; k++) {
      fillSlot(nextSlot, carried[k]!);
      nextSlot = (nextSlot + 1) % lookback;
      if (activeSlots < lookback) activeSlots++;
    }
  }

  const sim0 = simSlots[0];
  const sim1 = simSlots[1];
  const sim2 = simSlots[2];

  const out: StreamItem[] = new Array(m);
  let remainingCount = m;

  const pickBest = (list: IntrusiveList, skipOutlet: string | undefined): number => {
    let bestIdx = -1;
    let bestVal = -Infinity;
    let bestRank = Infinity;

    if (activeSlots === 0) {
      for (let idx = list.head; idx !== -1; idx = list.next[idx]!) {
        const x = sorted[idx]!;
        if (skipOutlet !== undefined && x.outlet === skipOutlet) continue;
        const ns = normScores[idx]!;
        if (ns < bestVal) break;
        if (ns > bestVal || (ns === bestVal && x.rank < bestRank)) {
          bestIdx = idx;
          bestVal = ns;
          bestRank = x.rank;
        }
      }
      return bestIdx;
    }

    if (lookback === 3 && activeSlots === 3) {
      const s0Arr = sim0!;
      const s1Arr = sim1!;
      const s2Arr = sim2!;
      for (let idx = list.head; idx !== -1; idx = list.next[idx]!) {
        const x = sorted[idx]!;
        if (skipOutlet !== undefined && x.outlet === skipOutlet) continue;
        const ns = normScores[idx]!;
        if (ns < bestVal) break;
        const a = s0Arr[idx]!;
        const b = s1Arr[idx]!;
        const d = s2Arr[idx]!;
        const maxSim = a >= b ? (a >= d ? a : d) : b >= d ? b : d;
        const val = ns - divWeight * maxSim;
        if (val > bestVal || (val === bestVal && x.rank < bestRank)) {
          bestIdx = idx;
          bestVal = val;
          bestRank = x.rank;
        }
      }
      return bestIdx;
    }

    for (let idx = list.head; idx !== -1; idx = list.next[idx]!) {
      const x = sorted[idx]!;
      if (skipOutlet !== undefined && x.outlet === skipOutlet) continue;
      const ns = normScores[idx]!;
      if (ns < bestVal) break;
      let maxSim = 0;
      for (let k = 0; k < activeSlots; k++) {
        const sim = simSlots[k]![idx]!;
        if (sim > maxSim) maxSim = sim;
      }
      const val = ns - divWeight * maxSim;
      if (val > bestVal || (val === bestVal && x.rank < bestRank)) {
        bestIdx = idx;
        bestVal = val;
        bestRank = x.rank;
      }
    }
    return bestIdx;
  };

  for (let step = 0; step < m; step++) {
    const prevOutlet = state.prevOutlet;
    const skipOutlet =
      prevOutlet !== undefined && (outletCounts.get(prevOutlet) ?? 0) < remainingCount ? prevOutlet : undefined;

    let chosen = -1;
    if (quotas) {
      const position = state.placedCount;
      if (!state.westlakePlaced && position >= 2 && position < c.westlakeTopSlots && rwList && rwList.head !== -1) {
        chosen = pickBest(rwList, skipOutlet);
      }
      if (chosen === -1 && wList && wList.head !== -1 && position - 1 - state.lastWestlakePos >= c.westlakeEvery - 1) {
        chosen = pickBest(wList, skipOutlet);
      }
      if (chosen === -1 && athList && athList.head !== -1 && position - 1 - state.lastAthleticsPos >= c.athleticsEvery - 1) {
        chosen = pickBest(athList, skipOutlet);
      }
    }
    if (chosen === -1) {
      chosen = pickBest(allList, skipOutlet);
    }

    const best = sorted[chosen]!;
    removed[chosen] = 1;
    removeFromList(allList, chosen);
    if (quotas) {
      if (best.recentWestlake && rwList) removeFromList(rwList, chosen);
      if (best.westlake && wList) removeFromList(wList, chosen);
      if (best.athletics && athList) removeFromList(athList, chosen);
    }

    outletCounts.set(best.outlet, outletCounts.get(best.outlet)! - 1);
    remainingCount--;

    out[step] = best.item;
    if (best.westlake) {
      state.westlakePlaced = true;
      state.lastWestlakePos = state.placedCount;
    }
    if (best.athletics) {
      state.lastAthleticsPos = state.placedCount;
    }
    state.placedCount++;
    state.prevOutlet = best.outlet;
    if (lookback > 0) {
      if (state.recentTokens.length >= lookback) state.recentTokens.shift();
      state.recentTokens.push(best.tokens);
      if (remainingCount > 0) {
        fillSlot(nextSlot, best.tokens);
        nextSlot = (nextSlot + 1) % lookback;
        if (activeSlots < lookback) activeSlots++;
      }
    }
  }
  return out;
}

/**
 * The ranked stream: fresh items first (diversity re-ranked, with quotas on the home stream),
 * then items older than staleAfterHours in the same way. Each cluster appears once.
 */
export function orderStream(ranked: RankedCluster[], options: StreamOptions): StreamItem[] {
  const { now, topic } = options;
  const c = FEED_CONFIG;
  const nowMs = now.getTime();
  const staleCutoff = nowMs - c.staleAfterHours * HOUR_MS;
  const westlakeRecentMs = c.westlakeRecentHours * HOUR_MS;

  const fresh: Candidate[] = [];
  const stale: Candidate[] = [];
  let rank = 0;

  for (let i = 0; i < ranked.length; i++) {
    const r = ranked[i]!;
    if (topic && !r.cluster.topics.includes(topic)) continue;
    const article = displayLead(r.cluster, topic);
    const westlake = r.cluster.topics.includes("westlake");
    const candidate: Candidate = {
      item: { cluster: r.cluster, score: r.score, article, also: otherOutletArticles(r.cluster, article) },
      outlet: outletKey(article.source),
      tokens: article === r.cluster.lead ? clusterLeadTokens(r.cluster) : titleTokens(article.title),
      westlake,
      recentWestlake: westlake && nowMs - r.cluster.newestAt <= westlakeRecentMs,
      athletics: r.cluster.topics.includes("texas-athletics"),
      rank: rank++,
    };
    if (r.cluster.newestAt >= staleCutoff) fresh.push(candidate);
    else stale.push(candidate);
  }

  const state: PhaseState = {
    prevOutlet: undefined,
    placedCount: 0,
    westlakePlaced: false,
    lastWestlakePos: -1,
    lastAthleticsPos: -1,
    recentTokens: [],
  };
  const quotas = !topic;
  const orderedFresh = orderPhase(fresh, quotas, state);
  const orderedStale = orderPhase(stale, quotas, state);
  if (orderedStale.length === 0) return orderedFresh;
  if (orderedFresh.length === 0) return orderedStale;
  return [...orderedFresh, ...orderedStale];
}

export interface StreamPage {
  number: number;
  items: StreamItem[];
}

/** Splits the stream into pages of `size`; every item lands on exactly one page. */
export function paginate<T>(items: T[], size = FEED_CONFIG.pageSize): { number: number; items: T[] }[] {
  const pages: { number: number; items: T[] }[] = [];
  for (let i = 0; i < items.length; i += size) pages.push({ number: pages.length + 1, items: items.slice(i, i + size) });
  return pages.length > 0 ? pages : [{ number: 1, items: [] }];
}

/** URLs for page n of a stream: the full page (no JS, SEO) and the fragment the client script appends. */
export function streamUrls(slug: string | undefined, n: number): { page: string; fragment: string } {
  const base = slug ? `/${slug}/` : "/";
  return {
    page: n === 1 ? base : `${base}page/${n}/`,
    fragment: `/feed/${slug ?? "all"}/${n}/`,
  };
}
