import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fetchText, hashBody } from "./http";

let server: Server;
let base: string;
let lastHeaders: IncomingHttpHeaders = {};

/** /stream: "MARKER" is split across two writes, then filler keeps coming for seconds. */
const STREAM_PARTS = ["start ", "middle MAR", "KER after"];
const STREAM_FILLER_CHUNKS = 200;
const STREAM_INTERVAL_MS = 20;
const stream = { written: 0, closed: Promise.resolve() };

beforeAll(async () => {
  server = createServer((req, res) => {
    lastHeaders = req.headers;
    if (req.url === "/feed") {
      if (req.headers["if-none-match"] === '"v1"') {
        res.writeHead(304).end();
        return;
      }
      res.writeHead(200, { ETag: '"v1"', "Last-Modified": "Wed, 16 Dec 2026 20:00:00 GMT" }).end("<rss/>");
    } else if (req.url === "/big") {
      res.writeHead(200).end("x".repeat(2000));
    } else if (req.url === "/slow") {
      setTimeout(() => res.writeHead(200).end("late"), 500);
    } else if (req.url === "/stream") {
      res.writeHead(200, { "Content-Type": "text/html" });
      stream.written = 0;
      const chunks = [...STREAM_PARTS, ...Array.from({ length: STREAM_FILLER_CHUNKS }, () => "filler ".repeat(20))];
      const timer = setInterval(() => {
        const chunk = chunks[stream.written];
        if (chunk === undefined) {
          clearInterval(timer);
          res.end();
          return;
        }
        res.write(chunk);
        stream.written++;
      }, STREAM_INTERVAL_MS);
      stream.closed = new Promise((resolve) =>
        res.on("close", () => {
          clearInterval(timer);
          resolve();
        }),
      );
    } else if (req.url === "/declared-large") {
      // Content-Length far above maxBytes, with the stop marker at the very start.
      const body = "HEAD-END " + "x".repeat(10_000 - "HEAD-END ".length);
      res.writeHead(200, { "Content-Length": String(body.length) }).end(body);
    } else if (req.url === "/chunked-big") {
      // No Content-Length: only counting the streamed bytes can catch this.
      res.writeHead(200);
      let sent = 0;
      const timer = setInterval(() => {
        if (sent++ >= 10) {
          clearInterval(timer);
          res.end();
          return;
        }
        res.write("y".repeat(500));
      }, 5);
      res.on("close", () => clearInterval(timer));
    } else if (req.url === "/compressed-br") {
      res.writeHead(200, { "Content-Encoding": "br", "Content-Type": "text/xml" }).end(brotliCompressSync("<rss>brotli</rss>"));
    } else if (req.url === "/compressed-gz") {
      res.writeHead(200, { "Content-Encoding": "gzip", "Content-Type": "text/xml" }).end(gzipSync("<rss>gzip</rss>"));
    } else if (req.url === "/no-etag") {
      res.writeHead(200, { "Content-Type": "text/xml" }).end("<rss><item>stable</item></rss>");
    } else {
      res.writeHead(500).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe("fetchText", () => {
  it("sends the user agent and stores validators", async () => {
    const result = await fetchText(`${base}/feed`, "application/rss+xml", { userAgent: "TestAgent/1.0" });
    expect(lastHeaders["user-agent"]).toBe("TestAgent/1.0");
    expect(result).toEqual({
      status: "ok",
      body: "<rss/>",
      state: { url: `${base}/feed`, etag: '"v1"', lastModified: "Wed, 16 Dec 2026 20:00:00 GMT" },
    });
  });

  it("sends conditional headers for the same URL and reports 304", async () => {
    const previous = { url: `${base}/feed`, etag: '"v1"', lastModified: "Wed, 16 Dec 2026 20:00:00 GMT" };
    const result = await fetchText(`${base}/feed`, "*/*", { userAgent: "T", previous });
    expect(lastHeaders["if-modified-since"]).toBe(previous.lastModified);
    expect(result).toEqual({ status: "not-modified" });
  });

  it("ignores validators saved for a different URL", async () => {
    await fetchText(`${base}/feed`, "*/*", { userAgent: "T", previous: { url: `${base}/old`, etag: '"v1"' } });
    expect(lastHeaders["if-none-match"]).toBeUndefined();
  });

  it("fails on HTTP errors, oversize bodies and timeouts", async () => {
    await expect(fetchText(`${base}/error`, "*/*", { userAgent: "T" })).rejects.toThrow("HTTP 500");
    await expect(fetchText(`${base}/big`, "*/*", { userAgent: "T", maxBytes: 1000 })).rejects.toThrow("too large");
    await expect(fetchText(`${base}/slow`, "*/*", { userAgent: "T", timeoutMs: 50 })).rejects.toThrow();
  });
});

describe("fetchText stopAt", () => {
  it("stops reading a streamed body at the offset stopAt returns, with all text so far", async () => {
    const seen: string[] = [];
    const started = Date.now();
    const result = await fetchText(`${base}/stream`, "text/html", {
      userAgent: "T",
      stopAt: (soFar) => {
        seen.push(soFar);
        const at = soFar.indexOf("MARKER");
        return at < 0 ? undefined : at + "MARKER".length;
      },
    });
    const elapsed = Date.now() - started;

    expect(result).toEqual({ status: "ok", body: "start middle MARKER", state: { url: `${base}/stream` } });
    // Each call sees everything read so far, not just the newest chunk.
    for (let i = 1; i < seen.length; i++) expect(seen[i]!.startsWith(seen[i - 1]!)).toBe(true);
    // The whole stream takes about 4 s; stopping at the marker takes a few chunks.
    expect(elapsed).toBeLessThan(2000);
    await stream.closed;
    expect(stream.written).toBeLessThan(STREAM_PARTS.length + STREAM_FILLER_CHUNKS);
  });

  it("skips the Content-Length size check when stopAt is set", async () => {
    await expect(fetchText(`${base}/declared-large`, "*/*", { userAgent: "T", maxBytes: 1000 })).rejects.toThrow("too large");
    const result = await fetchText(`${base}/declared-large`, "*/*", {
      userAgent: "T",
      maxBytes: 1000,
      stopAt: (soFar) => (soFar.includes("HEAD-END") ? "HEAD-END".length : undefined),
    });
    expect(result).toMatchObject({ status: "ok", body: "HEAD-END" });
  });

  it("still enforces maxBytes on a streamed body, with or without stopAt", async () => {
    await expect(fetchText(`${base}/chunked-big`, "*/*", { userAgent: "T", maxBytes: 1000 })).rejects.toThrow("too large");
    await expect(
      fetchText(`${base}/chunked-big`, "*/*", { userAgent: "T", maxBytes: 1000, stopAt: () => undefined }),
    ).rejects.toThrow("too large");
    const whole = await fetchText(`${base}/chunked-big`, "*/*", { userAgent: "T", maxBytes: 10_000 });
    expect(whole).toMatchObject({ status: "ok", body: "y".repeat(5000) });
  });

  it("advertises Brotli + gzip Accept-Encoding and transparently decodes compressed bodies", async () => {
    const br = await fetchText(`${base}/compressed-br`, "application/xml", { userAgent: "T" });
    expect(lastHeaders["accept-encoding"]).toContain("br");
    expect(lastHeaders["accept-encoding"]).toContain("gzip");
    expect(br).toMatchObject({ status: "ok", body: "<rss>brotli</rss>" });

    const gz = await fetchText(`${base}/compressed-gz`, "application/xml", { userAgent: "T" });
    expect(gz).toMatchObject({ status: "ok", body: "<rss>gzip</rss>" });
  });

  it("detects unchanged bodies via trackContentHash when a server omits ETag/Last-Modified", async () => {
    const stats: { bytes: number; status: number }[] = [];
    const first = await fetchText(`${base}/no-etag`, "application/xml", {
      userAgent: "T",
      trackContentHash: true,
      onResponse: (s) => stats.push(s),
    });
    expect(first.status).toBe("ok");
    if (first.status !== "ok") return;
    expect(first.state.bodyHash).toBe(hashBody("<rss><item>stable</item></rss>"));
    expect(stats[0]).toEqual({ bytes: "<rss><item>stable</item></rss>".length, status: 200 });

    const second = await fetchText(`${base}/no-etag`, "application/xml", {
      userAgent: "T",
      previous: first.state,
      trackContentHash: true,
    });
    expect(second).toEqual({ status: "not-modified" });
  });
});
