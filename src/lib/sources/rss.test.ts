import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Feed, Source } from "../types";
import { PoliteClient } from "./polite";
import { cutAfterItems, fetchRss, parseRss, pickImage } from "./rss";

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/"
  xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
  <title>KXAN Sports</title>
  <item>
    <title>Westlake&#039;s season ends in state semifinals - KXAN Austin</title>
    <link>https://www.kxan.com/sports/westlake-semis/?utm_source=rss</link>
    <pubDate>Sat, 12 Dec 2026 05:17:42 +0000</pubDate>
    <description><![CDATA[<p>Westlake fell to C.E. King 35-28. The Chaps finish 13-2.</p>]]></description>
    <content:encoded><![CDATA[<p>Full article text that must never be displayed.</p>]]></content:encoded>
    <enclosure url="https://www.kxan.com/wp-content/uploads/westlake.jpg?w=900" type="image/jpeg" length="1234"/>
  </item>
  <item>
    <title><![CDATA[Texas &amp; Georgia: what to know]]></title>
    <guid isPermaLink="true">https://www.kvue.com/article/sports/texas-georgia</guid>
    <dc:date>2026-12-05T20:24:38Z</dc:date>
    <description>&lt;img src="https://cdn.example.com/pixel.gif" width="1" height="1"&gt;&lt;img src="https://cdn.example.com/lead.jpg?a=1&amp;amp;b=2" width="640" height="360"&gt;Kickoff is at 3 p.m. Bring water.</description>
  </item>
  <item>
    <title>Missing link is skipped</title>
  </item>
  <item>
    <title>Media group image</title>
    <link>https://example.com/m</link>
    <media:group>
      <media:content url="https://example.com/video.mp4" type="video/mp4"/>
      <media:content url="https://example.com/small.jpg" medium="image" width="200" height="120"/>
      <media:content url="https://example.com/big.jpg" medium="image" width="1200" height="800"/>
      <media:content url="https://example.com/mid.jpg" medium="image" width="600" height="400"/>
    </media:group>
  </item>
</channel>
</rss>`;

const ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Burnt Orange Nation</title>
  <entry>
    <title type="html"><![CDATA[2027 Texas football schedule announced]]></title>
    <link rel="alternate" type="text/html" href="https://www.burntorangenation.com/texas-football/2027-schedule"/>
    <updated>2026-12-16T15:00:00-05:00</updated>
    <published>2026-12-16T14:41:35-05:00</published>
    <summary type="html"><![CDATA[With the College Football Playoff still ahead, the SEC released the 2027 slate. More inside.]]></summary>
    <content type="html"><![CDATA[<figure><img src="http://insecure.example.com/a.jpg"><img src="https://platform.example.com/b.jpg?quality=90&#038;strip=all"/></figure><p>Body</p>]]></content>
  </entry>
  <entry>
    <title>Relative link, updated only</title>
    <link href="/texas/relative"/>
    <updated>2026-12-15T10:00:00Z</updated>
  </entry>
</feed>`;

const YOUTUBE = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <title>Channel</title>
  <entry>
    <title>Postgame press conference</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=abc123"/>
    <published>2026-12-06T03:00:00+00:00</published>
    <media:group>
      <media:title>Postgame press conference</media:title>
      <media:content url="https://www.youtube.com/v/abc123?version=3" type="application/x-shockwave-flash" width="640" height="390"/>
      <media:thumbnail url="https://i2.ytimg.com/vi/abc123/hqdefault.jpg" width="480" height="360"/>
      <media:description>Coach talks after the game. Full transcript below.</media:description>
    </media:group>
  </entry>
