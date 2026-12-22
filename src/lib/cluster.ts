import { FEED_WEIGHTS } from "../config/feeds";
import { normalizeTitle } from "./text";
import type { Article, TopicId } from "./types";

/**
 * Story clustering. Two articles are linked when they were published within WINDOW_MS of each
 * other and their headline tokens overlap enough (weighted Jaccard, entity names weighted up).
 * Links are applied strongest first, in a total order that depends only on the set of
 * articles, and a merge is refused when it would stretch a cluster past the window or when the
 * two groups are not similar on average (the guard against chaining A~B~C into one story).
 * So the result is deterministic and independent of input order.
 */

export const CLUSTER_CONFIG = {
  /** Articles further apart than this are never the same story: a day later it is a follow-up. */
  windowMs: 24 * 60 * 60 * 1000,
  /** Minimum weighted Jaccard similarity for a link. */
  linkThreshold: 0.4,
  /** Minimum shared tokens for a link, so two short headlines need real overlap. */
  minShared: 2,
  /**
   * Minimum shared tokens that are not part of a tagged name. Two headlines that share only
   * "Sarkisian" and "Manning" are about the same people, not the same news.
   */
  minPlainShared: 1,
  /** Minimum average similarity across two groups being merged (chaining guard). */
  mergeThreshold: 0.3,
  /** Weight of a token that belongs to a tagged entity name (player, coach, opponent). */
  entityWeight: 1.5,
  maxClusterSize: 20,
};

const STOPWORDS = new Set(
  (
    "a an the and or but of to in on at for from by with as is are was were be been being it its this that these those " +
    "after before over under into about vs v amid up down out off than then so if not no yes how what why who when where which " +
    "will would can could should may might must has have had do does did new more most first last next one two three " +
    "texas longhorn longhorns horn horns ut austin westlake chap chaps chaparral chaparrals football college game team " +
    "season week news report says said watch video podcast live update updates breaking his her their our your we they he she you i " +
    "jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september october november december " +
    "media availability press conference postgame pregame full"
  ).split(" "),
);

function isShortDigits(w: string): boolean {
  const len = w.length;
  if (len === 0 || len > 2) return false;
  const c0 = w.charCodeAt(0);
  if (c0 < 48 || c0 > 57) return false;
  if (len === 1) return true;
  const c1 = w.charCodeAt(1);
  return c1 >= 48 && c1 <= 57;
}

export function titleTokens(title: string): string[] {
  const norm = normalizeTitle(title);
  if (norm.length === 0) return [];
  const out: string[] = [];
  let start = 0;
  const len = norm.length;
  while (start < len) {
    let end = norm.indexOf(" ", start);
    if (end === -1) end = len;
    const wLen = end - start;
    if (wLen > 1) {
      let w =
        wLen > 3 && norm.charCodeAt(end - 1) === 115 /* s */ && norm.charCodeAt(end - 2) !== 115 /* s */
          ? norm.slice(start, end - 1)
          : norm.slice(start, end);
      if (w.length > 1 && !STOPWORDS.has(w) && !isShortDigits(w)) {
        out.push(w);
      }
    }
    start = end + 1;
  }
  if (out.length <= 1) return out;
  out.sort();
  let write = 1;
  for (let i = 1; i < out.length; i++) {
    if (out[i] !== out[write - 1]) out[write++] = out[i]!;
  }
  out.length = write;
  return out;
}

/** Unweighted Jaccard similarity over two sorted, deduplicated token arrays (zero allocations). */
export function sortedJaccard(a: readonly string[], b: readonly string[]): number {
  const na = a.length;
  const nb = b.length;
  if (na === 0 || nb === 0) return 0;
  let i = 0;
  let j = 0;
  let shared = 0;
  while (i < na && j < nb) {
    const ta = a[i]!;
    const tb = b[j]!;
    if (ta === tb) {
      shared++;
      i++;
      j++;
    } else if (ta < tb) {
      i++;
    } else {
      j++;
    }
  }
  return shared / (na + nb - shared);
}

