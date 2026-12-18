import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fetchArticleMeta, HEAD_LIMIT, headEnd, parseArticleMeta } from "./article-meta";
import { PoliteClient, RobotsDisallowedError } from "./polite";

const PAGE_URL = "https://www.example.com/texas-football/longhorns-beat-ohio-state";

describe("headEnd", () => {
  it("returns the offset just past </head>, in any case and with trailing space", () => {
    const head = "<html><head><title>x</title></head>";
    expect(headEnd(`${head}<body>secret`)).toBe(head.length);
    const upper = "<HTML><HEAD><TITLE>x</TITLE></HEAD >";
    expect(headEnd(`${upper}<BODY>`)).toBe(upper.length);
  });

  it("keeps reading while the head is open and under the limit", () => {
    expect(headEnd("<html><head><title>x</title></he")).toBeUndefined();
    expect(headEnd("a".repeat(HEAD_LIMIT - 1))).toBeUndefined();
  });

  it("stops at HEAD_LIMIT when the head never closes", () => {
    expect(HEAD_LIMIT).toBe(160 * 1024);
    expect(headEnd("a".repeat(HEAD_LIMIT))).toBe(HEAD_LIMIT);
    expect(headEnd("a".repeat(HEAD_LIMIT + 5000))).toBe(HEAD_LIMIT);
  });

  it("finds </head> across chunk boundaries when given previousLength", () => {
    const prefix = `<html><head>${"x".repeat(500)}</he`;
    const full = `${prefix}ad><body>secret`;
    expect(headEnd(prefix, 0)).toBeUndefined();
    expect(headEnd(full, prefix.length)).toBe(prefix.length + "ad>".length);
  });
});

describe("parseArticleMeta", () => {
  it("reads og tags, preferring og:image:secure_url and og:description", () => {
    const head = `<head>
      <meta property="og:title" content="Longhorns beat Ohio State &amp; advance | Example">
      <meta property="og:title" content="Second og:title is ignored">
      <meta name="description" content="Plain description loses to og:description.">
      <meta property="og:description" content="Coach&#39;s view on the win.">
      <meta property="og:image" content="http://cdn.example.com/lead.jpg">
      <meta property="og:image:secure_url" content="https://cdn.example.com/lead.jpg?w=1200&amp;h=675">
      <meta property="og:image:width" content="1200">
      <meta property="og:image:height" content="675">
      <meta property="article:published_time" content="2026-12-15T21:45:00-06:00">
    </head>`;
    expect(parseArticleMeta(head, PAGE_URL)).toEqual({
      title: "Longhorns beat Ohio State & advance | Example",
      description: "Coach's view on the win.",
      image: { url: "https://cdn.example.com/lead.jpg?w=1200&h=675", width: 1200, height: 675 },
      publishedAt: new Date("2026-12-16T03:45:00Z"),
    });
  });

  it("falls back to JSON-LD headline, datePublished and image", () => {
    const head = `<head><script type="application/ld+json">{
      "@context": "https://schema.org",
      "@graph": [
        { "@type": "WebPage", "name": "Not the article" },
        { "@type": "NewsArticle", "headline": "Sarkisian: five takeaways", "datePublished": "2026-12-14T10:00:00Z",
          "image": [{ "@type": "ImageObject", "url": "https://cdn.example.com/sark.jpg", "width": "1600", "height": "900" }] }
      ]
    }</script><meta name="description" content="Plain meta description."></head>`;
    expect(parseArticleMeta(head, PAGE_URL)).toEqual({
      title: "Sarkisian: five takeaways",
      description: "Plain meta description.",
      image: { url: "https://cdn.example.com/sark.jpg", width: 1600, height: 900 },
      publishedAt: new Date("2026-12-14T10:00:00Z"),
    });
  });

  it("rejects http images from og:image and JSON-LD", () => {
    expect(parseArticleMeta(`<meta property="og:image" content="http://cdn.example.com/a.jpg">`, PAGE_URL).image).toBeUndefined();
    const ld = `<script type="application/ld+json">{"@type":"NewsArticle","headline":"H","image":"http://cdn.example.com/b.jpg"}</script>`;
    expect(parseArticleMeta(ld, PAGE_URL)).toEqual({ title: "H" });
  });

  it("falls back to an https JSON-LD image when og:image is http", () => {
    const head = `<head><meta property="og:image" content="http://insecure.example.com/a.jpg">
      <script type="application/ld+json">{"@type":"NewsArticle","headline":"H","image":{"@type":"ImageObject","url":"https://cdn.example.com/ld.jpg","width":1200}}</script></head>`;
    expect(parseArticleMeta(head, "https://news.example.com/story").image).toEqual({ url: "https://cdn.example.com/ld.jpg", width: 1200 });
  });

  it("resolves a relative og:image against the page and drops non-positive sizes", () => {
    const head = `<meta property="og:image" content="/img/lead.jpg"><meta property="og:image:width" content="auto"><meta property="og:image:height" content="0">`;
    expect(parseArticleMeta(head, PAGE_URL)).toEqual({ image: { url: "https://www.example.com/img/lead.jpg" } });
  });

  it("uses twitter:description last and returns nothing for an empty head", () => {
    expect(parseArticleMeta(`<meta name="twitter:description" content="From twitter.">`, PAGE_URL)).toEqual({
      description: "From twitter.",
    });
    expect(parseArticleMeta("<head></head>", PAGE_URL)).toEqual({});
  });

  it("does not double-decode HTML entities in meta attributes", () => {
    const head = `<head>
      <meta property="og:title" content="Use &amp;lt;b&amp;gt; tags">
      <meta property="og:description" content="Escaped &amp;lt;script&amp;gt; &amp;amp; quotes.">
    </head>`;
    expect(parseArticleMeta(head, PAGE_URL)).toEqual({
      title: "Use &lt;b&gt; tags",
      description: "Escaped &lt;script&gt; &amp; quotes.",
    });
  });

  it("sees nothing after </head> when given the head that headEnd cuts", () => {
    const page = `<html><head><meta property="og:title" content="Head title"></head><body>
      <meta name="description" content="BODY-SECRET description">
      <script type="application/ld+json">{"@type":"NewsArticle","headline":"BODY-SECRET","image":"https://cdn.example.com/body.jpg","datePublished":"2026-12-01"}</script>
      <p>BODY-SECRET paragraph</p></body></html>`;
    const meta = parseArticleMeta(page.slice(0, headEnd(page)), PAGE_URL);
    expect(meta).toEqual({ title: "Head title" });
  });
});

