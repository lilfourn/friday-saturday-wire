/** Akamai Image Manager AVIF breakpoints live-verified on gsp-image-cdn.wmsports.io (2026-12-18). */
const WMSPORTS_WIDTHS = [64, 128, 200, 256, 384, 640, 960, 1080, 1200, 1600] as const;

function wmSportsWidth(width: number): number {
  if (width <= 400 && width > 256) return 384;
  return WMSPORTS_WIDTHS.find((w) => w >= width) ?? 1600;
}

/** WordPress hosts confirmed to run Photon/VIP query resizing (`?w=`). */
const PHOTON_HOSTS = new Set(["www.kxan.com", "platform.burntorangenation.com"]);

/** Direct SIDEARM NextGen origin for TexasLonghorns.com (avoids HTTP 302 redirect RTT). */
const SIDEARM_TX_ORIGIN = "https://dxbhsrqyrr690.cloudfront.net/sidearm.nextgen.sites/texassports_com";

function sidearmDirectUrl(imagePath: string, width: number): string {
  const source = encodeURIComponent(`${SIDEARM_TX_ORIGIN}${imagePath}`);
  return `https://images.sidearmdev.com/resize?url=${source}&width=${width}&type=webp`;
}

function stripHash(url: string): string {
  const hash = url.indexOf("#");
  return hash === -1 ? url : url.slice(0, hash);
}

/**
 * Sets or replaces a query parameter directly on the URL text (without a fragment)
 * so untouched publisher parameters keep their exact original encoding.
 */
function setRawParam(url: string, key: string, value: string): string {
  const clean = stripHash(url);
  const re = new RegExp(`([?&])${key}=[^&]*`, "i");
  if (re.test(clean)) return clean.replace(re, `$1${key}=${value}`);
  return `${clean}${clean.includes("?") ? "&" : "?"}${key}=${value}`;
}

function deleteRawParam(url: string, key: string): string {
  const clean = stripHash(url);
  const qIdx = clean.indexOf("?");
  if (qIdx === -1) return clean;
  const base = clean.slice(0, qIdx);
  const keyRe = new RegExp(`^${key}(?:=|$)`, "i");
  const kept = clean
    .slice(qIdx + 1)
    .split("&")
    .filter((part) => part.length > 0 && !keyRe.test(part));
  return kept.length ? `${base}?${kept.join("&")}` : base;
}

/**
 * The same publisher image at `width` pixels, when the publisher's CDN is live-verified
 * to resize it safely; otherwise null.
 */
