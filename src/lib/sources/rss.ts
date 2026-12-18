import { XMLParser } from "fast-xml-parser";
import { parseFeedDate } from "../dates";
import { cleanTitle, decodeEntities } from "../text";
import type { ArticleImage, Feed, RawItem } from "../types";
import { httpsUrl } from "../url";
import type { SourceResult } from "./http";
import type { SourceContext } from "./context";

const ACCEPT = "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5";

type XmlNode = Record<string, unknown>;

const ALWAYS_ARRAY = new Set(["item", "entry", "link", "enclosure", "media:content", "media:thumbnail", "media:group"]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: false,
  parseAttributeValue: false,
  // Decodes the XML layer (outside CDATA). Text is decoded once more as HTML where it is used.
  htmlEntities: true,
  isArray: (name) => ALWAYS_ARRAY.has(name),
});

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function nodes(value: unknown): XmlNode[] {
  return asArray(value).filter((v): v is XmlNode => typeof v === "object" && v !== null);
}

function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return text(value[0]);
  if (typeof value === "object" && value !== null) return text((value as XmlNode)["#text"]);
  return "";
}

function attr(node: XmlNode, name: string): string {
  const value = node[`@_${name}`];
  return typeof value === "string" ? value : "";
}

function dimension(value: string): number | undefined {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function candidate(rawUrl: string, base: string, width?: number, height?: number): ArticleImage | null {
  const url = rawUrl && httpsUrl(decodeEntities(rawUrl), base);
  if (!url) return null;
  return { url, ...(width ? { width } : {}), ...(height ? { height } : {}) };
}

const IMAGE_EXT = /\.(jpe?g|png|webp|avif|gif)(\?|$)/i;
const TRACKER = /emoji|pixel|spacer|blank\.gif|feedburner|\/stats?\b|gravatar/i;

function mediaCandidates(node: XmlNode, base: string): ArticleImage[] {
  const out: ArticleImage[] = [];
  for (const thumb of nodes(node["media:thumbnail"])) {
    const c = candidate(attr(thumb, "url"), base, dimension(attr(thumb, "width")), dimension(attr(thumb, "height")));
    if (c) out.push(c);
  }
  for (const content of nodes(node["media:content"])) {
    const type = attr(content, "type");
    const isImage =
      attr(content, "medium") === "image" || type.startsWith("image/") || (!type && IMAGE_EXT.test(attr(content, "url")));
    if (isImage) {
      const c = candidate(attr(content, "url"), base, dimension(attr(content, "width")), dimension(attr(content, "height")));
      if (c) out.push(c);
    }
    out.push(...mediaCandidates(content, base));
  }
  for (const group of nodes(node["media:group"])) out.push(...mediaCandidates(group, base));
  return out;
}

const IMG_TAG = /<img\b[^>]*>/gi;

function htmlImage(html: string, base: string): ArticleImage | null {
  for (const [tag] of html.matchAll(IMG_TAG)) {
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? "";
    const width = dimension(/\bwidth\s*=\s*["']?(\d+)/i.exec(tag)?.[1] ?? "");
    const height = dimension(/\bheight\s*=\s*["']?(\d+)/i.exec(tag)?.[1] ?? "");
    if (TRACKER.test(src) || (width !== undefined && width < 32) || (height !== undefined && height < 32)) continue;
    const c = candidate(src, base, width, height);
    if (c) return c;
  }
  return null;
}

/** Smallest image at least 400px wide; otherwise the first unsized one; otherwise the largest. */
export function pickImage(candidates: ArticleImage[]): ArticleImage | undefined {
  const usable = candidates.filter((c) => !TRACKER.test(c.url));
  const wideEnough = usable.filter((c) => (c.width ?? 0) >= 400).sort((a, b) => a.width! - b.width!);
  return (
    wideEnough[0] ??
    usable.find((c) => c.width === undefined) ??
    [...usable].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]
  );
}

interface ItemContext {
  base: string;
  sourceName: string;
  /** The channel's own link; podcast feeds repeat it on every item, so it never identifies one. */
  channelLink?: string;
  /** Item links that several items share (a show page on every episode): used only when nothing else identifies the item. */
  sharedLinks?: Set<string>;
  itemSource?: boolean;
}

function normalizeLinkKey(link: string): string {
  return link.replace(/\/+$/, "");
}

function rssItem(item: XmlNode, context: ItemContext): RawItem | null {
  const { base } = context;
  const title = cleanTitle(text(item.title));
  const guid = item.guid;
  const guidIsLink = typeof guid === "object" && guid !== null ? attr(guid as XmlNode, "isPermaLink") !== "false" : true;
  const ownLink = text(item.link).trim();
  const ownLinkKey = normalizeLinkKey(ownLink);
  const media = nodes(item.enclosure).find((e) => !attr(e, "type").startsWith("image/") && /^https?:/i.test(attr(e, "url")));
  const usableLink = ownLink && ownLinkKey !== context.channelLink ? ownLink : "";
  const link =
    (usableLink && !context.sharedLinks?.has(ownLinkKey) ? usableLink : "") ||
    (guidIsLink && /^https?:/i.test(text(guid)) ? text(guid).trim() : "") ||
    (media ? decodeEntities(attr(media, "url")) : "") ||
    usableLink;
  if (!title || !link) return null;
  const sourceName = (context.itemSource && cleanTitle(text(item.source))) || context.sourceName;

  const snippet =
    text(item.description) ||
    text(nodes(item["media:group"])[0]?.["media:description"]) ||
    text(item["itunes:summary"]) ||
    undefined;
  const enclosures = nodes(item.enclosure)
    .filter((e) => attr(e, "type").startsWith("image/"))
    .map((e) => candidate(attr(e, "url"), base))
    .filter((c): c is ArticleImage => c !== null);
  const itunes = nodes(item["itunes:image"]).map((i) => candidate(attr(i, "href"), base));
  const fromHtml = htmlImage(text(item.description), base) ?? htmlImage(text(item["content:encoded"]), base);

  const feedContent = text(item["content:encoded"]);
  return {
    title,
    url: link,
    sourceName,
    ...(snippet ? { snippet } : {}),
    ...(snippet || feedContent ? { material: { ...(snippet ? { description: snippet } : {}), ...(feedContent ? { feedContent } : {}) } } : {}),
    publishedAt: parseFeedDate(text(item.pubDate)) ?? parseFeedDate(text(item["dc:date"])),
    image: pickImage(
      [...mediaCandidates(item, base), ...enclosures, ...itunes, fromHtml].filter((c): c is ArticleImage => c !== null),
    ),
  };
}

function atomItem(entry: XmlNode, { base, sourceName }: ItemContext): RawItem | null {
  const title = cleanTitle(text(entry.title));
  const links = nodes(entry.link);
  const alternate = links.find((l) => !attr(l, "rel") || attr(l, "rel") === "alternate");
  const link = alternate ? attr(alternate, "href") : "";
  if (!title || !link) return null;

  const group = nodes(entry["media:group"])[0];
  const snippet = text(entry.summary) || text(group?.["media:description"]) || undefined;
  const enclosures = links
    .filter((l) => attr(l, "rel") === "enclosure" && attr(l, "type").startsWith("image/"))
    .map((l) => candidate(attr(l, "href"), base))
    .filter((c): c is ArticleImage => c !== null);
  const fromHtml = htmlImage(text(entry.summary), base) ?? htmlImage(text(entry.content), base);

  const feedContent = text(entry.content);
  return {
    title,
    url: link,
    sourceName,
    ...(snippet ? { snippet } : {}),
    ...(snippet || feedContent ? { material: { ...(snippet ? { description: snippet } : {}), ...(feedContent ? { feedContent } : {}) } } : {}),
    publishedAt:
      parseFeedDate(text(entry.published)) ?? parseFeedDate(text(entry.updated)) ?? parseFeedDate(text(entry["dc:date"])),
    image: pickImage(
      [...mediaCandidates(entry, base), ...enclosures, fromHtml].filter((c): c is ArticleImage => c !== null),
    ),
  };
}

export interface ParseOptions {
  /** Use each item's <source> element as the publisher name. */
  itemSource?: boolean;
  /** Keep only the first N items. */
  maxItems?: number;
}

/** Parses RSS 2.0, RSS 1.0 (RDF) and Atom. `base` resolves relative image URLs. */
export function parseRss(xml: string, base: string, sourceName: string, options: ParseOptions = {}): RawItem[] {
  const doc = parser.parse(xml) as XmlNode;
  const rss = doc.rss as XmlNode | undefined;
  const rdf = doc["rdf:RDF"] as XmlNode | undefined;
  const atom = doc.feed as XmlNode | undefined;
  const context: ItemContext = { base, sourceName, itemSource: options.itemSource };

  let items: (RawItem | null)[];
  if (rss) {
    const channel = nodes(rss.channel)[0] ?? {};
    const channelLink = normalizeLinkKey(text(channel.link).trim());
    const channelItems = nodes(channel.item);
    const linkCounts = new Map<string, number>();
    for (const item of channelItems) {
      const link = normalizeLinkKey(text(item.link).trim());
      if (link) linkCounts.set(link, (linkCounts.get(link) ?? 0) + 1);
    }
    const sharedLinks = new Set([...linkCounts].filter(([, n]) => n > 1).map(([link]) => link));
    items = channelItems.map((item) => rssItem(item, { ...context, sharedLinks, ...(channelLink ? { channelLink } : {}) }));
  } else if (rdf) items = nodes(rdf.item).map((item) => rssItem(item, context));
  else if (atom) items = nodes(atom.entry).map((entry) => atomItem(entry, context));
  else throw new Error("Not an RSS or Atom feed");

  return items.filter((item) => item !== null).slice(0, options.maxItems ?? Infinity);
}

/**
 * Where to stop reading a feed once it holds `maxItems` complete items, and the closing tags
 * that keep the cut document parseable. Feeds list newest first.
 */
function closeDocument(head: string): string {
  if (/<rss[\s>]/.test(head)) return `${head}</channel></rss>`;
  if (/<rdf:RDF[\s>]/.test(head)) return `${head}</rdf:RDF>`;
  return `${head}</feed>`;
}

export function cutAfterItems(text: string, maxItems: number): string | undefined {
  let count = 0;
  for (const match of text.matchAll(/<\/(item|entry)\s*>/g)) {
    if (++count < maxItems) continue;
    return closeDocument(text.slice(0, match.index + match[0].length));
  }
  return undefined;
}

/**
 * O(N) incremental item-boundary finder for streaming reads. Returns the exact end offset of the
 * `maxItems`-th closing item/entry tag so the truncated prefix is invariant to TCP chunk boundaries.
 */
function createItemStopper(maxItems: number): {
  stopAt: (soFar: string, previousLength: number) => number | undefined;
  wasCut: () => boolean;
} {
  let count = 0;
  let nextScanFrom = 0;
  let cut = false;
  const re = /<\/(?:item|entry)\s*>/g;
  return {
    wasCut: () => cut,
    stopAt: (soFar: string, previousLength: number) => {
      // Back up slightly across chunk boundaries in case `</item>` or `</entry>` was split,
      // while never re-counting a closing tag we already passed.
      re.lastIndex = Math.max(nextScanFrom, previousLength - 16);
      let match: RegExpExecArray | null;
      while ((match = re.exec(soFar)) !== null) {
        const end = match.index + match[0].length;
        nextScanFrom = end;
        if (++count >= maxItems) {
          cut = true;
          return end;
        }
      }
      return undefined;
    },
  };
}

/** Source adapter for RSS and Atom feeds. */
export async function fetchRss(feed: Feed, context: SourceContext): Promise<SourceResult> {
  const maxItems = feed.source.kind === "rss" ? feed.source.maxItems : undefined;
  const itemSource = feed.source.kind === "rss" && feed.source.itemSource === true;
  const stopper = maxItems ? createItemStopper(maxItems) : undefined;
  const response = await context.client.get(feed.url, ACCEPT, {
    purpose: "feed",
    previous: context.previous,
    ...(feed.crawlDelaySec ? { minGapMs: feed.crawlDelaySec * 1000 } : {}),
    ...(context.trackContentHash ? { trackContentHash: true } : {}),
    ...(stopper
      ? {
          maxBytes: 20_000_000,
          stopAt: stopper.stopAt,
        }
      : {}),
  });
  if (response.status === "not-modified") return response;
  const body = stopper?.wasCut() ? closeDocument(response.body) : response.body;
  return {
    status: "ok",
    items: parseRss(body, feed.homepage, feed.name, { itemSource, ...(maxItems ? { maxItems } : {}) }),
    state: response.state,
  };
}
