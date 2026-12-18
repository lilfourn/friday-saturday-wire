import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Feed, Source } from "../types";
import { PoliteClient } from "./polite";
import { entryToItem, fetchNewsSitemap, fetchSitemap, parseSitemap, slugText } from "./sitemap";

const NEWS_SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
  xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"
  xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
  <url>
    <loc>https://www.example.com/sports/texas-longhorns-beat-ohio-state-24-23?utm=x&amp;page=2</loc>
    <lastmod>2026-12-15T22:10:00Z</lastmod>
    <news:news>
      <news:publication>
        <news:name>Example News</news:name>
        <news:language>en</news:language>
      </news:publication>
      <news:publication_date>2026-12-15T21:45:00-06:00</news:publication_date>
      <news:title>Texas &amp; Ohio State: Longhorns win 24-23</news:title>
    </news:news>
    <image:image>
      <image:loc>https://cdn.example.com/photos/lead.jpg?w=1200&amp;h=675</image:loc>
    </image:image>
    <image:image>
      <image:loc>https://cdn.example.com/photos/second.jpg</image:loc>
    </image:image>
  </url>
  <url>
    <loc>https://www.example.com/sports/sarkisian-press-conference</loc>
    <news:news>
      <news:publication><news:name>Example News</news:name><news:language>en</news:language></news:publication>
      <news:publication_date>2026-12-14</news:publication_date>
      <news:title>Sarkisian&amp;#039;s press conference: &lt;b&gt;five&lt;/b&gt; takeaways</news:title>
    </news:news>
  </url>
  <url>
    <news:news><news:title>No loc, so not an entry</news:title></news:news>
  </url>
</urlset>`;

/** The same document written with other namespace prefixes. */
const NEWS_SITEMAP_OTHER_PREFIXES = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
  xmlns:n="http://www.google.com/schemas/sitemap-news/0.9"
  xmlns:img="http://www.google.com/schemas/sitemap-image/1.1">
  <url>
    <loc>https://www.example.com/sports/texas-longhorns-beat-ohio-state-24-23?utm=x&amp;page=2</loc>
    <lastmod>2026-12-15T22:10:00Z</lastmod>
    <n:news>
      <n:publication><n:name>Example News</n:name><n:language>en</n:language></n:publication>
      <n:publication_date>2026-12-15T21:45:00-06:00</n:publication_date>
      <n:title><![CDATA[Texas & Ohio State: Longhorns win 24-23]]></n:title>
    </n:news>
    <img:image><img:loc>https://cdn.example.com/photos/lead.jpg?w=1200&amp;h=675</img:loc></img:image>
  </url>
</urlset>`;

const SITEMAP_INDEX = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://www.example.com/sitemap-posts-2026-12.xml</loc><lastmod>2026-12-16T08:00:00+00:00</lastmod></sitemap>
  <sitemap><loc>https://www.example.com/sitemap-posts-2026-11.xml</loc></sitemap>
  <sitemap><loc></loc><lastmod>2026-12-16</lastmod></sitemap>
</sitemapindex>`;

const PLAIN_URLSET = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://www.example.com/texas-football/2027-schedule-released/</loc><lastmod>2026-12-16</lastmod></url>
</urlset>`;

describe("parseSitemap", () => {
  it("reads a Google News urlset: loc, lastmod, news title and date, first image", () => {
    const doc = parseSitemap(NEWS_SITEMAP);
    expect(doc).toEqual({
      type: "urlset",
      urls: [
        {
          loc: "https://www.example.com/sports/texas-longhorns-beat-ohio-state-24-23?utm=x&page=2",
          lastmod: new Date("2026-12-15T22:10:00Z"),
          title: "Texas & Ohio State: Longhorns win 24-23",
          publishedAt: new Date("2026-12-16T03:45:00Z"),
          image: "https://cdn.example.com/photos/lead.jpg?w=1200&h=675",
        },
        {
          loc: "https://www.example.com/sports/sarkisian-press-conference",
          title: "Sarkisian's press conference: five takeaways",
          publishedAt: new Date("2026-12-14T00:00:00Z"),
        },
      ],
    });
  });

  it("reads the news and image extensions under any namespace prefix", () => {
    expect(parseSitemap(NEWS_SITEMAP_OTHER_PREFIXES)).toEqual({
      type: "urlset",
      urls: [(parseSitemap(NEWS_SITEMAP) as { urls: unknown[] }).urls[0]],
    });
  });

  it("reads a sitemap index, dropping entries without a loc", () => {
    expect(parseSitemap(SITEMAP_INDEX)).toEqual({
      type: "index",
      sitemaps: [
        { loc: "https://www.example.com/sitemap-posts-2026-12.xml", lastmod: new Date("2026-12-16T08:00:00Z") },
        { loc: "https://www.example.com/sitemap-posts-2026-11.xml", lastmod: undefined },
      ],
    });
  });

  it("reads a one-entry index and a plain urlset with lastmod only", () => {
    const one = parseSitemap(
      `<sitemapindex><sitemap><loc>https://www.example.com/a.xml</loc></sitemap></sitemapindex>`,
    );
    expect(one).toEqual({ type: "index", sitemaps: [{ loc: "https://www.example.com/a.xml", lastmod: undefined }] });
    expect(parseSitemap(PLAIN_URLSET)).toEqual({
      type: "urlset",
      urls: [{ loc: "https://www.example.com/texas-football/2027-schedule-released/", lastmod: new Date("2026-12-16T00:00:00Z") }],
    });
  });

  it("rejects documents that are not sitemaps", () => {
    expect(() => parseSitemap("<html><body><a href='/x'>Not a sitemap</a></body></html>")).toThrow("Not a sitemap");
    expect(() => parseSitemap(`<rss version="2.0"><channel><item><link>https://x.com/</link></item></channel></rss>`)).toThrow(
      "Not a sitemap",
    );
  });
});