</feed>`;

describe("parseRss (RSS 2.0)", () => {
  const entries = parseRss(RSS, "https://www.kxan.com/sports/", "KXAN");

  it("keeps titles as written, decoding entities only", () => {
    expect(entries.map((e) => e.title)).toEqual([
      "Westlake's season ends in state semifinals - KXAN Austin",
      "Texas & Georgia: what to know",
      "Media group image",
    ]);
  });

  it("uses link, falling back to a permalink guid", () => {
    expect(entries[0]!.url).toBe("https://www.kxan.com/sports/westlake-semis/?utm_source=rss");
    expect(entries[1]!.url).toBe("https://www.kvue.com/article/sports/texas-georgia");
  });

  it("reads pubDate and dc:date", () => {
    expect(entries[0]!.publishedAt?.toISOString()).toBe("2026-12-12T05:17:42.000Z");
    expect(entries[1]!.publishedAt?.toISOString()).toBe("2026-12-05T20:24:38.000Z");
  });

  it("tags every item with the source name", () => {
    expect(new Set(entries.map((e) => e.sourceName))).toEqual(new Set(["KXAN"]));
  });

  it("takes the description for the snippet, never content:encoded", () => {
    expect(entries[0]!.snippet).toContain("Westlake fell to C.E. King");
    const displayed = entries.map(({ material: _material, ...shown }) => shown);
    expect(JSON.stringify(displayed)).not.toContain("must never be displayed");
  });

  it("keeps the raw description and content:encoded only as summarizer material", () => {
    expect(entries[0]!.material).toEqual({
      description: "<p>Westlake fell to C.E. King 35-28. The Chaps finish 13-2.</p>",
      feedContent: "<p>Full article text that must never be displayed.</p>",
    });
    expect(entries[1]!.material).toEqual({ description: entries[1]!.snippet });
    expect(entries[2]!.material).toBeUndefined();
  });

  it("finds images in enclosures, description HTML and media groups", () => {
    expect(entries[0]!.image).toEqual({ url: "https://www.kxan.com/wp-content/uploads/westlake.jpg?w=900" });
    expect(entries[1]!.image).toEqual({ url: "https://cdn.example.com/lead.jpg?a=1&b=2", width: 640, height: 360 });
    expect(entries[2]!.image).toEqual({ url: "https://example.com/mid.jpg", width: 600, height: 400 });
  });
});

describe("parseRss (Atom)", () => {
  const entries = parseRss(ATOM, "https://www.burntorangenation.com", "Burnt Orange Nation");

  it("prefers published over updated and resolves nothing it does not need to", () => {
    expect(entries[0]!.publishedAt?.toISOString()).toBe("2026-12-16T19:41:35.000Z");
    expect(entries[0]!.url).toBe("https://www.burntorangenation.com/texas-football/2027-schedule");
  });

  it("falls back to updated and keeps relative links for later resolution", () => {
    expect(entries[1]!.publishedAt?.toISOString()).toBe("2026-12-15T10:00:00.000Z");
    expect(entries[1]!.url).toBe("/texas/relative");
    expect(entries[1]!.snippet).toBeUndefined();
  });

  it("uses the summary and skips non-https images", () => {
    expect(entries[0]!.snippet).toContain("With the College Football Playoff");
    expect(entries[0]!.image).toEqual({ url: "https://platform.example.com/b.jpg?quality=90&strip=all" });
  });

  it("puts <content> in material.feedContent and <summary> in the snippet and material.description", () => {
    const summary = "With the College Football Playoff still ahead, the SEC released the 2027 slate. More inside.";
    expect(entries[0]!.snippet).toBe(summary);
    expect(entries[0]!.material).toEqual({
      description: summary,
      feedContent:
        '<figure><img src="http://insecure.example.com/a.jpg"><img src="https://platform.example.com/b.jpg?quality=90&#038;strip=all"/></figure><p>Body</p>',
    });
    expect(entries[0]!.snippet).not.toContain("Body");
    expect(entries[1]!.material).toBeUndefined();
  });
});

describe("parseRss (YouTube)", () => {
  it("uses media:group thumbnail and description", () => {
    const [entry] = parseRss(YOUTUBE, "https://www.youtube.com", "Channel");
    expect(entry!.url).toBe("https://www.youtube.com/watch?v=abc123");
    expect(entry!.snippet).toBe("Coach talks after the game. Full transcript below.");
    expect(entry!.image).toEqual({ url: "https://i2.ytimg.com/vi/abc123/hqdefault.jpg", width: 480, height: 360 });
  });
});

describe("parseRss errors", () => {
  it("rejects documents that are not feeds", () => {
    expect(() => parseRss("<html><body>Not a feed</body></html>", "https://example.com", "X")).toThrow(/Not an RSS or Atom/);
  });
});

describe("pickImage", () => {
  it("prefers the smallest image at least 400px wide, then unsized, then the largest", () => {
    expect(pickImage([{ url: "https://a/1", width: 1200 }, { url: "https://a/2", width: 480 }])?.url).toBe("https://a/2");
    expect(pickImage([{ url: "https://a/1", width: 120 }, { url: "https://a/2" }])?.url).toBe("https://a/2");
    expect(pickImage([{ url: "https://a/1", width: 120 }, { url: "https://a/2", width: 300 }])?.url).toBe("https://a/2");
    expect(pickImage([])).toBeUndefined();
  });
});

const KXAN = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
  <title>High School Sports & More | KXAN Austin</title>
  <link>https://www.kxan.com/sports/high-school-sports/</link>
  <item>
    <title>Westlake vs. Lake Travis: Q&A with the coaches</title>
    <link>https://www.kxan.com/sports/high-school/westlake-lake-travis-q-a/?ipid=rss&utm_source=feed</link>
    <pubDate>Fri, 11 Dec 2026 23:00:00 +0000</pubDate>
    <description><![CDATA[<p>Q&A recap &amp; notes from both sidelines.</p>]]></description>
  </item>
</channel>
</rss>`;