// ---- fetchArticleMeta through a local server ----

const HEAD = `<!doctype html><html><head>
<meta property="og:title" content="Longhorns beat Ohio State 24-23 | Example">
<meta property="article:published_time" content="2026-12-15T21:45:00-06:00">
</head>`;
/** Would leak a description, an image and a date if anything past </head> were parsed. */
const BODY_CHUNK = `<body><meta name="description" content="BODY-SECRET description">
<script type="application/ld+json">{"@type":"NewsArticle","headline":"BODY-SECRET headline","image":"https://cdn.example.com/body.jpg"}</script>
<p>BODY-SECRET paragraph ${"lorem ipsum ".repeat(100)}</p>`;
const BODY_CHUNKS = 200;
const CHUNK_INTERVAL_MS = 20;

interface Stream {
  written: number;
  closed: Promise<void>;
}

const streams = new Map<string, Stream>();
const requested: string[] = [];
let server: Server;
let base: string;

function streamChunks(path: string, res: import("node:http").ServerResponse, first: string[], filler: string, count: number): void {
  const stream: Stream = { written: 0, closed: Promise.resolve() };
  streams.set(path, stream);
  const chunks = [...first, ...Array.from({ length: count }, () => filler)];
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  const timer = setInterval(() => {
    const chunk = chunks[stream.written];
    if (chunk === undefined) {
      clearInterval(timer);
      res.end();
      return;
    }
    res.write(chunk);
    stream.written++;
  }, CHUNK_INTERVAL_MS);
  stream.closed = new Promise((resolve) =>
    res.on("close", () => {
      clearInterval(timer);
      resolve();
    }),
  );
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? "";
    requested.push(path);
    if (path === "/robots.txt") {
      res.writeHead(200).end("User-agent: *\nDisallow: /private/\n");
    } else if (path === "/article") {
      // </head> is split across two writes.
      streamChunks(path, res, [HEAD.slice(0, -4), HEAD.slice(-4)], BODY_CHUNK, BODY_CHUNKS);
    } else if (path === "/no-head-end") {
      const filler = `<meta name="filler" content="${"y".repeat(8 * 1024)}">`;
      streamChunks(path, res, [`<html><head><meta property="og:title" content="Title before the limit">`], filler, 500);
    } else {
      res.writeHead(200).end(`${HEAD}<body>should never be requested</body>`);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

function politeClient(): PoliteClient {
  return new PoliteClient({ userAgent: "TestBot/1.0", feedGapMs: 0, crawlGapMs: 0 });
}

describe("fetchArticleMeta", () => {
  it("stops reading at </head>: no body text, and it returns long before the body ends", async () => {
    const started = Date.now();
    const meta = await fetchArticleMeta(`${base}/article`, politeClient());
    const elapsed = Date.now() - started;

    expect(meta).toEqual({
      title: "Longhorns beat Ohio State 24-23 | Example",
      publishedAt: new Date("2026-12-16T03:45:00Z"),
    });
    expect(JSON.stringify(meta)).not.toContain("BODY-SECRET");
    // The full body takes about 4 s to stream.
    expect(elapsed).toBeLessThan(2000);
    const stream = streams.get("/article")!;
    await stream.closed;
    expect(stream.written).toBeLessThan(2 + BODY_CHUNKS);
  });

  it("stops at HEAD_LIMIT when the head never closes", async () => {
    const started = Date.now();
    const meta = await fetchArticleMeta(`${base}/no-head-end`, politeClient());
    expect(meta).toEqual({ title: "Title before the limit" });
    expect(Date.now() - started).toBeLessThan(5000);
    const stream = streams.get("/no-head-end")!;
    await stream.closed;
    // About 20 filler chunks reach HEAD_LIMIT; the server had 500 to send.
    expect(stream.written).toBeLessThan(100);
  });

  it("does not fetch a page robots.txt disallows", async () => {
    await expect(fetchArticleMeta(`${base}/private/story`, politeClient())).rejects.toBeInstanceOf(RobotsDisallowedError);
    expect(requested).not.toContain("/private/story");
  });
});