describe("slugText", () => {
  it("turns the last path segment into words", () => {
    expect(slugText("https://www.example.com/sports/texas-longhorns-beat-ohio-state-24-23")).toBe(
      "texas longhorns beat ohio state 24 23",
    );
    expect(slugText("https://www.example.com/texas-football/2027-schedule-released/")).toBe("2027 schedule released");
    expect(slugText("https://www.example.com/caf%C3%A9_owner+speaks")).toBe("café owner speaks");
  });

  it("drops file extensions and long numeric ids", () => {
    expect(slugText("https://www.example.com/news/2026/12/15/westlake-wins-state-title-20261215123.html")).toBe(
      "westlake wins state title",
    );
  });

  it("returns an empty string for an invalid URL or a bare host", () => {
    expect(slugText("not a url")).toBe("");
    expect(slugText("https://www.example.com/")).toBe("");
  });

  // A bare "%" in a path is common enough ("100%-effort"); decodeURIComponent throws on it.
  it("does not throw on a path with a bare percent sign", () => {
    expect(slugText("https://www.example.com/sports/texas-gives-100%-effort")).toContain("effort");
  });
});

describe("entryToItem", () => {
  it("maps a news entry to a RawItem with an https image and slug words", () => {
    const [entry] = (parseSitemap(NEWS_SITEMAP) as { urls: Parameters<typeof entryToItem>[0][] }).urls;
    expect(entryToItem(entry!, "Example News")).toEqual({
      title: "Texas & Ohio State: Longhorns win 24-23",
      url: "https://www.example.com/sports/texas-longhorns-beat-ohio-state-24-23?utm=x&page=2",
      sourceName: "Example News",
      publishedAt: new Date("2026-12-16T03:45:00Z"),
      updatedAt: new Date("2026-12-15T22:10:00Z"),
      image: { url: "https://cdn.example.com/photos/lead.jpg?w=1200&h=675" },
      slugText: "texas longhorns beat ohio state 24 23",
    });
  });

  it("leaves the title empty without news:title and drops http images", () => {
    expect(entryToItem({ loc: "https://www.example.com/a/story-slug", image: "http://cdn.example.com/x.jpg" }, "Ex")).toEqual({
      title: "",
      url: "https://www.example.com/a/story-slug",
      sourceName: "Ex",
      slugText: "story slug",
    });
  });
});

// ---- fetchSitemap / fetchNewsSitemap through a local server ----

const NOW = new Date("2026-12-16T12:00:00Z");
const routes = new Map<string, string>();
const requested: string[] = [];
let server: Server;
let base: string;

function urlset(entries: { path: string; lastmod?: string }[]): string {
  const urls = entries
    .map((e) => `<url><loc>${base}${e.path}</loc>${e.lastmod ? `<lastmod>${e.lastmod}</lastmod>` : ""}</url>`)
    .join("");
  return `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`;
}

function testFeed(path: string, source: Source): Feed {
  return {
    id: "test-sitemap",
    name: "Test Outlet",
    url: `${base}${path}`,
    homepage: `${base}/`,
    source,
    kind: "article",
    topics: ["texas-football"],
    needsFilter: true,
    scope: "broad",
    hasImages: false,
    weight: 0.5,
    termsNote: "test fixture",
    termsCheckedAt: "2026-12-16",
  };
}