const YAHOO = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>Yahoo Sports - Texas Longhorns</title>
  <link>https://sports.yahoo.com/college-football/teams/texas/</link>
  <item>
    <title>Texas edges Ohio State in CFP opener</title>
    <link>https://sports.yahoo.com/article/texas-edges-ohio-state-123.html</link>
    <source url="https://www.sbnation.com/">SB Nation</source>
  </item>
  <item>
    <title>No source element on this one</title>
    <link>https://sports.yahoo.com/article/no-source-456.html</link>
  </item>
  <item>
    <title>Source with an entity</title>
    <link>https://sports.yahoo.com/article/si-789.html</link>
    <source url="https://www.si.com/">Sports Illustrated &amp; More</source>
  </item>
</channel>
</rss>`;

const PODCAST = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
<channel>
  <title>Longhorn Pod</title>
  <link>https://pod.example.com/</link>
  <item>
    <title>Ep 1: link repeats the channel</title>
    <link>https://pod.example.com/</link>
    <guid isPermaLink="false">pod-ep-1</guid>
    <enclosure url="https://cdn.pod.example.com/ep1.mp3?token=a&amp;b=c" type="audio/mpeg" length="123"/>
  </item>
  <item>
    <title>Ep 2: no link, opaque guid, cover art first</title>
    <guid>c1b2a3-0000-uuid</guid>
    <enclosure url="https://cdn.pod.example.com/cover.jpg" type="image/jpeg" length="1"/>
    <enclosure url="https://cdn.pod.example.com/ep2.mp3" type="audio/mpeg" length="456"/>
  </item>
  <item>
    <title>Ep 3: has its own page</title>
    <link>https://pod.example.com/episodes/3</link>
    <enclosure url="https://cdn.pod.example.com/ep3.mp3" type="audio/mpeg" length="1"/>
  </item>
  <item>
    <title>Ep 4: image enclosure only</title>
    <link>https://pod.example.com/</link>
    <enclosure url="https://cdn.pod.example.com/ep4.jpg" type="image/jpeg" length="1"/>
  </item>
  <item>
    <title>Ep 5: permalink guid</title>
    <link>https://pod.example.com/</link>
    <guid>https://pod.example.com/episodes/5</guid>
    <enclosure url="https://cdn.pod.example.com/ep5.mp3" type="audio/mpeg" length="1"/>
  </item>
</channel>
</rss>`;

const RDF = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/">
<channel rdf:about="https://rdf.example.com/"><title>RDF</title><link>https://rdf.example.com/</link></channel>
<item rdf:about="https://rdf.example.com/1"><title>One</title><link>https://rdf.example.com/1</link></item>
<item rdf:about="https://rdf.example.com/2"><title>Two</title><link>https://rdf.example.com/2</link></item>
<item rdf:about="https://rdf.example.com/3"><title>Three</title><link>https://rdf.example.com/3</link></item>
</rdf:RDF>`;

function episode(n: number): string {
  return `<item><title>Episode ${n}</title><link>https://pod.example.com/</link><guid isPermaLink="false">ep-${n}</guid><enclosure url="https://cdn.pod.example.com/ep-${n}.mp3" type="audio/mpeg" length="1"/></item>\n`;
}

