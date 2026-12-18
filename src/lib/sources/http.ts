import { createHash } from "node:crypto";
import type { RawItem } from "../types";

/** Validators and lastmod remembered for a child sitemap inside a sitemap index. */
export interface ChildSitemapState {
  lastmod?: string;
  etag?: string;
  lastModified?: string;
}

/** Validators from the last successful fetch, stored in data/feed-state.json. */
export interface FetchState {
  url: string;
  etag?: string;
  lastModified?: string;
  /** ISO timestamp of the last successful check (200 or 304). */
  checkedAt?: string;
  /** Short hash of the last fetched body, for servers that omit or ignore ETag/Last-Modified. */
  bodyHash?: string;
  /** Short hash of the feed's filter settings so config changes bypass cached 304/poll skips. */
  filterSig?: string;
  /** Per-child lastmod and HTTP validators for sitemap indexes. */
  children?: Record<string, ChildSitemapState>;
}

export interface FetchStats {
  bytes: number;
  status: number;
}

export interface FetchOptions {
  userAgent: string;
  /** Sent as If-None-Match / If-Modified-Since when it belongs to the same URL. */
  previous?: FetchState;
  timeoutMs?: number;
  /** Fails when the body is larger. */
  maxBytes?: number;
  /**
   * Called with the text read so far and the length before the latest chunk. Returning an offset
   * stops reading and keeps the body up to it, e.g. at </head> for article metadata or after the
   * newest N items of a huge feed.
   */
  stopAt?: (textSoFar: string, previousLength: number) => number | undefined;
  /**
   * When true, records a short content hash on FetchState and returns `not-modified` if the
   * fetched body matches `previous.bodyHash` for the same URL (skipping XML/HTML re-parsing).
   */
  trackContentHash?: boolean;
  /** Optional telemetry callback reporting decoded bytes read and HTTP status. */
  onResponse?: (stats: FetchStats) => void;
}

/** What every source adapter returns. */
export type SourceResult = { status: "not-modified" } | { status: "ok"; items: RawItem[]; state: FetchState };

export type TextResult = { status: "not-modified" } | { status: "ok"; body: string; state: FetchState };

/** The User-Agent every request sends; the product token is what robots.txt rules match. */
export function userAgentFor(siteUrl: string): string {
  return `FridaySaturdayWire/1.0 (+${new URL("/about/", siteUrl)})`;
}

/** Stable 16-hex-char SHA-256 prefix for detecting unchanged bodies when servers omit ETag/LM. */
export function hashBody(body: string): string {
  return createHash("sha256").update(body).digest("hex").slice(0, 16);
}

async function readBody(
  response: Response,
  maxBytes: number,
  stopAt?: FetchOptions["stopAt"],
): Promise<{ body: string; bytes: number }> {
  if (!response.body) return { body: "", bytes: 0 };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      const previousLength = text.length;
      text += decoder.decode(value, { stream: true });
      const end = stopAt?.(text, previousLength);
      if (end !== undefined) {
        await reader.cancel();
        return { body: text.slice(0, end), bytes };
      }
      if (text.length > maxBytes) {
        await reader.cancel();
        throw new Error("response too large");
      }
    }
    return { body: text + decoder.decode(), bytes };
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
}

/** GET with a timeout, compression, a size cap and conditional-request headers. Throws on HTTP errors. */
export async function fetchText(url: string, accept: string, options: FetchOptions): Promise<TextResult> {
  const { userAgent, previous, timeoutMs = 10_000, maxBytes = 5_000_000, stopAt, trackContentHash, onResponse } = options;
  const headers: Record<string, string> = {
    "User-Agent": userAgent,
    Accept: accept,
    "Accept-Encoding": "br, gzip, deflate",
  };
  if (previous?.url === url) {
    if (previous.etag) headers["If-None-Match"] = previous.etag;
    if (previous.lastModified) headers["If-Modified-Since"] = previous.lastModified;
  }

  const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (response.status === 304) {
    await response.body?.cancel().catch(() => undefined);
    onResponse?.({ bytes: 0, status: 304 });
    return { status: "not-modified" };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    onResponse?.({ bytes: 0, status: response.status });
    throw new Error(`HTTP ${response.status}`);
  }
  if (!stopAt && Number(response.headers.get("content-length") ?? 0) > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("response too large");
  }
  const { body, bytes } = await readBody(response, maxBytes, stopAt);
  onResponse?.({ bytes, status: response.status });

  const state: FetchState = { url };
  const etag = response.headers.get("etag");
  const lastModified = response.headers.get("last-modified");
  if (etag) state.etag = etag;
  if (lastModified) state.lastModified = lastModified;
  if (trackContentHash) {
    const digest = hashBody(body);
    state.bodyHash = digest;
    if (previous?.url === url && previous.bodyHash && previous.bodyHash === digest) {
      return { status: "not-modified" };
    }
  }
  return { status: "ok", body, state };
}