function politeClient(): PoliteClient {
  return new PoliteClient({ userAgent: "TestBot/1.0", feedGapMs: 0, crawlGapMs: 0 });
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? "";
    requested.push(path);
    if (path === "/etag-sitemap.xml" && req.headers["if-none-match"] === '"s1"') {
      res.writeHead(304).end();
      return;
    }
    const body = routes.get(path);
    if (body === undefined) res.writeHead(404).end();
    else res.writeHead(200, { "Content-Type": "application/xml", ETag: '"s1"' }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  routes.set(
    "/sitemap.xml",
    urlset([
      { path: "/fresh", lastmod: "2026-12-16T10:00:00Z" },
      { path: "/exactly-three-days", lastmod: "2026-12-13T12:00:00Z" },
      { path: "/just-too-old", lastmod: "2026-12-13T11:59:59Z" },
      { path: "/ancient", lastmod: "2026-11-01" },
      { path: "/no-lastmod" },
    ]),
  );
  routes.set("/etag-sitemap.xml", urlset([{ path: "/fresh", lastmod: "2026-12-16T10:00:00Z" }]));
  const children: [string, string | undefined][] = [
    ["a", "2026-12-10T00:00:00Z"],
    ["b", "2026-12-15T08:00:00Z"],
    ["c", "2026-12-16T01:00:00Z"],
    ["d", "2026-12-01T00:00:00Z"],
    ["e", undefined],
  ];
  routes.set(
    "/index.xml",
    `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${children
      .map(([name, lastmod]) => `<sitemap><loc>${base}/child-${name}.xml</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ""}</sitemap>`)
      .join("")}</sitemapindex>`,
  );
  for (const [name] of children) {
    routes.set(`/child-${name}.xml`, urlset([{ path: `/story-from-${name}`, lastmod: "2026-12-15T12:00:00Z" }]));
  }
  routes.set("/news.xml", NEWS_SITEMAP);
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe("fetchSitemap", () => {
  it("keeps only URLs modified within maxAgeDays of now", async () => {
    const result = await fetchSitemap(testFeed("/sitemap.xml", { kind: "sitemap", maxAgeDays: 3 }), { client: politeClient() }, NOW);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.items.map((i) => i.url)).toEqual([`${base}/fresh`, `${base}/exactly-three-days`]);
    expect(result.items[0]).toEqual({
      title: "",
      url: `${base}/fresh`,
      sourceName: "Test Outlet",
      updatedAt: new Date("2026-12-16T10:00:00Z"),
      slugText: "fresh",
    });
    expect(result.state).toEqual({ url: `${base}/sitemap.xml`, etag: '"s1"' });
  });

  it("uses the feed's maxAgeDays, defaulting to 3", async () => {
    const one = await fetchSitemap(testFeed("/sitemap.xml", { kind: "sitemap", maxAgeDays: 1 }), { client: politeClient() }, NOW);
    expect(one.status === "ok" && one.items.map((i) => i.url)).toEqual([`${base}/fresh`]);
    const all = await fetchSitemap(testFeed("/sitemap.xml", { kind: "sitemap", maxAgeDays: 60 }), { client: politeClient() }, NOW);
    expect(all.status === "ok" && all.items.map((i) => i.url)).toEqual([
      `${base}/fresh`,
      `${base}/exactly-three-days`,
      `${base}/just-too-old`,
      `${base}/ancient`,
    ]);
    const fallback = await fetchSitemap(testFeed("/sitemap.xml", { kind: "sitemap" }), { client: politeClient() }, NOW);
    expect(fallback.status === "ok" && fallback.items.map((i) => i.url)).toEqual([`${base}/fresh`, `${base}/exactly-three-days`]);
  });

  it("reads only the three newest child sitemaps of an index, newest first", async () => {
    requested.length = 0;
    const result = await fetchSitemap(testFeed("/index.xml", { kind: "sitemap", maxAgeDays: 3 }), { client: politeClient() }, NOW);
    expect(requested).toEqual(["/robots.txt", "/index.xml", "/child-c.xml", "/child-b.xml", "/child-a.xml"]);
    expect(result.status === "ok" && result.items.map((i) => i.url)).toEqual([
      `${base}/story-from-c`,
      `${base}/story-from-b`,
      `${base}/story-from-a`,
    ]);
    expect(result.status === "ok" && result.state.url).toBe(`${base}/index.xml`);
  });

  it("passes the previous validators and reports not-modified", async () => {
    const feed = testFeed("/etag-sitemap.xml", { kind: "sitemap" });
    const result = await fetchSitemap(feed, { client: politeClient(), previous: { url: feed.url, etag: '"s1"' } }, NOW);
    expect(result).toEqual({ status: "not-modified" });
  });

  it("skips child sitemaps whose index <lastmod> is unchanged since the previous run", async () => {
    // First run populates state.children with each child's lastmod and ETag.
    requested.length = 0;
    const feed = testFeed("/index.xml", { kind: "sitemap", maxAgeDays: 3 });
    const first = await fetchSitemap(feed, { client: politeClient() }, NOW);
    expect(first.status).toBe("ok");
    if (first.status !== "ok") return;
    expect(requested).toEqual(["/robots.txt", "/index.xml", "/child-c.xml", "/child-b.xml", "/child-a.xml"]);
    expect(Object.keys(first.state.children ?? {}).sort()).toEqual([
      `${base}/child-a.xml`,
      `${base}/child-b.xml`,
      `${base}/child-c.xml`,
    ]);

    // Simulate index changing ONLY child-c's lastmod (with a different index ETag so parent returns 200).
    requested.length = 0;
    const prevWithUpdatedC = {
      ...first.state,
      etag: '"old-index"',
      children: {
        ...first.state.children,
        [`${base}/child-c.xml`]: { lastmod: "2026-12-15T00:00:00Z", etag: '"old-c"' },
      },
    };
    const second = await fetchSitemap(feed, { client: politeClient(), previous: prevWithUpdatedC }, NOW);
    expect(second.status).toBe("ok");
    if (second.status !== "ok") return;
    // child-b and child-a were SKIPPED completely; only child-c was fetched!
    expect(requested).toEqual(["/robots.txt", "/index.xml", "/child-c.xml"]);
    expect(second.items.map((i) => i.url)).toEqual([`${base}/story-from-c`]);
    expect(second.state.children?.[`${base}/child-b.xml`]?.lastmod).toBe("2026-12-15T08:00:00.000Z");
  });

  it("uses conditional GET on child sitemaps when lastmod is absent or changed", async () => {
    const childReqHeaders: Record<string, string | undefined> = {};
    const localServer = createServer((req, res) => {
      if (req.url === "/robots.txt") {
        res.writeHead(404).end();
        return;
      }
      if (req.url === "/idx.xml") {
        res
          .writeHead(200, { "Content-Type": "application/xml" })
          .end(`<sitemapindex><sitemap><loc>${localBase}/child.xml</loc></sitemap></sitemapindex>`);
        return;
      }
      if (req.url === "/child.xml") {
        childReqHeaders.ifNoneMatch = req.headers["if-none-match"];
        if (req.headers["if-none-match"] === '"c1"') {
          res.writeHead(304).end();
          return;
        }
        res
          .writeHead(200, { "Content-Type": "application/xml", ETag: '"c1"' })
          .end(`<urlset><url><loc>${localBase}/story</loc><lastmod>2026-12-16T10:00:00Z</lastmod></url></urlset>`);
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => localServer.listen(0, "127.0.0.1", resolve));
    const localBase = `http://127.0.0.1:${(localServer.address() as AddressInfo).port}`;
    try {
      const feed = { ...testFeed("/idx.xml", { kind: "sitemap", maxAgeDays: 3 }), url: `${localBase}/idx.xml`, homepage: `${localBase}/` };
      const first = await fetchSitemap(feed, { client: politeClient() }, NOW);
      expect(first.status).toBe("ok");
      if (first.status !== "ok") return;
      expect(first.items).toHaveLength(1);

      const second = await fetchSitemap(feed, { client: politeClient(), previous: first.state }, NOW);
      expect(second.status).toBe("ok");
      if (second.status !== "ok") return;
      expect(childReqHeaders.ifNoneMatch).toBe('"c1"');
      expect(second.items).toEqual([]);
    } finally {
      localServer.closeAllConnections();
      await new Promise<void>((resolve) => localServer.close(() => resolve()));
    }
  });
});

describe("fetchNewsSitemap", () => {
  it("returns headline, date and image for each URL without an age filter", async () => {
    const result = await fetchNewsSitemap(testFeed("/news.xml", { kind: "news-sitemap" }), { client: politeClient() });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.items.map((i) => [i.title, i.sourceName, i.image?.url])).toEqual([
      ["Texas & Ohio State: Longhorns win 24-23", "Test Outlet", "https://cdn.example.com/photos/lead.jpg?w=1200&h=675"],
      ["Sarkisian's press conference: five takeaways", "Test Outlet", undefined],
    ]);
  });
});