const PODCAST_HEAD = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>Pod</title><link>https://pod.example.com/</link>\n`;

describe("rss feed quirks", () => {
  describe("malformed XML", () => {
    it("parses a KXAN feed with raw ampersands in the channel, title and link", () => {
      const [item, ...rest] = parseRss(KXAN, "https://www.kxan.com/", "KXAN");
      expect(rest).toEqual([]);
      expect(item).toMatchObject({
        title: "Westlake vs. Lake Travis: Q&A with the coaches",
        url: "https://www.kxan.com/sports/high-school/westlake-lake-travis-q-a/?ipid=rss&utm_source=feed",
        sourceName: "KXAN",
        // CDATA is not escaped: the snippet is the publisher's HTML as written.
        snippet: "<p>Q&A recap &amp; notes from both sidelines.</p>",
      });
      expect(item!.publishedAt?.toISOString()).toBe("2026-12-11T23:00:00.000Z");
    });
  });

  describe("cutAfterItems", () => {
    const feed = PODCAST_HEAD + [1, 2, 3, 4].map(episode).join("") + "</channel></rss>";

    it("cuts after the n-th item and closes the document for every prefix a stream can deliver", () => {
      const secondEnd = feed.indexOf("</item>", feed.indexOf("</item>") + 1) + "</item>".length;
      const expected = `${feed.slice(0, secondEnd)}</channel></rss>`;
      for (let length = 0; length <= feed.length; length++) {
        expect(cutAfterItems(feed.slice(0, length), 2)).toBe(length < secondEnd ? undefined : expected);
      }
      expect(parseRss(expected, "https://pod.example.com/", "Pod").map((i) => i.title)).toEqual(["Episode 1", "Episode 2"]);
    });

    it("closes Atom with </feed> and RDF with </rdf:RDF>", () => {
      const atom = cutAfterItems(ATOM, 1)!;
      expect(atom.endsWith("</entry></feed>")).toBe(true);
      expect(parseRss(atom, "https://www.burntorangenation.com", "BON").map((i) => i.title)).toEqual([
        "2027 Texas football schedule announced",
      ]);
      const rdf = cutAfterItems(RDF, 2)!;
      expect(rdf.endsWith("</item></rdf:RDF>")).toBe(true);
      expect(parseRss(rdf, "https://rdf.example.com/", "RDF").map((i) => i.url)).toEqual([
        "https://rdf.example.com/1",
        "https://rdf.example.com/2",
      ]);
    });

    it("waits when the text holds fewer than n items", () => {
      expect(cutAfterItems(ATOM, 3)).toBeUndefined();
      expect(cutAfterItems(PODCAST_HEAD, 1)).toBeUndefined();
    });
  });

  describe("parseRss options", () => {
    it("uses each item's <source> as the publisher only when itemSource is set", () => {
      expect(parseRss(YAHOO, "https://sports.yahoo.com/", "Yahoo Sports", { itemSource: true }).map((i) => i.sourceName)).toEqual([
        "SB Nation",
        "Yahoo Sports",
        "Sports Illustrated & More",
      ]);
      expect(new Set(parseRss(YAHOO, "https://sports.yahoo.com/", "Yahoo Sports").map((i) => i.sourceName))).toEqual(
        new Set(["Yahoo Sports"]),
      );
    });

    it("links podcast episodes to the audio when the link is the channel's or missing", () => {
      const items = parseRss(PODCAST, "https://pod.example.com/", "Longhorn Pod");
      expect(items.map((i) => [i.title, i.url])).toEqual([
        ["Ep 1: link repeats the channel", "https://cdn.pod.example.com/ep1.mp3?token=a&b=c"],
        ["Ep 2: no link, opaque guid, cover art first", "https://cdn.pod.example.com/ep2.mp3"],
        ["Ep 3: has its own page", "https://pod.example.com/episodes/3"],
        ["Ep 5: permalink guid", "https://pod.example.com/episodes/5"],
      ]);
      // The cover art is the image, never the link.
      expect(items[1]!.image).toEqual({ url: "https://cdn.pod.example.com/cover.jpg" });
    });

    it("ignores trailing-slash differences when stripping repeated channel links", () => {
      const feed = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Pod</title><link>https://pod.example.com</link>
  <item><title>Ep 1</title><link>https://pod.example.com/</link><guid isPermaLink="false">ep-1</guid>
    <enclosure url="https://cdn.pod.example.com/ep1.mp3" type="audio/mpeg" length="1"/></item>
  <item><title>Ep 2</title><link>https://pod.example.com</link><guid isPermaLink="false">ep-2</guid>
    <enclosure url="https://cdn.pod.example.com/ep2.mp3" type="audio/mpeg" length="1"/></item>
</channel></rss>`;
      expect(parseRss(feed, "https://pod.example.com/", "Pod").map((i) => i.url)).toEqual([
        "https://cdn.pod.example.com/ep1.mp3",
        "https://cdn.pod.example.com/ep2.mp3",
      ]);
    });

    it("does not let one show-page link on every episode collapse them into one story (On Second Thought, The Stampede)", () => {
      const feed = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>On Second Thought</title><link>https://www.hookem.com/</link>
  <item><title>Ep A</title><link>https://www.statesman.com/project/podcasts/on-second-thought/</link><guid isPermaLink="false">a</guid>
    <enclosure url="https://cdn.example.com/a.mp3" type="audio/mpeg" length="1"/></item>
  <item><title>Ep B</title><link>https://www.statesman.com/project/podcasts/on-second-thought/</link><guid isPermaLink="false">b</guid>
    <enclosure url="https://cdn.example.com/b.mp3" type="audio/mpeg" length="1"/></item>
  <item><title>Ep C has its own page</title><link>https://www.statesman.com/podcasts/c</link>
    <enclosure url="https://cdn.example.com/c.mp3" type="audio/mpeg" length="1"/></item>
</channel></rss>`;
      expect(parseRss(feed, "https://www.hookem.com/", "OST").map((i) => i.url)).toEqual([
        "https://cdn.example.com/a.mp3",
        "https://cdn.example.com/b.mp3",
        "https://www.statesman.com/podcasts/c",
      ]);
      // With nothing better to link to, a shared link is still kept.
      const articles = `<?xml version="1.0"?><rss version="2.0"><channel><title>X</title><link>https://x.example.com/</link>
  <item><title>One</title><link>https://x.example.com/live</link></item>
  <item><title>Two</title><link>https://x.example.com/live</link></item>
</channel></rss>`;
      expect(parseRss(articles, "https://x.example.com/", "X").map((i) => i.url)).toEqual(["https://x.example.com/live", "https://x.example.com/live"]);
    });

    it("takes a podcast episode's itunes:summary when it has no description (Westlake Nation Podcast)", () => {
      const feed = `<?xml version="1.0"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel>
  <title>The Westlake Nation Podcast</title><link><![CDATA[westlakechaps.com]]></link>
  <item>
    <title><![CDATA[Our Turn with Patton Jones]]></title>
    <itunes:summary><![CDATA[<p>Westlake&#39;s senior quarterback joins our Chap of the Week podcast.</p>]]></itunes:summary>
    <enclosure length="1" type="audio/mpeg" url="https://ice42.securenetsystems.net/media/WLATX/ondemand/Our-Turn.mp3"/>
    <pubDate>Thu, 10 Dec 2026 19:05:07 GMT</pubDate>
  </item>
  <item>
    <title>Both</title>
    <description>The description wins.</description>
    <itunes:summary>Not this.</itunes:summary>
    <enclosure length="1" type="audio/mpeg" url="https://ice42.securenetsystems.net/media/WLATX/ondemand/Both.mp3"/>
  </item>
</channel></rss>`;
      const [summaryOnly, both] = parseRss(feed, "https://westlakechaps.com/", "Westlake Nation");
      expect(summaryOnly!.snippet).toBe("<p>Westlake&#39;s senior quarterback joins our Chap of the Week podcast.</p>");
      expect(summaryOnly!.material).toEqual({ description: summaryOnly!.snippet });
      expect(both!.snippet).toBe("The description wins.");
    });

    it("keeps the first maxItems usable items", () => {
      expect(parseRss(PODCAST, "https://pod.example.com/", "Pod", { maxItems: 2 }).map((i) => i.title)).toEqual([
        "Ep 1: link repeats the channel",
        "Ep 2: no link, opaque guid, cover art first",
      ]);
      expect(parseRss(RSS, "https://www.kxan.com/sports/", "KXAN", { maxItems: 3 }).map((i) => i.title)).toEqual([
        "Westlake's season ends in state semifinals - KXAN Austin",
        "Texas & Georgia: what to know",
        "Media group image",
      ]);
    });
  });

  describe("fetchRss", () => {
    const STREAM_ITEMS = 400;
    const stream = { written: 0, closed: Promise.resolve() };
    let server: Server;
    let base: string;

    function rssFeed(path: string, source: Source): Feed {
      return {
        id: "test-rss",
        name: "Test Pod",
        url: `${base}${path}`,
        homepage: "https://pod.example.com/",
        source,
        kind: "podcast",
        topics: ["texas-football"],
        needsFilter: false,
        scope: "team",
        hasImages: false,
        weight: 0.5,
        termsNote: "test fixture",
        termsCheckedAt: "2026-12-16",
      };
    }

    beforeAll(async () => {
      server = createServer((req, res) => {
        if (req.url === "/podcast.xml") {
          const chunks = [PODCAST_HEAD, ...Array.from({ length: STREAM_ITEMS }, (_, i) => episode(i + 1)), "</channel></rss>"];
          stream.written = 0;
          res.writeHead(200, { "Content-Type": "application/rss+xml" });
          const timer = setInterval(() => {
            const chunk = chunks[stream.written];
            if (chunk === undefined) {
              clearInterval(timer);
              res.end();
              return;
            }
            res.write(chunk);
            stream.written++;
          }, 10);
          stream.closed = new Promise((resolve) =>
            res.on("close", () => {
              clearInterval(timer);
              resolve();
            }),
          );
        } else if (req.url === "/yahoo.xml") {
          res.writeHead(200, { "Content-Type": "application/rss+xml" }).end(YAHOO);
        } else {
          res.writeHead(404).end();
        }
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(() => {
      server.closeAllConnections();
      server.close();
    });

    const client = () => new PoliteClient({ userAgent: "TestBot/1.0", feedGapMs: 0, crawlGapMs: 0 });

    it("stops reading a long feed after maxItems and returns only those", async () => {
      const started = Date.now();
      const result = await fetchRss(rssFeed("/podcast.xml", { kind: "rss", maxItems: 2 }), { client: client() });
      expect(Date.now() - started).toBeLessThan(2500);
      expect(result.status === "ok" && result.items.map((i) => [i.title, i.url])).toEqual([
        ["Episode 1", "https://cdn.pod.example.com/ep-1.mp3"],
        ["Episode 2", "https://cdn.pod.example.com/ep-2.mp3"],
      ]);
      await stream.closed;
      expect(stream.written).toBeLessThan(STREAM_ITEMS);
    });

    it("passes itemSource through to the parser", async () => {
      const result = await fetchRss(rssFeed("/yahoo.xml", { kind: "rss", itemSource: true }), { client: client() });
      expect(result.status === "ok" && result.items.map((i) => i.sourceName)).toEqual([
        "SB Nation",
        "Test Pod",
        "Sports Illustrated & More",
      ]);
    });

    it("produces a deterministic bodyHash across runs for truncated podcast feeds", async () => {
      const feed = rssFeed("/podcast.xml", { kind: "rss", maxItems: 2 });
      const first = await fetchRss(feed, { client: client(), trackContentHash: true });
      expect(first.status).toBe("ok");
      if (first.status !== "ok") return;
      expect(first.state.bodyHash).toBeTruthy();
      const second = await fetchRss(feed, { client: client(), previous: first.state, trackContentHash: true });
      expect(second).toEqual({ status: "not-modified" });
    });
  });
});
