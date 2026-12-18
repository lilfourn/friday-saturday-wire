import { createHash } from "node:crypto";

const TRACKING_PARAM = /^(utm_.*|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|mc_cid|mc_eid|igshid|_ga|_gl)$/i;
const MAY_HAVE_TRACKING_PARAM =
  /(?:^|[?&])(?:utm_[^=&]*|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|mc_cid|mc_eid|igshid|_ga|_gl)(?:=|&|$)/i;

const CACHE_LIMIT = 4096;
const idCache = new Map<string, string>();
const canonCache = new Map<string, string | null>();

function parseHttpUrl(raw: string, base?: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw.trim(), base);
  } catch {
    return null;
  }
  return url.protocol === "https:" || url.protocol === "http:" ? url : null;
}

/**
 * Canonical form used for links and dedupe: http(s) only, no fragment, no credentials,
 * no tracking parameters. Other parameters are left exactly as written.
 */
export function canonicalizeUrl(raw: string, base?: string): string | null {
  const cacheKey = base ? `${base}\0${raw}` : raw;
  const cached = canonCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const url = parseHttpUrl(raw, base);
  if (!url) {
    if (canonCache.size >= CACHE_LIMIT) canonCache.clear();
    canonCache.set(cacheKey, null);
    return null;
  }
  // Always: a bare "#" reads as an empty hash but still prints, so `if (url.hash)` would keep it.
  url.hash = "";
  if (url.username) url.username = "";
  if (url.password) url.password = "";

  const search = url.search;
  if (search.length > 1 && (search.includes("%") || MAY_HAVE_TRACKING_PARAM.test(search))) {
    let tracking: string[] | undefined;
    for (const key of url.searchParams.keys()) {
      if (TRACKING_PARAM.test(key)) {
        tracking ??= [];
        tracking.push(key);
      }
    }
    // Rewriting searchParams re-encodes every parameter, so touch it only when there is something to drop.
    if (tracking) {
      for (let i = 0; i < tracking.length; i++) url.searchParams.delete(tracking[i]!);
    }
  }
  const result = url.toString();
  if (canonCache.size >= CACHE_LIMIT) canonCache.clear();
  canonCache.set(cacheKey, result);
  return result;
}

/** Image URLs must be https so pages never load mixed content. */
export function httpsUrl(raw: string, base?: string): string | null {
  const url = parseHttpUrl(raw, base);
  return url?.protocol === "https:" ? url.toString() : null;
}

export function articleId(canonicalUrl: string): string {
  let id = idCache.get(canonicalUrl);
  if (id === undefined) {
    id = createHash("sha256").update(canonicalUrl).digest("hex").slice(0, 16);
    if (idCache.size >= CACHE_LIMIT) idCache.clear();
    idCache.set(canonicalUrl, id);
  }
  return id;
}
