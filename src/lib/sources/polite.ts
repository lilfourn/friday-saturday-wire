import robotsParser from "robots-parser";
import { type FetchOptions, fetchText, type TextResult } from "./http";

/**
 * - feed: RSS feeds and APIs published for polling.
 * - crawl: sitemaps, section pages and article pages, which get the longer gap.
 */
export type Purpose = "feed" | "crawl";

/** Persisted per-origin robots.txt cache entry (RFC 9309 Section 2.4, max 24h TTL). */
export interface RobotsCacheEntry {
  /** "ok" = compacted 200 rules for our product token; "allow-all" = 4xx per RFC 9309. */
  status: "ok" | "allow-all";
  /** Compacted robots.txt rules matching our agentToken or `*` (omitted when empty or allow-all). */
  rules?: string;
  /** ISO timestamp when fetched or revalidated via 304. */
  fetchedAt: string;
  /** ISO timestamp until which the entry can be reused without re-fetching. */
  expiresAt: string;
  etag?: string;
  lastModified?: string;
}

export interface PoliteOptions {
  userAgent: string;
  /** Minimum gap between the end of one request to a host and the start of the next. */
  feedGapMs?: number;
  crawlGapMs?: number;
  /** Requests in flight across all hosts. */
  concurrency?: number;
  robotsTimeoutMs?: number;
  /** Persisted robots.txt cache from a previous run, keyed by origin. */
  robotsCache?: Record<string, RobotsCacheEntry>;
  /** Clock for cache TTL checks (defaults to Date.now). */
  now?: () => number;
}

export interface GetOptions extends Omit<FetchOptions, "userAgent"> {
  purpose: Purpose;
  /** A host-specific floor, e.g. a publisher's documented crawl delay. */
  minGapMs?: number;
  /** Once aborted, the request is dropped when it reaches the front of the host queue. */
  signal?: AbortSignal;
}

export class RobotsDisallowedError extends Error {
  constructor(url: string) {
    super(`robots.txt disallows ${url}`);
    this.name = "RobotsDisallowedError";
  }
}

interface Robots {
  isAllowed(url: string): boolean;
  crawlDelayMs: number;
}

const ALLOW_ALL: Robots = { isAllowed: () => true, crawlDelayMs: 0 };
const DISALLOW_ALL: Robots = { isAllowed: () => false, crawlDelayMs: 0 };
/** RFC 9309: crawlers may stop reading robots.txt after 500 KiB. */
export const ROBOTS_MAX_BYTES = 500 * 1024;
/** RFC 9309 Section 2.4: crawlers MAY cache robots.txt for up to 24 hours. */
export const DEFAULT_ROBOTS_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_ROBOTS_TTL_MS = 24 * 60 * 60 * 1000;
const ROBOTS_CACHE_PRUNE_MS = 7 * 24 * 60 * 60 * 1000;

function formatRobotsAgent(ua: string): string {
  const lower = ua.toLowerCase();
  const slash = lower.indexOf("/");
  return (slash >= 0 ? lower.slice(0, slash) : lower).trim();
}

/**
 * Compacts a robots.txt body to only the effective rule group for `agentToken` (specific group
 * if present, otherwise `*`), matching `robots-parser` semantics exactly so cached rules stay tiny.
 */
export function compactRobots(body: string, agentToken: string): string {
  const target = formatRobotsAgent(agentToken);
  const targetDirectives: string[] = [];
  const wildcardDirectives: string[] = [];
  let hasTarget = false;
  let hasWildcard = false;

  const currentAgents: string[] = [];
  let isNoneUserAgentState = true;

  for (const rawLine of body.split(/\r\n|\r|\n/)) {
    const hash = rawLine.indexOf("#");
    const noComment = hash >= 0 ? rawLine.slice(0, hash) : rawLine;
    const colon = noComment.indexOf(":");
    if (colon < 0) continue;
    const field = noComment.slice(0, colon).trim().toLowerCase();
    if (!field) continue;
    const value = noComment.slice(colon + 1).trim();

    if (field === "user-agent") {
      if (isNoneUserAgentState) currentAgents.length = 0;
      if (value) currentAgents.push(formatRobotsAgent(value));
      isNoneUserAgentState = false;
      continue;
    }

    if (field === "disallow" || field === "allow" || field === "crawl-delay") {
      const directive =
        field === "disallow"
          ? `Disallow: ${value}`
          : field === "allow"
            ? `Allow: ${value}`
            : `Crawl-delay: ${value}`;
      let seenTarget = false;
      let seenWildcard = false;
      for (const agent of currentAgents) {
        if (agent === target && !seenTarget) {
          seenTarget = true;
          hasTarget = true;
          targetDirectives.push(directive);
        } else if (agent === "*" && !seenWildcard) {
          seenWildcard = true;
          hasWildcard = true;
          wildcardDirectives.push(directive);
        }
      }
    }
    isNoneUserAgentState = true;
  }

  if (hasTarget) return `User-agent: ${target}\n${targetDirectives.join("\n")}`;
  if (hasWildcard) return `User-agent: *\n${wildcardDirectives.join("\n")}`;
  return "";
}