/** Weighted Jaccard over parallel sorted integer token IDs and weights. */
function pairWeightedJaccard(
  idsA: Int32Array,
  wtsA: Float64Array,
  totA: number,
  idsB: Int32Array,
  wtsB: Float64Array,
  totB: number,
): number {
  const na = idsA.length;
  const nb = idsB.length;
  if (na === 0 || nb === 0) return 0;
  let i = 0;
  let j = 0;
  let inter = 0;
  let minSum = 0;
  while (i < na && j < nb) {
    const a = idsA[i]!;
    const b = idsB[j]!;
    if (a === b) {
      const wa = wtsA[i]!;
      const wb = wtsB[j]!;
      inter += wa >= wb ? wa : wb;
      minSum += wa <= wb ? wa : wb;
      i++;
      j++;
    } else if (a < b) {
      i++;
    } else {
      j++;
    }
  }
  if (inter === 0) return 0;
  const union = totA + totB - minSum;
  return union === 0 ? 0 : inter / union;
}

/** clusterId for every article id: the id of the earliest article in its cluster. */
export function assignClusters(articles: Article[]): Map<string, string> {
  const byId = new Map<string, Article>();
  for (let i = 0; i < articles.length; i++) {
    const art = articles[i]!;
    byId.set(art.id, art);
  }
  const n = byId.size;
  if (n === 0) return new Map();

  const rawProfiles: { article: Article; time: number }[] = new Array(n);
  let pIdx = 0;
  for (const article of byId.values()) {
    rawProfiles[pIdx++] = { article, time: Date.parse(article.publishedAt) };
  }
  rawProfiles.sort((a, b) => a.time - b.time || a.article.id.localeCompare(b.article.id));

  const { windowMs, linkThreshold, minShared, minPlainShared, mergeThreshold, entityWeight, maxClusterSize } = CLUSTER_CONFIG;
  const ids: string[] = new Array(n);
  const times = new Float64Array(n);
  const tokIds: Int32Array[] = new Array(n);
  const tokWts: Float64Array[] = new Array(n);
  const totalWeights = new Float64Array(n);

  const tokenToId = new Map<string, number>();
  const postIdx: number[][] = [];
  const postWt: number[][] = [];
  const entityTokenCache = new Map<string, string[]>();

  const getEntityTokens = (name: string): string[] => {
    let toks = entityTokenCache.get(name);
    if (!toks) {
      toks = titleTokens(name);
      entityTokenCache.set(name, toks);
    }
    return toks;
  };

  for (let i = 0; i < n; i++) {
    const entry = rawProfiles[i]!;
    const article = entry.article;
    ids[i] = article.id;
    times[i] = entry.time;

    const tokens = titleTokens(article.title);
    const k = tokens.length;
    if (k === 0) {
      tokIds[i] = new Int32Array(0);
      tokWts[i] = new Float64Array(0);
      continue;
    }

    let entityToks: Set<string> | undefined;
    const ents = article.entities;
    if (ents && ents.length > 0) {
      entityToks = new Set();
      for (let e = 0; e < ents.length; e++) {
        const et = getEntityTokens(ents[e]!);
        for (let m = 0; m < et.length; m++) entityToks.add(et[m]!);
      }
    }

    const tIds = new Int32Array(k);
    const tWts = new Float64Array(k);
    let tot = 0;
    for (let m = 0; m < k; m++) {
      const tok = tokens[m]!;
      let tid = tokenToId.get(tok);
      if (tid === undefined) {
        tid = postIdx.length;
        tokenToId.set(tok, tid);
        postIdx.push([]);
        postWt.push([]);
      }
      const w = entityToks?.has(tok) ? entityWeight : 1;
      tIds[m] = tid;
      tWts[m] = w;
      tot += w;
    }

    // Insertion-sort parallel (tIds, tWts) by tid ascending for merge-time two-pointer Jaccard
    for (let m = 1; m < k; m++) {
      const idVal = tIds[m]!;
      const wtVal = tWts[m]!;
      let pos = m - 1;
      while (pos >= 0 && tIds[pos]! > idVal) {
        tIds[pos + 1] = tIds[pos]!;
        tWts[pos + 1] = tWts[pos]!;
        pos--;
      }
      tIds[pos + 1] = idVal;
      tWts[pos + 1] = wtVal;
    }

    tokIds[i] = tIds;
    tokWts[i] = tWts;
    totalWeights[i] = tot;

    for (let m = 0; m < k; m++) {
      const tid = tIds[m]!;
      postIdx[tid]!.push(i);
      postWt[tid]!.push(tWts[m]!);
    }
  }

  // Generate candidate edges strictly within windowMs via inverted posting lists.
  const numTokens = postIdx.length;
  const postCursor = new Int32Array(numTokens);
  const sharedCount = new Int32Array(n);
  const plainCount = new Int32Array(n);
  const interSum = new Float64Array(n);
  const minSum = new Float64Array(n);
  const touched = new Int32Array(n);
  const edges: { a: number; b: number; score: number }[] = [];

  for (let i = 0; i < n; i++) {
    const tIds = tokIds[i]!;
    const k = tIds.length;
    if (k < minShared) continue;
    const tWts = tokWts[i]!;
    const ti = times[i]!;
    const totI = totalWeights[i]!;
    let touchedCount = 0;

    // Exact prefix filter (when minShared >= 2): any j sharing >= 2 tokens with i MUST share
    // at least 1 token outside i's single highest-frequency token (e.g., "texa", "2026").
    let skipM = -1;
    let skipTid = -1;
    let skipWi = 0;
    if (minShared >= 2) {
      let maxPostLen = -1;
      for (let m = 0; m < k; m++) {
        const pLen = postIdx[tIds[m]!]!.length;
        if (pLen > maxPostLen) {
          maxPostLen = pLen;
          skipM = m;
        }
      }
      skipTid = tIds[skipM]!;
      skipWi = tWts[skipM]!;
    }

    for (let m = 0; m < k; m++) {
      if (m === skipM) continue;
      const tid = tIds[m]!;
      const wi = tWts[m]!;
      const pList = postIdx[tid]!;
      const wList = postWt[tid]!;
      const pLen = pList.length;
      let p = postCursor[tid]!;
      while (p < pLen && pList[p]! <= i) p++;
      postCursor[tid] = p;

      for (; p < pLen; p++) {
        const j = pList[p]!;
        if (times[j]! - ti > windowMs) break;
        const wj = wList[p]!;
        if (sharedCount[j] === 0) touched[touchedCount++] = j;
        sharedCount[j]!++;
        if (wi <= 1 && wj <= 1) plainCount[j]!++;
        interSum[j]! += wi >= wj ? wi : wj;
        minSum[j]! += wi <= wj ? wi : wj;
      }
    }

    for (let u = 0; u < touchedCount; u++) {
      const j = touched[u]!;
      let sc = sharedCount[j]!;
      let plain = plainCount[j]!;
      let inter = interSum[j]!;
      let minS = minSum[j]!;
      sharedCount[j] = 0;
      plainCount[j] = 0;
      interSum[j] = 0;
      minSum[j] = 0;

      if (skipTid !== -1) {
        const jIds = tokIds[j]!;
        for (let q = 0; q < jIds.length; q++) {
          const jtid = jIds[q]!;
          if (jtid === skipTid) {
            const wj = tokWts[j]![q]!;
            sc++;
            if (skipWi <= 1 && wj <= 1) plain++;
            inter += skipWi >= wj ? skipWi : wj;
            minS += skipWi <= wj ? skipWi : wj;
            break;
          }
          if (jtid > skipTid) break;
        }
      }

      if (sc >= minShared && plain >= minPlainShared) {
        const union = totI + totalWeights[j]! - minS;
        const score = union === 0 ? 0 : inter / union;
        if (score >= linkThreshold) edges.push({ a: i, b: j, score });
      }
    }
  }

  edges.sort((x, y) => y.score - x.score || ids[x.a]!.localeCompare(ids[y.a]!) || ids[x.b]!.localeCompare(ids[y.b]!));

  const parent = new Int32Array(n);
  const minTime = new Float64Array(times);
  const maxTime = new Float64Array(times);
  const leadIdx = new Int32Array(n);
  const members: number[][] = new Array(n);
  for (let k = 0; k < n; k++) {
    parent[k] = k;
    leadIdx[k] = k;
    members[k] = [k];
  }

  const find = (k: number): number => {
    while (parent[k] !== k) {
      parent[k] = parent[parent[k]!]!;
      k = parent[k]!;
    }
    return k;
  };

  const simCache = new Map<number, number>();
  const sim = (x: number, y: number): number => {
    const lo = x < y ? x : y;
    const hi = x < y ? y : x;
    const key = lo * n + hi;
    let val = simCache.get(key);
    if (val === undefined) {
      val = pairWeightedJaccard(tokIds[lo]!, tokWts[lo]!, totalWeights[lo]!, tokIds[hi]!, tokWts[hi]!, totalWeights[hi]!);
      simCache.set(key, val);
    }
    return val;
  };

  for (let e = 0; e < edges.length; e++) {
    const edge = edges[e]!;
    const ra = find(edge.a);
    const rb = find(edge.b);
    if (ra === rb) continue;
    const ma = members[ra]!;
    const mb = members[rb]!;
    if (ma.length + mb.length > maxClusterSize) continue;
    const nextMin = minTime[ra]! < minTime[rb]! ? minTime[ra]! : minTime[rb]!;
    const nextMax = maxTime[ra]! > maxTime[rb]! ? maxTime[ra]! : maxTime[rb]!;
    if (nextMax - nextMin > windowMs) continue;

    let total = 0;
    for (let xi = 0; xi < ma.length; xi++) {
      const x = ma[xi]!;
      for (let yi = 0; yi < mb.length; yi++) {
        total += sim(x, mb[yi]!);
      }
    }
    if (total / (ma.length * mb.length) < mergeThreshold) continue;

    const root = ra < rb ? ra : rb;
    const child = ra < rb ? rb : ra;
    parent[child] = root;
    minTime[root] = nextMin;
    maxTime[root] = nextMax;
    const la = leadIdx[ra]!;
    const lb = leadIdx[rb]!;
    leadIdx[root] = times[la]! < times[lb]! || (times[la]! === times[lb]! && ids[la]! < ids[lb]!) ? la : lb;
    const rootMembers = members[root]!;
    const childMembers = members[child]!;
    for (let m = 0; m < childMembers.length; m++) rootMembers.push(childMembers[m]!);
    members[child] = [];
  }

  const result = new Map<string, string>();
  for (let k = 0; k < n; k++) {
    result.set(ids[k]!, ids[leadIdx[find(k)]!]!);
  }
  return result;
}

