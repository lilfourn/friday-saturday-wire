import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CalendarData } from "../calendar";
import type { ScheduleGame, TeamEntities, WestlakeEntities } from "../entities";
import type { Feed } from "../types";
import {
  filterSignature,
  orderFeedsForLaunch,
  parseIngestState,
  runIngest,
  serializeIngestState,
} from "./pipeline";
import { PoliteClient, type GetOptions } from "./polite";

const servers: Server[] = [];

afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

async function startServer(
  handler: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => void,
): Promise<{ base: string; host: string; server: Server }> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return { base: `http://127.0.0.1:${port}`, host: `127.0.0.1:${port}`, server };
}

const TEAM: TeamEntities = {
  players: [{ name: "Arch Manning", position: "QB" }],
  coaches: [{ name: "Steve Sarkisian", title: "Head Coach" }],
  opponents: ["Ohio State"],
};

const SCHEDULE: ScheduleGame[] = [
  { date: "2026-12-25", opponent: "Ohio State", location: "N" },
];

const WESTLAKE: WestlakeEntities = {
  coaches: ["Tony Salazar"],
  opponents: ["Lake Travis"],
};

function makeFeed(overrides: Partial<Feed> & Pick<Feed, "id" | "url" | "homepage">): Feed {
  return {
    name: overrides.id,
    source: { kind: "rss" },
    kind: "article",
    topics: ["texas-football"],
    needsFilter: false,
    scope: "team",
    hasImages: true,
    weight: 0.8,
    termsNote: "test",
    termsCheckedAt: "2026-12-16",
    ...overrides,
  };
}

describe("ingest state persistence", () => {
  it("reads legacy flat feed-state.json and round-trips extended metadata deterministically", () => {
    const legacy = {
      "bon-football": { url: "https://example.com/a", etag: '"v1"' },
      "on3-inside-texas": { url: "https://example.com/b" },
    };
    const parsed = parseIngestState(legacy, "FridaySaturdayWire");
    expect(parsed.feeds).toEqual(legacy);
    expect(parsed.robots).toEqual({});
    expect(parsed.failedMeta).toEqual({});

    const extended = {
      ...parsed,
      robotsAgent: "FridaySaturdayWire",
      robots: {
        "https://b.example": { status: "allow-all" as const, fetchedAt: "2026-12-17T00:00:00Z", expiresAt: "2026-12-18T00:00:00Z" },
        "https://a.example": { status: "ok" as const, rules: "User-agent: *\nDisallow: /x", fetchedAt: "2026-12-17T00:00:00Z", expiresAt: "2026-12-18T00:00:00Z" },
      },
      failedMeta: { "https://z.example/1": "2026-12-17T06:00:00Z", "https://a.example/1": "2026-12-17T06:00:00Z" },
    };
    const text = serializeIngestState(extended, ["on3-inside-texas", "bon-football"]);
    expect(Object.keys(JSON.parse(text))).toEqual(["on3-inside-texas", "bon-football", "_robotsAgent", "_robots", "_failedMeta"]);
    expect(Object.keys(JSON.parse(text)._robots)).toEqual(["https://a.example", "https://b.example"]);
    expect(parseIngestState(JSON.parse(text), "FridaySaturdayWire")).toEqual(extended);

    // Changing the User-Agent product token invalidates cached robots rules cleanly.
    const otherAgent = parseIngestState(JSON.parse(text), "DifferentBot");
    expect(otherAgent.robots).toEqual({});
    expect(otherAgent.feeds).toEqual(legacy);
  });
});

describe("orderFeedsForLaunch (LPT)", () => {
  it("launches long-crawl-delay and multi-feed hosts first while preserving priority order within each host", () => {
    const fFast = makeFeed({ id: "fast-1", url: "https://fast.example/rss", homepage: "https://fast.example/" });
    const fMulti1 = makeFeed({ id: "multi-1", url: "https://multi.example/1", homepage: "https://multi.example/" });
    const fMulti2 = makeFeed({ id: "multi-2", url: "https://multi.example/2", homepage: "https://multi.example/" });
    const fMulti3 = makeFeed({ id: "multi-3", url: "https://multi.example/3", homepage: "https://multi.example/" });
    const fSlow = makeFeed({ id: "slow-1", url: "https://slow.example/rss", homepage: "https://slow.example/" });
    const fCrawl = makeFeed({ id: "crawl-1", url: "https://crawl.example/sitemap.xml", homepage: "https://crawl.example/", source: { kind: "sitemap" } });

    const robots = {
      "https://slow.example": {
        status: "ok" as const,
        rules: "User-agent: *\nCrawl-delay: 30",
        fetchedAt: "2026-12-17T00:00:00Z",
        expiresAt: "2026-12-18T00:00:00Z",
      },
    };
    const ordered = orderFeedsForLaunch([fFast, fMulti1, fMulti2, fMulti3, fCrawl, fSlow], robots);
    expect(ordered.map((f) => f.id)).toEqual(["slow-1", "crawl-1", "multi-1", "multi-2", "multi-3", "fast-1"]);
  });
});

