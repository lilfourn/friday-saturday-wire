import { parseFeedDate } from "../dates";
import { collapseWhitespace, decodeEntities } from "../text";
import type { Feed, RawItem } from "../types";
import { httpsUrl } from "../url";
import type { SourceContext } from "./context";
import {
  attr,
  type Element,
  findAll,
  hasDescendant,
  hasType,
  jsonLd,
  ldImage,
  ldString,
  type Node,
  parseHtml,
  textContent,
  walk,
} from "./dom";
import type { SourceResult } from "./http";

const ACCEPT = "text/html, application/xhtml+xml;q=0.9, */*;q=0.5";

const ARTICLE_TYPES = ["NewsArticle", "Article", "ReportageNewsArticle", "AnalysisNewsArticle", "BlogPosting", "Report"];

/** Page chrome whose links are navigation, not headlines. */
const CHROME_TAGS = new Set(["nav", "footer", "aside", "script", "style", "noscript", "template", "form"]);
const CHROME_ROLES = new Set(["navigation", "contentinfo", "banner", "search"]);

/** Shorter link text is a label ("More", "Video"), not a headline. */
const MIN_HEADLINE_CHARS = 20;

interface ParsedBase {
  href: string;
  host: string;
}

function resolveSameHost(href: string, base: ParsedBase): string | null {
  let url: URL;
  try {
    url = new URL(decodeEntities(href.trim()), base.href);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.host !== base.host) return null;
  url.hash = "";
  if (url.href === base.href) return null;
  return url.href;
}

function fromJsonLd(records: Record<string, unknown>[], base: ParsedBase, sourceName: string): RawItem[] {
  const items: RawItem[] = [];
  for (const record of records) {
    if (hasType(record, ARTICLE_TYPES)) {
      const url = resolveSameHost(ldString(record.url ?? record.mainEntityOfPage), base);
      const title = collapseWhitespace(decodeEntities(ldString(record.headline ?? record.name)));
      if (!url || !title) continue;
      const image = ldImage(record.image);
      const safeImage = image && httpsUrl(image.url, base.href);
      const publishedAt = parseFeedDate(ldString(record.datePublished));
      items.push({
        title,
        url,
        sourceName,
        ...(publishedAt ? { publishedAt } : {}),
        ...(typeof record.description === "string" ? { snippet: record.description } : {}),
        ...(safeImage ? { image: { ...image, url: safeImage } } : {}),
      });
    } else if (hasType(record, ["ItemList"])) {
      const elements = Array.isArray(record.itemListElement) ? record.itemListElement : [];
      for (const element of elements as Record<string, unknown>[]) {
        const item = (element.item && typeof element.item === "object" ? element.item : element) as Record<string, unknown>;
        const url = resolveSameHost(ldString(item.url ?? element.url ?? item["@id"]), base);
        const title = collapseWhitespace(decodeEntities(ldString(item.headline ?? item.name ?? element.name)));
        if (url && title) items.push({ title, url, sourceName });
      }
    }
  }
  return items;
}

function isChrome(element: Element): boolean {
  return CHROME_TAGS.has(element.tagName) || CHROME_ROLES.has(attr(element, "role"));
}

function headlineLink(container: Node, base: ParsedBase): { url: string; title: string } | null {
  const links: Element[] = [];
  walk(container, (element) => {
    if (isChrome(element)) return false;
    if (element.tagName === "a" && attr(element, "href")) links.push(element);
  });
  for (const link of links) {
    const url = resolveSameHost(attr(link, "href"), base);
    const title = collapseWhitespace(textContent(link));
    if (url && title.length >= MIN_HEADLINE_CHARS) return { url, title };
  }
  return null;
}

function firstImage(container: Node, pageUrl: string): RawItem["image"] {
  const img = findAll(container, (e) => e.tagName === "img")[0];
  if (!img) return undefined;
  const url = httpsUrl(decodeEntities(attr(img, "src") || attr(img, "data-src")), pageUrl);
  return url ? { url } : undefined;
}

function fromMarkup(document: Node, base: ParsedBase, sourceName: string): RawItem[] {
  const articles: Element[] = [];
  const headings: Element[] = [];
  walk(document, (element) => {
    if (isChrome(element)) return false;
    if (element.tagName === "article") {
      articles.push(element);
      return false;
    }
    if (element.tagName === "h2" || element.tagName === "h3") headings.push(element);
    // A link wrapping a heading: <a href><h3>Title</h3></a>.
    if (element.tagName === "a" && hasDescendant(element, (e) => e.tagName === "h2" || e.tagName === "h3")) {
      headings.push(element);
      return false;
    }
  });

  const items: RawItem[] = [];
  for (const article of articles) {
    const heading = findAll(article, (e) => /^h[1-4]$/.test(e.tagName))[0];
    const link = (heading && headlineLink(heading, base)) ?? headlineLink(article, base);
    if (!link) continue;
    const time = findAll(article, (e) => e.tagName === "time")[0];
    const publishedAt = time ? parseFeedDate(attr(time, "datetime")) : undefined;
    const image = firstImage(article, base.href);
    items.push({ ...link, sourceName, ...(publishedAt ? { publishedAt } : {}), ...(image ? { image } : {}) });
  }
  for (const heading of headings) {
    const link =
      heading.tagName === "a"
        ? (() => {
            const url = resolveSameHost(attr(heading, "href"), base);
            const title = collapseWhitespace(textContent(heading));
            return url && title.length >= MIN_HEADLINE_CHARS ? { url, title } : null;
          })()
        : headlineLink(heading, base);
    if (link) items.push({ ...link, sourceName });
  }
  return items;
}

/**
 * Headline links from a section page: JSON-LD (NewsArticle, ItemList) when the page has it,
 * otherwise <article> blocks and h2/h3 headline links on the same host, ignoring navigation,
 * footers and asides. First occurrence of each URL wins.
 */
export function parseSectionPage(html: string, pageUrl: string, sourceName: string): RawItem[] {
  const parsed = new URL(pageUrl);
  const base: ParsedBase = { href: parsed.href, host: parsed.host };
  const document = parseHtml(html);
  const structured = fromJsonLd(jsonLd(document), base, sourceName);
  const items = structured.length > 0 ? structured : fromMarkup(document, base, sourceName);
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(item.url) && seen.add(item.url));
}

/** Source adapter for a section page that lists headline links. */
export async function fetchHtml(feed: Feed, context: SourceContext): Promise<SourceResult> {
  const response = await context.client.get(feed.url, ACCEPT, {
    purpose: "crawl",
    previous: context.previous,
    ...(feed.crawlDelaySec ? { minGapMs: feed.crawlDelaySec * 1000 } : {}),
    ...(context.trackContentHash ? { trackContentHash: true } : {}),
  });
  if (response.status === "not-modified") return response;
  return { status: "ok", items: parseSectionPage(response.body, feed.url, feed.name), state: response.state };
}
