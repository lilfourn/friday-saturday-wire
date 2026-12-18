import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { articleId, canonicalizeUrl, httpsUrl } from "./url";

describe("canonicalizeUrl", () => {
  it("strips tracking parameters and fragments but keeps real parameters", () => {
    expect(
      canonicalizeUrl("https://Example.com/story?id=7&utm_source=x&utm_medium=rss&fbclid=abc&gclid=def#comments"),
    ).toBe("https://example.com/story?id=7");
  });

  it("drops the query entirely when only tracking parameters were present", () => {
    expect(canonicalizeUrl("https://example.com/a?utm_campaign=feed")).toBe("https://example.com/a");
  });

  it("leaves untouched queries byte-for-byte as written", () => {
    expect(canonicalizeUrl("https://example.com/watch?v=a%20b&q=x+y")).toBe("https://example.com/watch?v=a%20b&q=x+y");
  });

  it("strips percent-encoded tracking parameters too", () => {
    expect(canonicalizeUrl("https://example.com/story?id=7&%75tm_source=rss")).toBe("https://example.com/story?id=7");
  });

  it("resolves relative links against the feed base", () => {
    expect(canonicalizeUrl("/sports/story-1/", "https://www.kxan.com/sports/")).toBe(
      "https://www.kxan.com/sports/story-1/",
    );
  });

  it("rejects non-http schemes and junk", () => {
    expect(canonicalizeUrl("javascript:alert(1)")).toBeNull();
    expect(canonicalizeUrl("mailto:a@example.com")).toBeNull();
    expect(canonicalizeUrl("not a url")).toBeNull();
  });

  it("drops a bare trailing #", () => {
    expect(canonicalizeUrl("https://example.com/#")).toBe("https://example.com/");
    expect(canonicalizeUrl("https://example.com/story#")).toBe("https://example.com/story");
  });

  it("is idempotent", () => {
    const param = fc.constantFrom("id", "page", "utm_source", "utm_x", "fbclid", "gclid", "ref", "v");
    const url = fc
      .record({
        path: fc.array(fc.stringMatching(/^[a-z0-9-]{1,8}$/), { maxLength: 4 }),
        query: fc.array(fc.tuple(param, fc.string({ maxLength: 6 })), { maxLength: 5 }),
        hash: fc.option(fc.string({ maxLength: 5 })),
      })
      .map(({ path, query, hash }) => {
        const u = new URL(`https://example.com/${path.join("/")}`);
        for (const [k, v] of query) u.searchParams.append(k, v);
        if (hash !== null) u.hash = hash;
        return u.toString();
      });
    fc.assert(
      fc.property(url, (raw) => {
        const once = canonicalizeUrl(raw);
        expect(once).not.toBeNull();
        expect(canonicalizeUrl(once!)).toBe(once);
        expect(once).not.toMatch(/[?&](utm_|fbclid|gclid)|#/);
      }),
    );
  });
});

describe("httpsUrl", () => {
  it("accepts only https", () => {
    expect(httpsUrl("https://cdn.example.com/a.jpg")).toBe("https://cdn.example.com/a.jpg");
    expect(httpsUrl("http://cdn.example.com/a.jpg")).toBeNull();
    expect(httpsUrl("data:image/png;base64,AAAA")).toBeNull();
  });
});

describe("articleId", () => {
  it("is stable and differs per URL", () => {
    expect(articleId("https://example.com/a")).toBe(articleId("https://example.com/a"));
    expect(articleId("https://example.com/a")).not.toBe(articleId("https://example.com/b"));
    expect(articleId("https://example.com/a")).toMatch(/^[0-9a-f]{16}$/);
  });
});