export interface Cluster {
  id: string;
  /** Newest first (ties by id, descending). */
  articles: Article[];
  /** The earliest article: usually the original report. */
  lead: Article;
  /** Distinct outlets, in order of first coverage. */
  outlets: string[];
  topics: TopicId[];
  entities: string[];
  newestAt: number;
}

export function outletKey(source: string): string {
  return source.trim().toLowerCase();
}

/** Newest first; reversed, it is earliest first with ties by id, matching assignClusters. */
function newestFirst(a: Article, b: Article): number {
  return b.publishedAt.localeCompare(a.publishedAt) || b.id.localeCompare(a.id);
}

/** Groups articles by clusterId (computing it when missing). Every article is in exactly one cluster. */
export function buildClusters(articles: Article[]): Cluster[] {
  let missing = false;
  for (let i = 0; i < articles.length; i++) {
    if (!articles[i]!.clusterId) {
      missing = true;
      break;
    }
  }
  const ids = missing ? assignClusters(articles) : undefined;
  const groups = new Map<string, Article[]>();
  for (let i = 0; i < articles.length; i++) {
    const article = articles[i]!;
    const id = ids?.get(article.id) ?? article.clusterId ?? article.id;
    let group = groups.get(id);
    if (!group) {
      group = [article];
      groups.set(id, group);
    } else {
      group.push(article);
    }
  }

  const clusters: Cluster[] = new Array(groups.size);
  let outIdx = 0;
  for (const [id, group] of groups) {
    if (group.length === 1) {
      const a = group[0]!;
      const topics = a.topics.length <= 1 ? [...a.topics] : [...new Set(a.topics)];
      const ents = a.entities;
      const entities = !ents || ents.length === 0 ? [] : ents.length === 1 ? [ents[0]!] : [...new Set(ents)].sort((x, y) => x.localeCompare(y));
      clusters[outIdx++] = {
        id,
        articles: group,
        lead: a,
        outlets: [a.source],
        topics,
        entities,
        newestAt: Date.parse(a.publishedAt),
      };
      continue;
    }

    const sorted = group.sort(newestFirst);
    const outlets: string[] = [];
    const seenOutlets = new Set<string>();
    for (let i = sorted.length - 1; i >= 0; i--) {
      const a = sorted[i]!;
      const key = outletKey(a.source);
      if (!seenOutlets.has(key)) {
        seenOutlets.add(key);
        outlets.push(a.source);
      }
    }
    const topicSet = new Set<TopicId>();
    const entitySet = new Set<string>();
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i]!;
      for (let t = 0; t < a.topics.length; t++) topicSet.add(a.topics[t]!);
      if (a.entities) {
        for (let e = 0; e < a.entities.length; e++) entitySet.add(a.entities[e]!);
      }
    }
    const entities = entitySet.size === 0 ? [] : [...entitySet].sort((x, y) => x.localeCompare(y));
    clusters[outIdx++] = {
      id,
      articles: sorted,
      lead: sorted[sorted.length - 1]!,
      outlets,
      topics: [...topicSet],
      entities,
      newestAt: Date.parse(sorted[0]!.publishedAt),
    };
  }

  return clusters.sort((a, b) => b.newestAt - a.newestAt || a.id.localeCompare(b.id));
}