/** Cache lifetime from HTTP headers, clamped to RFC 9309's 24-hour ceiling. */
export function robotsTtlMs(headers: Headers, nowMs: number): number {
  const cc = headers.get("cache-control");
  if (cc) {
    const lower = cc.toLowerCase();
    if (/\b(?:no-store|no-cache)\b/.test(lower)) return 0;
    const maxAge = /\bmax-age\s*=\s*(\d+)/.exec(lower);
    if (maxAge) return Math.min(Number(maxAge[1]) * 1000, MAX_ROBOTS_TTL_MS);
  }
  const expires = headers.get("expires");
  if (expires) {
    const ts = Date.parse(expires);
    if (!Number.isNaN(ts)) return Math.max(0, Math.min(ts - nowMs, MAX_ROBOTS_TTL_MS));
  }
  return DEFAULT_ROBOTS_TTL_MS;
}

function compileRobots(origin: string, body: string, agentToken: string): Robots {
  if (!body) return ALLOW_ALL;
  const parsed = robotsParser(`${origin}/robots.txt`, body);
  const crawlDelay = parsed.getCrawlDelay(agentToken);
  return {
    isAllowed: (target) => parsed.isAllowed(target, agentToken) !== false,
    crawlDelayMs: typeof crawlDelay === "number" && crawlDelay > 0 ? crawlDelay * 1000 : 0,
  };
}

function isValidCacheEntry(entry: unknown): entry is RobotsCacheEntry {
  if (!entry || typeof entry !== "object") return false;
  const e = entry as Record<string, unknown>;
  return (
    (e.status === "ok" || e.status === "allow-all") &&
    typeof e.fetchedAt === "string" &&
    typeof e.expiresAt === "string" &&
    (e.rules === undefined || typeof e.rules === "string")
  );
}