describe("runIngest end-to-end efficiency", () => {
  it("runs fetchTeam concurrently, caches robots/SIDEARM/poll/failedMeta, fixes 0-article 304s, pipelines article-meta, and cuts warm requests >60%", async () => {
    const timeline: { event: string; at: number }[] = [];
    const tStart = performance.now();
    const mark = (event: string) => timeline.push({ event, at: performance.now() - tStart });

    const reqCounts = { team: 0, fast: 0, zeroArt: 0, slow: 0, pod: 0, metaOk: 0, metaFail: 0 };

    // 1. Slow SIDEARM server (simulates slow texaslonghorns.com API that used to block all other feeds).
    const teamSrv = await startServer((req, res) => {
      reqCounts.team++;
      mark(`team:${req.url}`);
      if (req.url === "/robots.txt") {
        res.writeHead(200, { "Cache-Control": "max-age=86400" }).end("User-agent: *\nAllow: /\n");
        return;
      }
      setTimeout(() => {
        if (req.url === "/api/v2/sports") {
          res.writeHead(200, { ETag: '"sp1"' }).end(JSON.stringify([{ globalSportShortName: "football", scheduleId: 10, rosterId: 20 }]));
        } else if (req.url === "/api/v2/Schedule/10") {
          res.writeHead(200, { ETag: '"sc1"' }).end(JSON.stringify({ games: [{ date: "2026-12-25", opponent: { title: "Ohio State" }, locationIndicator: "N" }] }));
        } else if (req.url === "/api/v2/Rosters/20") {
          res.writeHead(200, { ETag: '"ro1"' }).end(JSON.stringify({ players: [{ firstName: "Arch", lastName: "Manning", positionShort: "QB" }], coaches: [{ firstName: "Steve", lastName: "Sarkisian" }] }));
        } else {
          res.writeHead(404).end();
        }
      }, 120);
    });

    // 2. Fast feed host with 2 article-meta URLs: 1 valid (<head>) and 1 broken (404).
    const fastSrv = await startServer((req, res) => {
      reqCounts.fast++;
      mark(`fast:${req.url}`);
      if (req.url === "/robots.txt") {
        res.writeHead(200, { "Cache-Control": "max-age=86400" }).end("User-agent: *\nAllow: /\n");
        return;
      }
      if (req.url === "/feed.xml") {
        // No ETag/LM: tests bodyHash change detection on warm run!
        res.writeHead(200, { "Content-Type": "application/rss+xml" }).end(`<?xml version="1.0"?>
          <rss version="2.0"><channel><title>Fast</title>
            <item>
              <title>Longhorns beat Ohio State in Austin</title>
              <link>${fastSrv.base}/story-ok</link>
              <pubDate>Thu, 17 Dec 2026 10:00:00 GMT</pubDate>
            </item>
            <item>
              <title>Texas Longhorns broken meta story</title>
              <link>${fastSrv.base}/story-broken</link>
              <pubDate>Thu, 17 Dec 2026 09:00:00 GMT</pubDate>
            </item>
          </channel></rss>`);
        return;
      }
      if (req.url === "/story-ok") {
        reqCounts.metaOk++;
        res.writeHead(200, { "Content-Type": "text/html" }).end(
          `<html><head><meta property="og:description" content="Longhorns rally late."><meta property="og:image" content="https://cdn.example/lead.jpg"></head><body>body</body></html>`,
        );
        return;
      }
      if (req.url === "/story-broken") {
        reqCounts.metaFail++;
        res.writeHead(404).end();
        return;
      }
      res.writeHead(404).end();
    });

    // 3. Broad feed with 0 matching articles AND an ETag (previously threw away ETag on every warm run!).
    const zeroArtSrv = await startServer((req, res) => {
      reqCounts.zeroArt++;
      if (req.url === "/robots.txt") {
        res.writeHead(404).end();
        return;
      }
      if (req.url === "/broad.xml") {
        if (req.headers["if-none-match"] === '"z1"') {
          res.writeHead(304).end();
          return;
        }
        res.writeHead(200, { ETag: '"z1"', "Content-Type": "application/rss+xml" }).end(`<?xml version="1.0"?>
          <rss version="2.0"><channel><title>Broad</title>
            <item><title>Unrelated hockey score</title><link>${zeroArtSrv.base}/hockey</link><pubDate>Thu, 17 Dec 2026 10:00:00 GMT</pubDate></item>
          </channel></rss>`);
        return;
      }
      res.writeHead(404).end();
    });

    // 4. Slow feed host (takes 350ms) so we can prove fast host's article-meta ran BEFORE slow host finished!
    const slowSrv = await startServer((req, res) => {
      reqCounts.slow++;
      if (req.url === "/robots.txt") {
        res.writeHead(404).end();
        return;
      }
      if (req.url === "/slow.xml") {
        if (req.headers["if-none-match"] === '"s1"') {
          res.writeHead(304).end();
          return;
        }
        setTimeout(() => {
          mark("slow:feed-done");
          res.writeHead(200, { ETag: '"s1"', "Content-Type": "application/rss+xml" }).end(`<?xml version="1.0"?>
            <rss version="2.0"><channel><title>Slow</title>
              <item><title>Texas Longhorns defense shines</title><link>${slowSrv.base}/def</link><pubDate>Thu, 17 Dec 2026 08:00:00 GMT</pubDate><description>Defense dominated.</description></item>
            </channel></rss>`);
        }, 350);
        return;
      }
      res.writeHead(404).end();
    });

    // 5. Podcast feed (2-hour poll interval: skipped completely on warm 30-min run!).
    const podSrv = await startServer((req, res) => {
      reqCounts.pod++;
      if (req.url === "/robots.txt") {
        res.writeHead(404).end();
        return;
      }
      if (req.url === "/pod.xml") {
        res.writeHead(200, { ETag: '"p1"', "Content-Type": "application/rss+xml" }).end(`<?xml version="1.0"?>
          <rss version="2.0"><channel><title>Pod</title>
            <item><title>Longhorns Pod Ep 1</title><link>${podSrv.base}/ep1</link><pubDate>Thu, 17 Dec 2026 07:00:00 GMT</pubDate><description>Episode recap.</description></item>
          </channel></rss>`);
        return;
      }
      res.writeHead(404).end();
    });

    const feeds: Feed[] = [
      makeFeed({ id: "fast-feed", url: `${fastSrv.base}/feed.xml`, homepage: `${fastSrv.base}/`, articleMeta: "allowed" }),
      makeFeed({ id: "zero-art", url: `${zeroArtSrv.base}/broad.xml`, homepage: `${zeroArtSrv.base}/`, needsFilter: true, scope: "broad" }),
      makeFeed({ id: "slow-feed", url: `${slowSrv.base}/slow.xml`, homepage: `${slowSrv.base}/`, articleMeta: "disallowed" }),
      makeFeed({ id: "pod-feed", url: `${podSrv.base}/pod.xml`, homepage: `${podSrv.base}/`, kind: "podcast", source: { kind: "rss", maxItems: 20 } }),
    ];

    // --- RUN 1 (cold state, existingTeam present) ---
    const t1 = new Date("2026-12-17T12:00:00Z");
    const client1 = new PoliteClient({ userAgent: "FridaySaturdayWire/1.0", feedGapMs: 0, crawlGapMs: 0, concurrency: 16, now: () => t1.getTime() });
    const res1 = await runIngest({
      feeds,
      existing: [],
      previousState: parseIngestState({}),
      previousMaterial: {},
      existingTeam: TEAM,
      existingSchedule: SCHEDULE,
      westlake: WESTLAKE,
      removedUrls: [],
      client: client1,
      now: t1,
      sidearmBaseUrl: teamSrv.base,
    });

    const totalReqsRun1 = [...client1.requests.values()].reduce((a, b) => a + b, 0);
    expect(res1.merged.map((a) => a.title)).toContain("Longhorns beat Ohio State in Austin");
    expect(res1.merged.find((a) => a.url === `${fastSrv.base}/story-ok`)?.image?.url).toBe("https://cdn.example/lead.jpg");
    expect(res1.stats.metaOk).toBe(1);
    expect(res1.stats.metaFailed).toBe(1);
    expect(res1.nextState.failedMeta[`${fastSrv.base}/story-broken`]).toBeDefined();

    // Verify pipelining: fast host's feed & article-meta ran BEFORE slow host finished (350ms)!
    const fastMetaAt = timeline.find((e) => e.event === "fast:/story-ok")?.at ?? Infinity;
    const slowDoneAt = timeline.find((e) => e.event === "slow:feed-done")?.at ?? 0;
    expect(fastMetaAt).toBeLessThan(slowDoneAt);

    // Verify non-blocking fetchTeam: fast host started before slow SIDEARM finished!
    const fastFeedAt = timeline.find((e) => e.event === "fast:/feed.xml")?.at ?? Infinity;
    const teamRosterAt = timeline.find((e) => e.event === "team:/api/v2/Rosters/20")?.at ?? 0;
    expect(fastFeedAt).toBeLessThan(teamRosterAt);

    // --- RUN 2 (warm 30 minutes later!) ---
    Object.keys(reqCounts).forEach((k) => (reqCounts[k as keyof typeof reqCounts] = 0));
    const t2 = new Date("2026-12-17T12:30:00Z");
    const client2 = new PoliteClient({
      userAgent: "FridaySaturdayWire/1.0",
      feedGapMs: 0,
      crawlGapMs: 0,
      concurrency: 16,
      robotsCache: res1.nextState.robots,
      now: () => t2.getTime(),
    });
    const res2 = await runIngest({
      feeds,
      existing: res1.merged,
      previousState: res1.nextState,
      previousMaterial: res1.material,
      existingTeam: res1.team,
      existingSchedule: res1.schedule,
      westlake: WESTLAKE,
      removedUrls: [],
      client: client2,
      now: t2,
      sidearmBaseUrl: teamSrv.base,
    });

    const totalReqsRun2 = [...client2.requests.values()].reduce((a, b) => a + b, 0);
    // SIDEARM skipped (0 requests), podcast skipped (0 requests), robots cached (0 requests),
    // zero-art got 304 despite 0 stored articles, fast-feed matched bodyHash, failed meta NOT retried!
    expect(reqCounts.team).toBe(0);
    expect(reqCounts.pod).toBe(0);
    expect(reqCounts.metaOk).toBe(0);
    expect(reqCounts.metaFail).toBe(0);
    expect(res2.teamSkipped).toBe(true);
    expect(res2.stats.feedsSkippedPoll).toBe(1);
    expect(res2.stats.feedsNotModified).toBe(3); // zero-art (304), slow-feed (304), fast-feed (bodyHash match!)
    expect(client2.robotsCacheHits).toBe(3); // fastSrv, zeroArtSrv, slowSrv (pod & team were skipped!)
    expect(client2.notModified).toBe(2); // 2 HTTP 304s (zero-art + slow-feed)
    expect(totalReqsRun2).toBe(3); // Down from 14 requests in Run 1 (-78% requests!)
    expect(totalReqsRun2).toBeLessThan(totalReqsRun1 * 0.4);
    expect(res2.merged).toEqual(res1.merged);

    // --- RUN 3: Changing zero-art's feed filter config invalidates filterSig and fetches unconditionally ---
    const changedFeeds = feeds.map((f) => (f.id === "zero-art" ? { ...f, needsFilter: false } : f));
    expect(filterSignature(changedFeeds[1]!)).not.toBe(filterSignature(feeds[1]!));
    const client3 = new PoliteClient({
      userAgent: "FridaySaturdayWire/1.0",
      feedGapMs: 0,
      crawlGapMs: 0,
      concurrency: 16,
      robotsCache: res2.nextState.robots,
      now: () => t2.getTime(),
    });
    const res3 = await runIngest({
      feeds: changedFeeds,
      existing: res2.merged,
      previousState: res2.nextState,
      previousMaterial: res2.material,
      existingTeam: res2.team,
      existingSchedule: res2.schedule,
      westlake: WESTLAKE,
      removedUrls: [],
      client: client3,
      now: t2,
      sidearmBaseUrl: teamSrv.base,
    });
    expect(res3.merged.map((a) => a.title)).toContain("Unrelated hockey score");
  });

  it("budgets article-meta using each host's own feed duration rather than global elapsed time", async () => {
    let fastMetaCount = 0;
    const fastSrv = await startServer((req, res) => {
      if (req.url === "/robots.txt") return void res.writeHead(404).end();
      if (req.url === "/feed.xml") {
        const items = Array.from({ length: 8 }, (_, i) =>
          `<item><title>Texas Longhorns football story ${i}</title><link>${fastSrv.base}/a-${i}</link><pubDate>Thu, 17 Dec 2026 10:0${i}:00 GMT</pubDate></item>`,
        ).join("");
        return void res.writeHead(200).end(`<?xml version="1.0"?><rss version="2.0"><channel><title>Fast</title>${items}</channel></rss>`);
      }
      fastMetaCount++;
      res.writeHead(200).end(`<html><head><meta property="og:description" content="Recap."><meta property="og:image" content="https://cdn.example/x.jpg"></head></html>`);
    });
    const slowSrv = await startServer((req, res) => {
      if (req.url === "/robots.txt") return void res.writeHead(404).end();
      setTimeout(() => {
        res.writeHead(200).end(`<?xml version="1.0"?><rss version="2.0"><channel><title>Slow</title><item><title>Texas Longhorns football slow</title><link>${slowSrv.base}/s</link><pubDate>Thu, 17 Dec 2026 09:00:00 GMT</pubDate><description>d</description></item></channel></rss>`);
      }, 300);
    });
    const teamSrv = await startServer((req, res) => {
      if (req.url === "/robots.txt") return void res.writeHead(404).end();
      if (req.url === "/api/v2/sports") return void res.writeHead(200).end(JSON.stringify([{ globalSportShortName: "football", scheduleId: 1, rosterId: 2 }]));
      if (req.url === "/api/v2/Schedule/1") return void res.writeHead(200).end(JSON.stringify({ games: [] }));
      res.writeHead(200).end(JSON.stringify({ players: [], coaches: [] }));
    });

    const now = new Date("2026-12-17T12:00:00Z");
    const client = new PoliteClient({ userAgent: "FridaySaturdayWire/1.0", feedGapMs: 0, crawlGapMs: 30, concurrency: 16, now: () => now.getTime() });
    // Fixed per-host durations: measured ones left 15 ms of slack, and a busy CI runner used it up.
    vi.spyOn(client, "hostActiveMs").mockImplementation((host) => (host === slowSrv.host ? 300 : 5));
    const res = await runIngest({
      feeds: [
        makeFeed({ id: "fast", url: `${fastSrv.base}/feed.xml`, homepage: `${fastSrv.base}/`, articleMeta: "allowed" }),
        makeFeed({ id: "slow", url: `${slowSrv.base}/feed.xml`, homepage: `${slowSrv.base}/`, articleMeta: "disallowed" }),
      ],
      existing: [],
      previousState: parseIngestState({}),
      previousMaterial: {},
      existingTeam: TEAM,
      existingSchedule: SCHEDULE,
      westlake: WESTLAKE,
      removedUrls: [],
      client,
      now,
      sidearmBaseUrl: teamSrv.base,
      // (195ms budget - 5ms feed time) / 30ms crawlGapMs = 6 pages; slowSrv takes 300ms (>195ms) and must NOT reduce fastSrv's cap!
      metaHostBudgetMs: 195,
    });
    expect(fastMetaCount).toBe(6);
    expect(res.stats.metaOk).toBe(6);
  });

  it("skips article-meta for items older than 60 days and negative-caches URLs whose fetched metadata gets dropped", async () => {
    const requestedMeta: string[] = [];
    const srv = await startServer((req, res) => {
      if (req.url === "/robots.txt") return void res.writeHead(404).end();
      if (req.url === "/feed.xml") {
        return void res.writeHead(200).end(`<?xml version="1.0"?><rss version="2.0"><channel><title>HS</title>
          <item><title>Westlake football wins title</title><link>${srv.base}/ancient</link><pubDate>Mon, 01 Sep 2026 10:00:00 GMT</pubDate></item>
          <item><title>Westlake football update</title><link>${srv.base}/excluded-by-meta</link><pubDate>Thu, 17 Dec 2026 10:00:00 GMT</pubDate></item>
        </channel></rss>`);
      }
      requestedMeta.push(req.url ?? "");
      // Page <head> reveals a policy-excluded medical/injury snippet -> dropped by mergeArticles!
      res.writeHead(200).end(
        `<html><head><meta property="og:description" content="Player arrested by police after game."><meta property="og:image" content="https://cdn.example/x.jpg"></head></html>`,
      );
    });
    const teamSrv = await startServer((req, res) => {
      if (req.url === "/robots.txt") return void res.writeHead(404).end();
      if (req.url === "/api/v2/sports") return void res.writeHead(200).end(JSON.stringify([{ globalSportShortName: "football", scheduleId: 1, rosterId: 2 }]));
      if (req.url === "/api/v2/Schedule/1") return void res.writeHead(200).end(JSON.stringify({ games: [] }));
      res.writeHead(200).end(JSON.stringify({ players: [], coaches: [] }));
    });

    const now = new Date("2026-12-17T12:00:00Z");
    const feed = makeFeed({
      id: "westlake-test",
      url: `${srv.base}/feed.xml`,
      homepage: `${srv.base}/`,
      topics: ["westlake"],
      needsFilter: true,
      scope: "team",
      articleMeta: "allowed",
    });
    const res = await runIngest({
      feeds: [feed],
      existing: [],
      previousState: parseIngestState({}),
      previousMaterial: {},
      existingTeam: TEAM,
      existingSchedule: SCHEDULE,
      westlake: WESTLAKE,
      removedUrls: [],
      client: new PoliteClient({ userAgent: "FridaySaturdayWire/1.0", feedGapMs: 0, crawlGapMs: 0, now: () => now.getTime() }),
      now,
      sidearmBaseUrl: teamSrv.base,
    });
    // /ancient (>60d old) was NEVER fetched for article-meta; /excluded-by-meta was fetched once and negative-cached!
    expect(requestedMeta).toEqual(["/excluded-by-meta"]);
    expect(res.nextState.failedMeta[`${srv.base}/excluded-by-meta`]).toBeDefined();
  });

  it("merges articles without waiting for the calendar and stops the calendar at its budget", async () => {
    const srv = await startServer((req, res) => {
      if (req.url === "/robots.txt") return void res.writeHead(404).end();
      if (req.url === "/feed.xml") {
        return void res.writeHead(200).end(`<?xml version="1.0"?><rss version="2.0"><channel><title>UT</title>
          <item><title>Texas golf: Sam Student wins the invitational</title><link>${srv.base}/golf</link><pubDate>Thu, 17 Dec 2026 10:00:00 GMT</pubDate></item>
        </channel></rss>`);
      }
      if (req.url === "/api/v2/sports") return void res.writeHead(200).end(JSON.stringify([{ globalSportShortName: "football", scheduleId: 1, rosterId: 2 }]));
      if (req.url === "/api/v2/Schedule/1") return void res.writeHead(200).end(JSON.stringify({ games: [] }));
      res.writeHead(200).end(JSON.stringify({ players: [], coaches: [] }));
    });
    // Every calendar host stalls until the budget aborts its request.
    const stalled: string[] = [];
    class StalledCalendar extends PoliteClient {
      override get(url: string, accept: string, options: GetOptions) {
        if (url.startsWith(srv.base)) return super.get(url, accept, options);
        stalled.push(new URL(url).host);
        const signal = options.signal!;
        return new Promise<never>((_, reject) => {
          if (signal.aborted) reject(signal.reason);
          else signal.addEventListener("abort", () => reject(signal.reason));
        });
      }
    }
    const now = new Date("2026-12-17T12:00:00Z");
    const calendar: CalendarData = {
      events: [{ sport: "Men's Golf", title: "Texas at Invitational", date: "2026-12-18" }],
      rosters: { "Men's Golf": ["Sam Student"] },
      pros: {},
    };
    const warnings: string[] = [];
    const res = await runIngest({
      feeds: [makeFeed({ id: "ut-test", url: `${srv.base}/feed.xml`, homepage: `${srv.base}/`, topics: ["texas-athletics"] })],
      existing: [],
      previousState: parseIngestState({}),
      previousMaterial: {},
      existingTeam: TEAM,
      existingCalendar: calendar,
      existingSchedule: SCHEDULE,
      westlake: WESTLAKE,
      removedUrls: [],
      client: new StalledCalendar({ userAgent: "FridaySaturdayWire/1.0", feedGapMs: 0, crawlGapMs: 0, now: () => now.getTime() }),
      now,
      sidearmBaseUrl: srv.base,
      calendarBudgetMs: 100,
      warn: (message) => warnings.push(message),
    });
    expect(stalled).toContain("texaslonghorns.com");
    expect(stalled).toContain("api.sleeper.app");
    // The stored roster still names the athlete, in the calendar-only field.
    expect(res.merged).toMatchObject([{ title: "Texas golf: Sam Student wins the invitational", athletes: ["Sam Student"] }]);
    expect(res.merged[0]).not.toHaveProperty("entities");
    expect(res.calendar).toEqual(calendar);
    expect(res.nextState.calendar).toEqual({});
    expect(warnings).toEqual([expect.stringContaining("calendar: time budget spent")]);
  });
});