export function resizedImageUrl(url: string, width: number): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;

  const host = parsed.host.toLowerCase();
  const path = parsed.pathname;

  // Minute Media / Cloudinary: /c_fill,w_2880,... -> /c_fill,w_${width},...
  if (host === "images2.minutemediacdn.com") {
    if (!/\/c_fill,w_\d+/.test(path)) return null;
    return `${parsed.origin}${path.replace(/\/c_fill,w_\d+/, `/c_fill,w_${width}`)}${parsed.search}`;
  }

  // SIDEARM (TexasLonghorns.com): direct images.sidearmdev.com WebP resizer (skips 302 redirect RTT;
  // 45/45 live URLs verified against texaslonghorns.com redirect targets).
  if (host === "texaslonghorns.com") {
    if (path.toLowerCase().endsWith("/image_handler.aspx")) {
      const imagePath = parsed.searchParams.get("image_path");
      if (!imagePath || !imagePath.startsWith("/images/") || imagePath.includes("..") || /[?#]/.test(imagePath)) {
        return null;
      }
      return sidearmDirectUrl(imagePath, width);
    }
    if (path.startsWith("/images/")) {
      return sidearmDirectUrl(path, width);
    }
    return null;
  }

  // Simplecast podcast artwork: only 200x200 and 300x300 presets exist (400/600 return 403).
  if (host === "image.simplecastcdn.com") {
    if (!/\/(?:3000x3000|300x300|200x200)\//.test(path)) return null;
    const preset = width <= 240 ? "200x200" : "300x300";
    return `${parsed.origin}${path.replace(/\/(?:3000x3000|300x300|200x200)\//, `/${preset}/`)}${parsed.search}`;
  }

  // Spreaker podcast artwork on CloudFront: live-verified limited square presets (160/320/480).
  if (host === "d3wo5wojvuv7l.cloudfront.net" && /\/t_rss_itunes_square_1400\//.test(path)) {
    const preset = width <= 200 ? "t_square_limited_160" : width <= 400 ? "t_square_limited_320" : "t_square_limited_480";
    return `${parsed.origin}${path.replace("/t_rss_itunes_square_1400/", `/${preset}/`)}${parsed.search}`;
  }

  // The Athletic on NYT Fastly IO: /athletic/uploads/...
  if (host === "static01.nyt.com" && path.startsWith("/athletic/uploads/")) {
    let out = setRawParam(url, "width", String(width));
    out = setRawParam(out, "quality", "75");
    return setRawParam(out, "auto", "webp");
  }

  // Confirmed WordPress Photon / VIP hosts only (raw S3 and self-hosted WP ignore ?w=).
  if (PHOTON_HOSTS.has(host) && path.includes("/wp-content/uploads/")) {
    if (parsed.searchParams.has("resize")) return null;
    if (parsed.searchParams.has("h") && parsed.searchParams.get("crop") === "1") return null;
    let out = setRawParam(url, "w", String(width));
    out = setRawParam(out, "quality", "75");
    return setRawParam(out, "strip", "all");
  }

  // On3 Cloudflare Image Resizing: /cdn-cgi/image/<params>/...
  if (host === "on3static.com" && /^\/cdn-cgi\/image\/[^/]+\//.test(path)) {
    const nextPath = path.replace(
      /^\/cdn-cgi\/image\/[^/]+\//,
      `/cdn-cgi/image/width=${width},quality=75,fit=cover,format=auto/`,
    );
    return `${parsed.origin}${nextPath}${parsed.search}`;
  }

  // TEGNA (KVUE / KCEN / KHOU): fixed 16:9 presets only (360x203, 750x422, 1140x641, 1920x1080,
  // live-checked 2026-12-17); the smallest that covers the width, 360 up to 400.
  if (host === "media.tegna-media.com") {
    if (!/_750x422\.jpg$/i.test(path)) return null;
    const preset = width <= 400 ? "360x203" : width <= 750 ? "750x422" : width <= 1140 ? "1140x641" : "1920x1080";
    return `${parsed.origin}${path.replace(/_750x422\.jpg$/i, `_${preset}.jpg`)}${parsed.search}`;
  }

  // Audacy / RebelMouse: set width & quality and drop fixed height to preserve aspect ratio.
  if (host === "assets.rebelmouse.io" || (host === "www.audacy.com" && path.startsWith("/media-library/"))) {
    return setRawParam(deleteRawParam(setRawParam(url, "width", String(width)), "height"), "quality", "75");
  }

  // Sinclair / CBS Austin: /resources/media2/16x9/<origW>/<targetW>/<crop>/<quality>/...
  // Clamp to origW so Quick cards never upscale past source width, and tune quality to 75.
  if (host === "cbsaustin.com") {
    const withQ = path.match(/^(\/resources\/media2\/16x9\/(\d+)\/)\d+(\/[^/]+\/)\d+(\/.*)$/);
    if (withQ) {
      const origW = Number(withQ[2]);
      const clamped = origW > 0 ? Math.min(width, origW) : width;
      return `${parsed.origin}${withQ[1]}${clamped}${withQ[3]}75${withQ[4]}${parsed.search}`;
    }
    const basic = path.match(/^(\/resources\/media2\/16x9\/(\d+)\/)\d+(\/.*)$/);
    if (basic) {
      const origW = Number(basic[2]);
      const clamped = origW > 0 ? Math.min(width, origW) : width;
      return `${parsed.origin}${basic[1]}${clamped}${basic[3]}${parsed.search}`;
    }
  }

  // CBS Sports / 247Sports: ?width=&quality=75 serves resized WebP (5/5 live URLs verified, -31-38% bytes).
  if (host === "sportshub.cbsistatic.com" && path.startsWith("/i/")) {
    return setRawParam(setRawParam(url, "width", String(width)), "quality", "75");
  }

  // Arena / Tempest (CollegeFootballNews): /.image/<id>/<file> -> /.image/c_limit,w_<w>/<id>/<file>
  if (host === "collegefootballnews.com") {
    const cfn = path.match(/^\/\.image\/([A-Za-z0-9_-]+\/[^/]+)$/);
    if (cfn) return `${parsed.origin}/.image/c_limit,w_${width}/${cfn[1]}`;
  }

  // Bleacher Report / Warner Media Sports CDN: snap to Akamai Image Manager AVIF breakpoints
  // (non-breakpoint widths fall back to legacy Image Server JPEG at 1-4s TTFB).
  if (host === "gsp-image-cdn.wmsports.io") {
    return setRawParam(url, "w", String(wmSportsWidth(width)));
  }

  // ESPN Combiner: /combiner/i?img=...&w=&cquality=75 (400 Bad Request above w=2000, live-checked 2026-12-17)
  if (host === "a2.espncdn.com" && path === "/combiner/i" && parsed.searchParams.has("img")) {
    return setRawParam(setRawParam(url, "w", String(Math.min(width, 2000))), "cquality", "75");
  }

  return null;
}

/** Shared `sizes` for Quick full-screen cards (matches --col: 480px in quick.css, QuickLayout preload, and QuickCard img). */
export const QUICK_IMAGE_SIZES = "(min-width: 1024px) 480px, 100vw";

/** HTTP(S) origin of an image URL, for non-CORS `<link rel="preconnect">`. */
export function imageOrigin(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

/** Up to `limit` unique HTTP(S) origins from the given image URLs, preserving order. */
export function preconnectOrigins(urls: readonly (string | undefined)[], limit = 2): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const u of urls) {
    if (!u) continue;
    const origin = imageOrigin(u);
    if (!origin || seen.has(origin)) continue;
    seen.add(origin);
    out.push(origin);
    if (out.length >= limit) break;
  }
  return out;
}

