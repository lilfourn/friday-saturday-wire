import { parseFeedDate } from "../dates";
import { cleanTitle, collapseWhitespace, decodeEntities } from "../text";
import type { ArticleImage } from "../types";
import { httpsUrl } from "../url";
import { attr, hasType, ldImage, ldString, parseHtml, textContent, walk } from "./dom";
import type { PoliteClient } from "./polite";

const ACCEPT = "text/html, application/xhtml+xml;q=0.9";

/** Fox and Yahoo pages put og:title more than 64 KB into the <head>. */
export const HEAD_LIMIT = 160 * 1024;

const ARTICLE_TYPES = ["NewsArticle", "Article", "ReportageNewsArticle", "AnalysisNewsArticle", "BlogPosting", "Report"];
const HEAD_END_RE = /<\/head\s*>/i;
const LD_JSON_RE = /ld\+json/i;

/** Metadata the publisher put in the page <head> for sharing. Never body text. */
export interface ArticleMeta {
  title?: string;
  description?: string;
  image?: ArticleImage;
  publishedAt?: Date;
}

/** Stop reading after </head>, or after HEAD_LIMIT characters. */
export function headEnd(soFar: string, previousLength = 0): number | undefined {
  const start = Math.max(0, previousLength - 16);
  const slice = start === 0 ? soFar : soFar.slice(start);
  const match = HEAD_END_RE.exec(slice);
  if (match) return start + match.index + match[0].length;
  return soFar.length >= HEAD_LIMIT ? HEAD_LIMIT : undefined;
}

function positive(value: string): number | undefined {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function collectJsonLd(value: unknown, out: Record<string, unknown>[]): void {
  if (Array.isArray(value)) {
    for (const item of value) collectJsonLd(item, out);
  } else if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    out.push(record);
    if (record["@graph"]) collectJsonLd(record["@graph"], out);
  }
}

/** Reads og:*, article:published_time and JSON-LD headline, datePublished and image from a page head. */
export function parseArticleMeta(headHtml: string, pageUrl: string): ArticleMeta {
  const document = parseHtml(headHtml);
  const meta = new Map<string, string>();
  const ldRecords: Record<string, unknown>[] = [];
  walk(document, (element) => {
    if (element.tagName === "meta") {
      const key = (attr(element, "property") || attr(element, "name")).toLowerCase();
      const content = attr(element, "content");
      if (key && content && !meta.has(key)) meta.set(key, content);
      return false;
    }
    if (element.tagName === "script" && LD_JSON_RE.test(attr(element, "type"))) {
      try {
        collectJsonLd(JSON.parse(textContent(element)), ldRecords);
      } catch {
        // Publishers ship invalid JSON-LD often enough; the other signals still apply.
      }
      return false;
    }
  });
  const article = ldRecords.find((record) => hasType(record, ARTICLE_TYPES));

  // parse5 already decodes HTML entities in attribute values; only JSON-LD strings need decoding.
  const ogTitle = meta.get("og:title");
  const title = (ogTitle ? collapseWhitespace(ogTitle) : "") || (article ? cleanTitle(ldString(article.headline)) : "");
  const description = meta.get("og:description") ?? meta.get("description") ?? meta.get("twitter:description");
  const imageUrl = meta.get("og:image:secure_url") ?? meta.get("og:image") ?? meta.get("og:image:url");
  let image: ArticleImage | undefined;
  const ogUrl = imageUrl ? httpsUrl(imageUrl, pageUrl) : null;
  if (ogUrl) {
    const width = positive(meta.get("og:image:width") ?? "");
    const height = positive(meta.get("og:image:height") ?? "");
    image = { url: ogUrl, ...(width ? { width } : {}), ...(height ? { height } : {}) };
  } else if (article) {
    const ld = ldImage(article.image);
    const url = ld && httpsUrl(decodeEntities(ld.url), pageUrl);
    if (ld && url) image = { ...ld, url };
  }
  const publishedAt =
    parseFeedDate(meta.get("article:published_time")) ?? (article ? parseFeedDate(ldString(article.datePublished)) : undefined);

  return {
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    ...(image ? { image } : {}),
    ...(publishedAt ? { publishedAt } : {}),
  };
}

/** GETs the page through the polite client, reading only up to the end of <head>. */
export async function fetchArticleMeta(url: string, client: PoliteClient, minGapMs?: number): Promise<ArticleMeta> {
  const response = await client.get(url, ACCEPT, {
    purpose: "crawl",
    stopAt: headEnd,
    timeoutMs: 10_000,
    ...(minGapMs ? { minGapMs } : {}),
  });
  if (response.status !== "ok") return {};
  return parseArticleMeta(response.body, url);
}