async function readCapped(response: Response, maxBytes: number): Promise<{ body: string; bytes: number }> {
  if (!response.body) return { body: "", bytes: 0 };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const room = maxBytes - bytes;
      if (value.byteLength >= room) {
        bytes += room;
        text += decoder.decode(value.subarray(0, room), { stream: false });
        await reader.cancel();
        return { body: text, bytes };
      }
      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
    return { body: text + decoder.decode(), bytes };
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Every outgoing request goes through here: robots.txt is fetched once per origin (and reused
 * across runs within its RFC 9309 TTL when `robotsCache` is supplied), honored (including
 * Crawl-delay), each host gets one request at a time with a minimum gap, and at most `concurrency`
 * requests are in flight overall.
 */
export class PoliteClient {
  readonly userAgent: string;
  private readonly agentToken: string;
  private readonly feedGapMs: number;
  private readonly crawlGapMs: number;
  private readonly concurrency: number;
  private readonly robotsTimeoutMs: number;
  private readonly now: () => number;
  private readonly robots = new Map<string, Promise<Robots>>();
  private readonly persistedRobots = new Map<string, RobotsCacheEntry>();
  private readonly hostTail = new Map<string, Promise<void>>();
  private readonly hostBusyMs = new Map<string, number>();
  private readonly lastDone = new Map<string, number>();
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  /** Requests sent per host this run, robots.txt included. */
  readonly requests = new Map<string, number>();
  /** Total decoded bytes read across all HTTP responses this run. */
  bytesRead = 0;
  /** Number of 304 Not Modified responses received this run (including robots.txt revalidations). */
  notModified = 0;
  /** Number of origins served directly from the persisted robots.txt cache without an HTTP request. */
  robotsCacheHits = 0;

  constructor(options: PoliteOptions) {
    this.userAgent = options.userAgent;
    this.agentToken = options.userAgent.split("/")[0]!;
    this.feedGapMs = options.feedGapMs ?? 1_000;
    this.crawlGapMs = options.crawlGapMs ?? 10_000;
    this.concurrency = options.concurrency ?? 16;
    this.robotsTimeoutMs = options.robotsTimeoutMs ?? 10_000;
    this.now = options.now ?? Date.now;
    if (options.robotsCache) {
      for (const [origin, entry] of Object.entries(options.robotsCache)) {
        if (isValidCacheEntry(entry)) this.persistedRobots.set(origin, { ...entry });
      }
    }
  }

  /** Whether robots.txt lets this client fetch the URL. */
  async allowed(url: string): Promise<boolean> {
    const parsed = new URL(url);
    return (await this.robotsFor(parsed.origin, parsed.host)).isAllowed(url);
  }

  /** The gap this client keeps between requests to the URL's host for the given purpose. */
  async gapMs(url: string, purpose: Purpose, minGapMs = 0): Promise<number> {
    const parsed = new URL(url);
    const robots = await this.robotsFor(parsed.origin, parsed.host);
    return Math.max(purpose === "crawl" ? this.crawlGapMs : this.feedGapMs, robots.crawlDelayMs, minGapMs);
  }

  /** Pre-loads robots.txt in parallel for all unique origins in `urls`. */
  async preloadRobots(urls: readonly string[]): Promise<void> {
    const seen = new Set<string>();
    const tasks: Promise<Robots>[] = [];
    for (const url of urls) {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        continue;
      }
      if (seen.has(parsed.origin)) continue;
      seen.add(parsed.origin);
      tasks.push(this.robotsFor(parsed.origin, parsed.host));
    }
    await Promise.allSettled(tasks);
  }

  /** GET through robots.txt and the host queue. Throws RobotsDisallowedError without sending a request. */
  async get(url: string, accept: string, options: GetOptions): Promise<TextResult> {
    const { purpose, minGapMs = 0, onResponse, signal, ...fetchOptions } = options;
    signal?.throwIfAborted();
    const parsed = new URL(url);
    const robots = await this.robotsFor(parsed.origin, parsed.host);
    if (!robots.isAllowed(url)) throw new RobotsDisallowedError(url);
    const gap = Math.max(purpose === "crawl" ? this.crawlGapMs : this.feedGapMs, robots.crawlDelayMs, minGapMs);
    return this.schedule(parsed.host, gap, () =>
      fetchText(url, accept, {
        ...fetchOptions,
        userAgent: this.userAgent,
        onResponse: (stats) => {
          this.bytesRead += stats.bytes;
          if (stats.status === 304) this.notModified++;
          onResponse?.(stats);
        },
      }),
      signal,
    );
  }

  /** Total active milliseconds (per-host politeness gaps + request durations, excluding global queue wait). */
  hostActiveMs(host: string): number {
    return this.hostBusyMs.get(host) ?? 0;
  }

  /** Exports valid persisted robots.txt entries in sorted origin order, pruning stale entries >7d old. */
  exportRobotsCache(): Record<string, RobotsCacheEntry> {
    const cutoff = this.now() - ROBOTS_CACHE_PRUNE_MS;
    const out: Record<string, RobotsCacheEntry> = {};
    for (const origin of [...this.persistedRobots.keys()].sort()) {
      const entry = this.persistedRobots.get(origin)!;
      const fetchedMs = Date.parse(entry.fetchedAt);
      if (Number.isNaN(fetchedMs) || fetchedMs < cutoff) continue;
      out[origin] = {
        status: entry.status,
        ...(entry.rules ? { rules: entry.rules } : {}),
        fetchedAt: entry.fetchedAt,
        expiresAt: entry.expiresAt,
        ...(entry.etag ? { etag: entry.etag } : {}),
        ...(entry.lastModified ? { lastModified: entry.lastModified } : {}),
      };
    }
    return out;
  }

  private robotsFor(origin: string, host: string): Promise<Robots> {
    let robots = this.robots.get(origin);
    if (!robots) {
      const cached = this.persistedRobots.get(origin);
      const nowMs = this.now();
      if (cached && Date.parse(cached.expiresAt) > nowMs) {
        this.robotsCacheHits++;
        const compiled =
          cached.status === "allow-all" ? ALLOW_ALL : compileRobots(origin, cached.rules ?? "", this.agentToken);
        robots = Promise.resolve(compiled);
      } else {
        robots = this.schedule(host, 0, () => this.loadRobots(origin, cached));
      }
      this.robots.set(origin, robots);
    }
    return robots;
  }

  /** RFC 9309: 4xx means no rules; 5xx, 429 and network errors mean everything is disallowed. */
  private async loadRobots(origin: string, cached?: RobotsCacheEntry): Promise<Robots> {
    const robotsUrl = `${origin}/robots.txt`;
    const headers: Record<string, string> = {
      "User-Agent": this.userAgent,
      Accept: "text/plain",
      "Accept-Encoding": "br, gzip, deflate",
    };
    if (cached?.etag) headers["If-None-Match"] = cached.etag;
    if (cached?.lastModified) headers["If-Modified-Since"] = cached.lastModified;

    let response: Response;
    try {
      response = await fetch(robotsUrl, {
        headers,
        signal: AbortSignal.timeout(this.robotsTimeoutMs),
      });
    } catch {
      this.persistedRobots.delete(origin);
      return DISALLOW_ALL;
    }

    const nowMs = this.now();
    const fetchedAt = new Date(nowMs).toISOString();
    const ttlMs = robotsTtlMs(response.headers, nowMs);
    const expiresAt = new Date(nowMs + ttlMs).toISOString();

    if (response.status === 304) {
      await response.body?.cancel().catch(() => undefined);
      this.notModified++;
      if (!cached) return DISALLOW_ALL;
      const etag = response.headers.get("etag") ?? cached.etag;
      const lastModified = response.headers.get("last-modified") ?? cached.lastModified;
      this.persistedRobots.set(origin, {
        status: cached.status,
        ...(cached.rules ? { rules: cached.rules } : {}),
        fetchedAt,
        expiresAt,
        ...(etag ? { etag } : {}),
        ...(lastModified ? { lastModified } : {}),
      });
      return cached.status === "allow-all" ? ALLOW_ALL : compileRobots(origin, cached.rules ?? "", this.agentToken);
    }

    if (response.status === 429 || response.status >= 500) {
      await response.body?.cancel().catch(() => undefined);
      this.persistedRobots.delete(origin);
      return DISALLOW_ALL;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      const etag = response.headers.get("etag") ?? undefined;
      const lastModified = response.headers.get("last-modified") ?? undefined;
      this.persistedRobots.set(origin, {
        status: "allow-all",
        fetchedAt,
        expiresAt,
        ...(etag ? { etag } : {}),
        ...(lastModified ? { lastModified } : {}),
      });
      return ALLOW_ALL;
    }

    let body: string;
    try {
      const read = await readCapped(response, ROBOTS_MAX_BYTES);
      body = read.body;
      this.bytesRead += read.bytes;
    } catch {
      this.persistedRobots.delete(origin);
      return DISALLOW_ALL;
    }

    const rules = compactRobots(body, this.agentToken);
    const etag = response.headers.get("etag") ?? undefined;
    const lastModified = response.headers.get("last-modified") ?? undefined;
    this.persistedRobots.set(origin, {
      status: "ok",
      ...(rules ? { rules } : {}),
      fetchedAt,
      expiresAt,
      ...(etag ? { etag } : {}),
      ...(lastModified ? { lastModified } : {}),
    });
    return compileRobots(origin, rules, this.agentToken);
  }

  /** Runs `task` after the host's previous request has finished plus `gapMs`, within the global limit. */
  private schedule<T>(host: string, gapMs: number, task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const previous = this.hostTail.get(host) ?? Promise.resolve();
    const run = previous.then(async () => {
      signal?.throwIfAborted();
      const last = this.lastDone.get(host);
      let waited = 0;
      if (last !== undefined) {
        const wait = last + gapMs - Date.now();
        if (wait > 0) {
          waited = wait;
          await delay(wait);
        }
      }
      await this.acquire();
      const started = Date.now();
      this.requests.set(host, (this.requests.get(host) ?? 0) + 1);
      try {
        return await task();
      } finally {
        const finished = Date.now();
        this.release();
        this.lastDone.set(host, finished);
        this.hostBusyMs.set(host, (this.hostBusyMs.get(host) ?? 0) + waited + Math.max(0, finished - started));
      }
    });
    this.hostTail.set(
      host,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  private async acquire(): Promise<void> {
    if (this.active < this.concurrency) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.active--;
  }
}