const HOUR_MS = 60 * 60 * 1000;

export const TRENDING_CONFIG = {
  halfLifeHours: 12,
  /** Added per distinct entity, up to maxEntities, before decay. */
  entityBoost: 0.25,
  maxEntities: 4,
  /** A story needs this many outlets to trend. */
  minOutlets: 2,
};

/** distinct outlets × recency decay (12 h half-life) + a small, also decayed, boost per entity. */
export function trendingScore(cluster: Cluster, now: Date): number {
  const ageHours = Math.max(0, now.getTime() - cluster.newestAt) / HOUR_MS;
  const decay = 0.5 ** (ageHours / TRENDING_CONFIG.halfLifeHours);
  const boost = TRENDING_CONFIG.entityBoost * Math.min(cluster.entities.length, TRENDING_CONFIG.maxEntities);
  return decay * (cluster.outlets.length + boost);
}

/** The headline shown comes from this long before the story's newest article, at most. */
export const LEAD_WINDOW_MS = 12 * HOUR_MS;

/**
 * The article a list shows for a cluster. A story ranks by its newest coverage, so it shows a
 * current headline too: of the articles written in the topic within LEAD_WINDOW_MS of the newest
 * one, the outlet with the highest feed weight, then the earliest. A story with only audio or
 * video picks among those.
 */
