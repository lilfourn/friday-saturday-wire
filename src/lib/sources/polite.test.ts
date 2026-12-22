import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import fc from "fast-check";
import robotsParser from "robots-parser";
import { afterEach, describe, expect, it } from "vitest";
import {
  compactRobots,
  MAX_ROBOTS_TTL_MS,
  PoliteClient,
  ROBOTS_MAX_BYTES,
  RobotsDisallowedError,
  robotsTtlMs,
} from "./polite";

const UA = "TestBot/1.0 (+https://example.com/about/)";

interface Hit {
  path: string;
  userAgent: string;
  arrived: number;
  finished?: number;
}

/** Requests in flight across every server that shares this counter. */
interface InFlight {
  now: number;
  max: number;
}

type Robots = { status: number; body?: string } | "destroy" | "hang";

interface TestServer {
  base: string;
  host: string;
  hits: Hit[];
  paths(): string[];
  /** Most requests this server handled at once. */
  maxInFlight: number;
}

const servers: ReturnType<typeof createServer>[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function startServer(options: { robots: Robots; delayMs?: number; shared?: InFlight }): Promise<TestServer> {
  const hits: Hit[] = [];
  let inFlight = 0;
  const state: TestServer = {
    base: "",
    host: "",
    hits,
    paths: () => hits.map((h) => h.path),
    maxInFlight: 0,
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const hit: Hit = { path: req.url ?? "", userAgent: req.headers["user-agent"] ?? "", arrived: performance.now() };
    hits.push(hit);
    inFlight++;
    state.maxInFlight = Math.max(state.maxInFlight, inFlight);
    if (options.shared) {
      options.shared.now++;
      options.shared.max = Math.max(options.shared.max, options.shared.now);
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      hit.finished = performance.now();
      inFlight--;
      if (options.shared) options.shared.now--;
    };
    res.on("finish", finish);
    res.on("close", finish);

    if (req.url === "/robots.txt") {
      const robots = options.robots;
      if (robots === "destroy") req.socket.destroy();
      else if (robots === "hang") return;
      else res.writeHead(robots.status, { "Content-Type": "text/plain" }).end(robots.body ?? "");
      return;
    }
    setTimeout(() => res.writeHead(200, { "Content-Type": "text/plain" }).end(`ok:${req.url}`), options.delayMs ?? 0);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  state.base = `http://127.0.0.1:${port}`;
  state.host = `127.0.0.1:${port}`;
  return state;
}

function client(options: Partial<ConstructorParameters<typeof PoliteClient>[0]> = {}): PoliteClient {
  return new PoliteClient({ userAgent: UA, feedGapMs: 0, crawlGapMs: 0, ...options });
}

function hit(server: TestServer, path: string): Hit {
  const found = server.hits.find((h) => h.path === path);
  if (!found) throw new Error(`no request for ${path}`);
  return found;
}

/** Time between the server finishing one response and receiving the next request. */
function gap(server: TestServer, before: string, after: string): number {
  return hit(server, after).arrived - hit(server, before).finished!;
}

describe("PoliteClient.hostActiveMs", () => {
  it("counts only the time spent on that host", async () => {
    const slow = await startServer({ robots: { status: 404 }, delayMs: 200 });
    const fast = await startServer({ robots: { status: 404 } });
    const polite = client();
    await Promise.all([slow, fast].map((s) => polite.get(`${s.base}/a`, "*/*", { purpose: "feed" })));
    expect(polite.hostActiveMs(slow.host)).toBeGreaterThanOrEqual(150);
    expect(polite.hostActiveMs(fast.host)).toBeLessThan(polite.hostActiveMs(slow.host));
    expect(polite.hostActiveMs("unused.example")).toBe(0);
  });
});

describe("PoliteClient robots.txt", () => {
  it("throws RobotsDisallowedError without sending a disallowed request", async () => {
    const server = await startServer({ robots: { status: 200, body: "User-agent: *\nDisallow: /private/\n" } });
    const polite = client();

    const error = await polite.get(`${server.base}/private/story`, "*/*", { purpose: "feed" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RobotsDisallowedError);
    expect(server.paths()).toEqual(["/robots.txt"]);

    const ok = await polite.get(`${server.base}/public/story`, "*/*", { purpose: "feed" });
    expect(ok).toMatchObject({ status: "ok", body: "ok:/public/story" });
    expect(server.paths()).toEqual(["/robots.txt", "/public/story"]);
    expect(await polite.allowed(`${server.base}/private/other`)).toBe(false);
    expect(polite.requests.get(server.host)).toBe(2);
  });

  it("fetches robots.txt once per origin, even for concurrent first requests", async () => {
    const server = await startServer({ robots: { status: 200, body: "User-agent: *\nAllow: /\n" } });
    const polite = client();
    const paths = ["/a", "/b", "/c", "/d", "/e"];

    await Promise.all(paths.map((p) => polite.get(`${server.base}${p}`, "*/*", { purpose: "feed" })));
    await polite.get(`${server.base}/f`, "*/*", { purpose: "crawl" });

    expect(server.paths().filter((p) => p === "/robots.txt")).toHaveLength(1);
    expect(server.paths()[0]).toBe("/robots.txt");
    expect([...server.paths()].sort()).toEqual(["/a", "/b", "/c", "/d", "/e", "/f", "/robots.txt"]);
    expect(polite.requests.get(server.host)).toBe(7);
  });

  it.each([404, 403, 410])("treats robots.txt status %i as allow-all", async (status) => {
    const server = await startServer({ robots: { status, body: "User-agent: *\nDisallow: /\n" } });
    const polite = client();
    const result = await polite.get(`${server.base}/any/path`, "*/*", { purpose: "feed" });
    expect(result).toMatchObject({ status: "ok", body: "ok:/any/path" });
  });

  it.each<[string, Robots]>([
    ["500", { status: 500, body: "User-agent: *\nAllow: /\n" }],
    ["503", { status: 503 }],
    ["429", { status: 429 }],
    ["a reset connection", "destroy"],
  ])("treats robots.txt %s as disallow-all, remembered for the run", async (_label, robots) => {
    const server = await startServer({ robots });
    const polite = client();

    await expect(polite.get(`${server.base}/story`, "*/*", { purpose: "feed" })).rejects.toBeInstanceOf(RobotsDisallowedError);
    await expect(polite.get(`${server.base}/other`, "*/*", { purpose: "crawl" })).rejects.toBeInstanceOf(RobotsDisallowedError);

    expect(server.paths().every((p) => p === "/robots.txt")).toBe(true);
    expect(server.paths().length).toBeGreaterThan(0);
    if (robots !== "destroy") expect(server.paths()).toEqual(["/robots.txt"]);
  });

  it("treats a robots.txt timeout as disallow-all", async () => {
    const server = await startServer({ robots: "hang" });
    // Long enough for a busy machine to deliver the request before the client gives up on it.
    const polite = client({ robotsTimeoutMs: 750 });
    const started = performance.now();
    await expect(polite.get(`${server.base}/story`, "*/*", { purpose: "feed" })).rejects.toBeInstanceOf(RobotsDisallowedError);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(server.paths()).toEqual(["/robots.txt"]);
  });

  it("matches robots groups on the User-Agent product token and sends the full User-Agent", async () => {
    const server = await startServer({
      robots: { status: 200, body: "User-agent: TestBot\nDisallow: /\n\nUser-agent: *\nDisallow:\n" },
    });
    const testBot = client({ userAgent: "TestBot/1.0 (+https://example.com/about/)" });
    const otherBot = client({ userAgent: "OtherBot/2.0 (+https://example.org/)" });

    await expect(testBot.get(`${server.base}/story`, "*/*", { purpose: "feed" })).rejects.toBeInstanceOf(RobotsDisallowedError);
    expect(await otherBot.get(`${server.base}/story`, "*/*", { purpose: "feed" })).toMatchObject({ status: "ok" });

    expect(server.hits.map((h) => [h.path, h.userAgent])).toEqual([
      ["/robots.txt", "TestBot/1.0 (+https://example.com/about/)"],
      ["/robots.txt", "OtherBot/2.0 (+https://example.org/)"],
      ["/story", "OtherBot/2.0 (+https://example.org/)"],
    ]);
  });

  it("applies an allow group for the product token over a disallow-all default", async () => {
    const server = await startServer({
      robots: { status: 200, body: "User-agent: *\nDisallow: /\n\nUser-agent: testbot\nAllow: /\n" },
    });
    expect(await client().allowed(`${server.base}/story`)).toBe(true);
    expect(await client({ userAgent: "OtherBot/2.0" }).allowed(`${server.base}/story`)).toBe(false);
  });

  it("caps robots.txt streaming at 500 KiB and cancels the rest of an oversized body", async () => {
    let chunksSent = 0;
    const chunk = `# ${"x".repeat(32 * 1024 - 3)}\n`;
    const totalChunks = 60; // ~1.9 MiB if read completely
    let closed!: () => void;
    const streamClosed = new Promise<void>((resolve) => {
      closed = resolve;
    });
    const server = createServer((req, res) => {
      if (req.url === "/robots.txt") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.write("User-agent: *\nDisallow: /secret/\n");
        const timer = setInterval(() => {
          if (chunksSent >= totalChunks) {
            clearInterval(timer);
            res.end("Disallow: /late/\n");
            return;
          }
          chunksSent++;
          res.write(chunk);
        }, 5);
        res.on("close", () => {
          clearInterval(timer);
          closed();
        });
        return;
      }
      res.writeHead(200).end("ok");
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const polite = client();
    expect(ROBOTS_MAX_BYTES).toBe(500 * 1024);
    expect(await polite.allowed(`${base}/secret/page`)).toBe(false);
    expect(await polite.allowed(`${base}/late/page`)).toBe(true);
    await streamClosed;
    expect(chunksSent).toBeLessThan(totalChunks);
  });
});

describe("PoliteClient pacing", () => {
  it("honors a fractional Crawl-delay for its own group between consecutive requests", async () => {
    const server = await startServer({
      robots: { status: 200, body: "User-agent: TestBot\nCrawl-delay: 0.3\n\nUser-agent: *\nCrawl-delay: 5\n" },
    });
    const polite = client({ feedGapMs: 20, crawlGapMs: 50 });

    expect(await polite.gapMs(`${server.base}/a`, "feed")).toBe(300);
    expect(await polite.gapMs(`${server.base}/a`, "crawl")).toBe(300);
    expect(await polite.gapMs(`${server.base}/a`, "feed", 450)).toBe(450);
    expect(await client({ userAgent: "OtherBot/2.0" }).gapMs(`${server.base}/a`, "feed")).toBe(5000);

    await polite.get(`${server.base}/a`, "*/*", { purpose: "feed" });
    await polite.get(`${server.base}/b`, "*/*", { purpose: "feed" });
    expect(gap(server, "/robots.txt", "/a")).toBeGreaterThanOrEqual(290);
    expect(gap(server, "/a", "/b")).toBeGreaterThanOrEqual(290);
  });

  it("keeps feedGapMs for feeds, crawlGapMs for crawls and a minGapMs floor", async () => {
    const server = await startServer({ robots: { status: 404 } });
    const polite = client({ feedGapMs: 40, crawlGapMs: 400 });

    await polite.get(`${server.base}/feed-1`, "*/*", { purpose: "feed" });
    await polite.get(`${server.base}/feed-2`, "*/*", { purpose: "feed" });
    await polite.get(`${server.base}/crawl-1`, "*/*", { purpose: "crawl" });
    await polite.get(`${server.base}/feed-3`, "*/*", { purpose: "feed", minGapMs: 150 });

    const feedGap = gap(server, "/feed-1", "/feed-2");
    expect(feedGap).toBeGreaterThanOrEqual(35);
    expect(feedGap).toBeLessThan(300);
    expect(gap(server, "/feed-2", "/crawl-1")).toBeGreaterThanOrEqual(395);
    expect(gap(server, "/crawl-1", "/feed-3")).toBeGreaterThanOrEqual(145);
  });

  it("never overlaps requests to one host, and gaps from the end of the previous one", async () => {
    const server = await startServer({ robots: { status: 404 }, delayMs: 40 });
    const polite = client({ feedGapMs: 30 });
    const paths = ["/1", "/2", "/3", "/4"];

    await Promise.all(paths.map((p) => polite.get(`${server.base}${p}`, "*/*", { purpose: "feed" })));

    expect(server.maxInFlight).toBe(1);
    const pages = server.hits.filter((h) => h.path !== "/robots.txt").sort((a, b) => a.arrived - b.arrived);
    expect(pages).toHaveLength(4);
    for (let i = 1; i < pages.length; i++) {
      expect(pages[i]!.arrived - pages[i - 1]!.finished!).toBeGreaterThanOrEqual(25);
    }
  });

  it("drops queued requests once their signal aborts, without sending them or stalling the host", async () => {
    const server = await startServer({ robots: { status: 404 }, delayMs: 40 });
    const polite = client({ feedGapMs: 30 });
    const abort = new AbortController();
    const get = (path: string, signal?: AbortSignal) =>
      polite.get(`${server.base}${path}`, "*/*", { purpose: "feed", ...(signal && { signal }) });

    const first = get("/1", abort.signal);
    const dropped = [get("/2", abort.signal), get("/3", abort.signal)];
    const other = get("/4");
    // Abort while the first request is in flight: it completes, and the two behind it never start.
    while (!server.paths().includes("/1")) await new Promise((resolve) => setTimeout(resolve, 2));
    abort.abort();
    expect((await first).status).toBe("ok");

    for (const result of await Promise.allSettled(dropped)) expect(result.status).toBe("rejected");
    expect((await other).status).toBe("ok");
    expect(server.paths().filter((path) => path !== "/robots.txt")).toEqual(["/1", "/4"]);
  });

  it("lets different hosts overlap, but never beyond the global concurrency", async () => {
    // Host includes the port, so three servers on 127.0.0.1 are three hosts.
    const shared: InFlight = { now: 0, max: 0 };
    const hosts = await Promise.all([1, 2, 3].map(() => startServer({ robots: { status: 404 }, delayMs: 120, shared })));
    const urls = hosts.flatMap((h) => [`${h.base}/x`, `${h.base}/y`]);

    const limited = client({ concurrency: 2 });
    await Promise.all(urls.map((u) => limited.get(u, "*/*", { purpose: "feed" })));
    expect(shared.max).toBe(2);
    for (const h of hosts) {
      expect(h.maxInFlight).toBe(1);
      expect(limited.requests.get(h.host)).toBe(3);
    }

    shared.max = 0;
    const wide = client({ concurrency: 6 });
    await Promise.all(urls.map((u) => wide.get(u, "*/*", { purpose: "feed" })));
    expect(shared.max).toBe(3);
    for (const h of hosts) {
      expect(h.maxInFlight).toBe(1);
      expect(h.paths().filter((p) => p === "/robots.txt")).toHaveLength(2);
    }
  });
});

describe("PoliteClient robots.txt persistence & compaction", () => {
  it("compacts arbitrary robots.txt documents with 100% identical robots-parser semantics", () => {
    const uaArb = fc.constantFrom("*", "TestBot", "testbot/1.0", "OtherBot", "GPTBot");
    const pathArb = fc.constantFrom("/", "/admin/", "/sports/", "/sports/texas", "/private/secret", "/public/", "");
    const blockArb = fc.record({
      agents: fc.array(uaArb, { minLength: 1, maxLength: 3 }),
      rules: fc.array(
        fc.oneof(
          pathArb.map((p) => `Disallow: ${p}`),
          pathArb.map((p) => `Allow: ${p}`),
          fc.constantFrom("Crawl-delay: 2", "Crawl-delay: 0.5", "Crawl-delay: 30", "Crawl-delay: invalid"),
          fc.constant("Sitemap: https://example.com/sitemap.xml"),
          fc.constant("# comment line"),
        ),
        { minLength: 1, maxLength: 6 },
      ),
    });
    const docArb = fc.array(blockArb, { minLength: 0, maxLength: 5 }).map((blocks) =>
      blocks.map((b) => [...b.agents.map((a) => `User-agent: ${a}`), ...b.rules].join("\n")).join("\n\n"),
    );

    const testUrls = [
      "https://example.com/",
      "https://example.com/admin/page",
      "https://example.com/sports/texas",
      "https://example.com/private/secret/1",
      "https://example.com/public/ok",
    ];

    fc.assert(
      fc.property(docArb, (raw) => {
        const robotsUrl = "https://example.com/robots.txt";
        const compacted = compactRobots(raw, "TestBot");
        const fullParsed = robotsParser(robotsUrl, raw);
        const compactParsed = robotsParser(robotsUrl, compacted);
        expect(compactParsed.getCrawlDelay("TestBot")).toBe(fullParsed.getCrawlDelay("TestBot"));
        for (const url of testUrls) {
          expect(compactParsed.isAllowed(url, "TestBot")).toBe(fullParsed.isAllowed(url, "TestBot"));
        }
      }),
      { numRuns: 150 },
    );
  });

  it("reuses persisted robots.txt across runs without refetching, and revalidates with 304 after TTL expiry", async () => {
    let robotsCalls = 0;
    let lastIfNoneMatch: string | undefined;
    const server = createServer((req, res) => {
      if (req.url === "/robots.txt") {
        robotsCalls++;
        lastIfNoneMatch = req.headers["if-none-match"];
        if (lastIfNoneMatch === '"r1"') {
          res.writeHead(304, { ETag: '"r1"', "Cache-Control": "max-age=3600" }).end();
          return;
        }
        res
          .writeHead(200, { ETag: '"r1"', "Cache-Control": "max-age=3600", "Content-Type": "text/plain" })
          .end("User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nDisallow: /private/\nCrawl-delay: 0.2\n");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/plain" }).end(`ok:${req.url}`);
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    let clock = Date.parse("2026-12-17T12:00:00Z");
    const run1 = client({ now: () => clock });
    expect(await run1.allowed(`${base}/public`)).toBe(true);
    expect(await run1.allowed(`${base}/private/x`)).toBe(false);
    expect(await run1.gapMs(`${base}/public`, "feed")).toBe(200);
    expect(robotsCalls).toBe(1);

    const exported = run1.exportRobotsCache();
    expect(exported[base]?.rules).not.toContain("GPTBot");
    expect(exported[base]?.etag).toBe('"r1"');

    // Run 2 within the 1h max-age: 0 robots.txt requests, rules + Crawl-delay still honored!
    clock += 30 * 60 * 1000;
    const run2 = client({ robotsCache: exported, now: () => clock });
    expect(await run2.allowed(`${base}/private/x`)).toBe(false);
    expect(await run2.gapMs(`${base}/public`, "feed")).toBe(200);
    const res2 = await run2.get(`${base}/public`, "*/*", { purpose: "feed" });
    expect(res2).toMatchObject({ status: "ok", body: "ok:/public" });
    expect(robotsCalls).toBe(1);
    expect(run2.robotsCacheHits).toBe(1);

    // Run 3 after the 1h max-age expires: sends If-None-Match and handles 304 Not Modified!
    clock += 31 * 60 * 1000;
    const run3 = client({ robotsCache: run2.exportRobotsCache(), now: () => clock });
    expect(await run3.allowed(`${base}/private/x`)).toBe(false);
    expect(await run3.gapMs(`${base}/public`, "feed")).toBe(200);
    expect(robotsCalls).toBe(2);
    expect(lastIfNoneMatch).toBe('"r1"');
    expect(run3.notModified).toBe(1);
  });

  it("never persists 5xx/429/network errors across runs, while caching 404 allow-all", async () => {
    const errServer = await startServer({ robots: { status: 503 } });
    const ok404Server = await startServer({ robots: { status: 404 } });

    const polite = client();
    expect(await polite.allowed(`${errServer.base}/a`)).toBe(false);
    expect(await polite.allowed(`${ok404Server.base}/a`)).toBe(true);
    const cache = polite.exportRobotsCache();
    expect(cache[errServer.base]).toBeUndefined();
    expect(cache[ok404Server.base]?.status).toBe("allow-all");
  });

  it("clamps Cache-Control max-age to RFC 9309's 24h ceiling and honors no-cache", () => {
    const now = Date.parse("2026-12-17T12:00:00Z");
    expect(robotsTtlMs(new Headers({ "Cache-Control": "max-age=600" }), now)).toBe(600_000);
    expect(robotsTtlMs(new Headers({ "Cache-Control": "max-age=999999" }), now)).toBe(MAX_ROBOTS_TTL_MS);
    expect(robotsTtlMs(new Headers({ "Cache-Control": "no-cache" }), now)).toBe(0);
    expect(robotsTtlMs(new Headers(), now)).toBe(MAX_ROBOTS_TTL_MS);
  });

  it("preloads robots.txt across multiple origins in parallel", async () => {
    const serversList = await Promise.all([1, 2, 3].map(() => startServer({ robots: { status: 200, body: "User-agent: *\nAllow: /\n" } })));
    const polite = client({ concurrency: 6 });
    await polite.preloadRobots(serversList.flatMap((s) => [`${s.base}/1`, `${s.base}/2`]));
    for (const s of serversList) expect(s.paths()).toEqual(["/robots.txt"]);
  });
});