export interface ImageSources {
  src: string;
  srcset?: string;
}

/** `src` (and deduplicated `srcset` when resizable) for an image shown at up to `cssWidth` CSS pixels. */
export function imageSources(url: string, cssWidth: number, customWidths?: readonly number[]): ImageSources {
  const widths =
    customWidths ??
    (cssWidth <= 160
      ? [cssWidth * 2]
      : cssWidth >= 600
        ? [
            Math.round((cssWidth * 2) / 3),
            cssWidth,
            Math.round((cssWidth * 4) / 3),
            Math.round((cssWidth * 5) / 3),
            cssWidth * 2,
          ]
        : [cssWidth, cssWidth * 2]);
  const single = resizedImageUrl(url, widths[widths.length - 1] ?? cssWidth * 2);
  if (!single) return { src: url };
  if (widths.length <= 1) return { src: single };
  const byUrl = new Map<string, number>();
  for (const w of widths) {
    const candidate = resizedImageUrl(url, w);
    if (candidate) byUrl.set(candidate, w);
  }
  if (byUrl.size <= 1) return { src: single };
  const srcset = [...byUrl].map(([candidate, w]) => `${candidate} ${w}w`).join(", ");
  return { src: single, srcset };
}

/** Query parameters that only resize, crop or re-encode an image. */
const SIZE_PARAMS = new Set([
  "w", "h", "width", "height", "resize", "fit", "crop", "quality", "q", "strip", "dpr", "format", "fm", "auto", "size",
  "ve", "tl", "im", "ssl", "x", "y", "zoom", "scale", "mode", "rect",
]);

/**
 * The same picture at any size maps to one key: lowercase host, no size parameters, no
 * WordPress "-1024x576" or Brightspot "_1140x641" dimension suffix, and for Simplecast
 * podcast feeds, no per-episode UUID segment so repeated show logos collapse to one key.
 */
export function imageKey(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const host = parsed.host.toLowerCase();
  const kept = [...parsed.searchParams.entries()]
    .filter(([key]) => !SIZE_PARAMS.has(key.toLowerCase()))
    .sort(([a], [b]) => a.localeCompare(b));
  let path = parsed.pathname.replace(/[-_]\d{2,5}x\d{2,5}(?=\.[a-z]{3,4}$)/i, "");
  if (host === "image.simplecastcdn.com") {
    path = path.replace(/^(\/images\/[0-9a-f-]{36})\/[0-9a-f-]{36}\/\d+x\d+\/(.+)$/i, "$1/$2");
  } else if (host === "cdnrf.securenetsystems.net") {
    path = path.replace(/^(\/file_radio\/[^/]+\/[^/]+\/podcasts)\/\d+\/(.+)$/i, "$1/$2");
  }
  const query = kept.length ? `?${new URLSearchParams(kept).toString()}` : "";
  return `${host}${path}${query}`;
}

/** Images shown on 3 or more distinct articles are stock photos or logos. */
export const GENERIC_IMAGE_MIN_ARTICLES = 3;

export function genericImageKeys(articles: { id: string; image?: { url: string } }[], min = GENERIC_IMAGE_MIN_ARTICLES): Set<string> {
  const users = new Map<string, Set<string>>();
  for (const article of articles) {
    if (!article.image) continue;
    const key = imageKey(article.image.url);
    const ids = users.get(key) ?? new Set<string>();
    ids.add(article.id);
    users.set(key, ids);
  }
  return new Set([...users].filter(([, ids]) => ids.size >= min).map(([key]) => key));
}

/**
 * Removes stock and logo images. Articles keep the image the publisher supplied in
 * data/articles.json; this runs where pages read them, so the count always covers the whole
 * dataset and a rerun cannot flip an image on or off.
 */
export function withoutGenericImages<T extends { id: string; image?: { url: string } }>(articles: T[]): T[] {
  const generic = genericImageKeys(articles);
  if (generic.size === 0) return articles;
  return articles.map((article) => {
    if (!article.image || !generic.has(imageKey(article.image.url))) return article;
    const { image: _image, ...rest } = article;
    return rest as T;
  });
}

/** Whether a feed's deny patterns reject this image URL. */
export function deniedImage(url: string, patterns: readonly string[] | undefined): boolean {
  return (patterns ?? []).some((pattern) => url.includes(pattern));
}