export function displayLead(cluster: Cluster, topic?: TopicId, weights: ReadonlyMap<string, number> = FEED_WEIGHTS): Article {
  const inTopic = topic ? cluster.articles.filter((a) => a.topics.includes(topic)) : cluster.articles;
  const written = inTopic.filter((a) => a.kind === "article");
  const pool = written.length > 0 ? written : inTopic;
  let best = pool[0]!;
  const oldest = Date.parse(best.publishedAt) - LEAD_WINDOW_MS;
  // Newest first, so an equal weight further on is the earlier report.
  for (const a of pool) {
    if (Date.parse(a.publishedAt) < oldest) break;
    if ((weights.get(a.feedId) ?? 0) >= (weights.get(best.feedId) ?? 0)) best = a;
  }
  return best;
}

/** One article from each other outlet covering the story, oldest first. */
export function otherOutletArticles(cluster: Cluster, shown: Article): Article[] {
  const articles = cluster.articles;
  if (articles.length <= 1) return [];
  const seen = new Set<string>([outletKey(shown.source)]);
  const also: Article[] = [];
  for (let i = articles.length - 1; i >= 0; i--) {
    const a = articles[i]!;
    const key = outletKey(a.source);
    if (seen.has(key)) continue;
    seen.add(key);
    also.push(a);
  }
  return also;
}

export interface TrendingItem {
  cluster: Cluster;
  score: number;
  /** The headline shown (displayLead). */
  lead: Article;
  /** One article from each other outlet. */
  also: Article[];
}

/** Top `limit` clusters from prebuilt clusters, optionally limited to clusters with an article in `topic`. */
export function topTrendingFromClusters(
  clusters: readonly Cluster[],
  options: { now: Date; limit?: number; topic?: TopicId },
): TrendingItem[] {
  const { now, limit = 5, topic } = options;
  const scored: { cluster: Cluster; score: number }[] = [];
  for (let i = 0; i < clusters.length; i++) {
    const cluster = clusters[i]!;
    if (cluster.articles.length === 0 || cluster.outlets.length < TRENDING_CONFIG.minOutlets) continue;
    if (topic && !cluster.topics.includes(topic)) continue;
    scored.push({ cluster, score: trendingScore(cluster, now) });
  }
  scored.sort((a, b) => b.score - a.score || a.cluster.id.localeCompare(b.cluster.id));
  const count = Math.min(limit, scored.length);
  const result: TrendingItem[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const { cluster, score } = scored[i]!;
    const lead = displayLead(cluster, topic);
    result[i] = { cluster, score, lead, also: otherOutletArticles(cluster, lead) };
  }
  return result;
}

/** Top `limit` clusters by trending score, optionally limited to clusters with an article in `topic`. */
export function topTrending(articles: Article[], options: { now: Date; limit?: number; topic?: TopicId }): TrendingItem[] {
  return topTrendingFromClusters(buildClusters(articles), options);
}
