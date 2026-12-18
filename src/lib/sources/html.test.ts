import { describe, expect, it } from "vitest";
import { parseSectionPage } from "./html";

const PAGE_URL = "https://www.example.com/texas-football/";

const MARKUP_PAGE = `<!doctype html>
<html><head><title>Texas Football | Example</title></head>
<body>
<header role="banner"><h2><a href="/texas-football/banner-link-that-is-long-enough">Banner link that is long enough to count</a></h2></header>
<nav><h3><a href="/texas-football/navigation-link-that-is-long-enough">Navigation link that is long enough</a></h3></nav>
<main>
  <article class="card">
    <a href="/texas-football/photo-gallery"><img src="/img/lead.jpg?w=800&amp;h=450" alt=""></a>
    <h3><a href="/texas-football/longhorns-beat-ohio-state#comments">Longhorns beat   Ohio State in
      overtime thriller</a></h3>
    <time datetime="2026-12-15T21:45:00-06:00">Dec 15</time>
  </article>
  <article>
    <h2><a href="https://other.example.org/texas/story">Other host story about the Texas Longhorns</a></h2>
  </article>
  <article>
    <img src="http://insecure.example.com/x.jpg">
    <h2><a href="/texas-football/short">Short</a> <a href="/texas-football/manning-to-return-for-2027-season">Manning to return for 2027 season</a></h2>
  </article>
  <section>
    <h2><a href="/texas-football/sarkisian-press-conference-takeaways">Sarkisian press conference: five takeaways</a></h2>
    <h3><a href="/texas-football/">This link points back to the section page itself</a></h3>
    <a href="/texas-football/recruiting-class-ranks-top-five"><h3>Recruiting class ranks in the top five nationally</h3></a>
    <h3><a href="/texas-football/longhorns-beat-ohio-state">Longhorns beat Ohio State (duplicate link)</a></h3>
    <h3><a href="mailto:tips@example.com">Send us your tips by email right now</a></h3>
  </section>
  <div role="navigation"><h2><a href="/texas-football/role-nav-link-should-be-ignored">Role nav link should be ignored entirely</a></h2></div>
  <aside><h3><a href="/texas-football/aside-trending-story-link">Aside trending story link that is ignored</a></h3></aside>
</main>
<footer><h3><a href="/texas-football/footer-link-long-enough-to-count">Footer link long enough to count</a></h3></footer>
</body></html>`;

describe("parseSectionPage (markup)", () => {
  const items = parseSectionPage(MARKUP_PAGE, PAGE_URL, "Example");

  it("returns article blocks, then h2/h3 headline links, each URL once", () => {
    expect(items).toEqual([
      {
        title: "Longhorns beat Ohio State in overtime thriller",
        url: "https://www.example.com/texas-football/longhorns-beat-ohio-state",
        sourceName: "Example",
        publishedAt: new Date("2026-12-16T03:45:00Z"),
        image: { url: "https://www.example.com/img/lead.jpg?w=800&h=450" },
      },
      {
        title: "Manning to return for 2027 season",
        url: "https://www.example.com/texas-football/manning-to-return-for-2027-season",
        sourceName: "Example",
      },
      {
        title: "Sarkisian press conference: five takeaways",
        url: "https://www.example.com/texas-football/sarkisian-press-conference-takeaways",
        sourceName: "Example",
      },
      {
        title: "Recruiting class ranks in the top five nationally",
        url: "https://www.example.com/texas-football/recruiting-class-ranks-top-five",
        sourceName: "Example",
      },
    ]);
  });

  it("ignores links in nav, header banner, footer, aside and role=navigation", () => {
    const urls = items.map((i) => i.url).join(" ");
    for (const word of ["banner-link", "navigation-link", "role-nav", "aside-trending", "footer-link"]) {
      expect(urls).not.toContain(word);
    }
  });

  it("drops other hosts, short link text, the page's own URL and non-http links", () => {
    const urls = items.map((i) => i.url);
    expect(urls.some((u) => u.includes("other.example.org"))).toBe(false);
    expect(urls).not.toContain("https://www.example.com/texas-football/short");
    expect(urls).not.toContain(PAGE_URL);
    expect(urls.some((u) => u.startsWith("mailto:"))).toBe(false);
  });

  it("returns nothing for a page with no headline links", () => {
    expect(parseSectionPage("<html><body><p>No links here.</p></body></html>", PAGE_URL, "Example")).toEqual([]);
  });

  it("reads data-src when an image has no src, and ignores images outside articles", () => {
    const html = `<main><article><img data-src="https://cdn.example.com/lazy.jpg"><h3><a href="/texas-football/lazy-loaded-image-story">Lazy loaded image story headline</a></h3></article></main>`;
    expect(parseSectionPage(html, PAGE_URL, "Example")).toEqual([
      {
        title: "Lazy loaded image story headline",
        url: "https://www.example.com/texas-football/lazy-loaded-image-story",
        sourceName: "Example",
        image: { url: "https://cdn.example.com/lazy.jpg" },
      },
    ]);
  });
});

const JSON_LD_PAGE = `<!doctype html>
<html><head>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "CollectionPage", "@id": "${PAGE_URL}", "name": "Texas Football" },
    {
      "@type": "ItemList",
      "itemListElement": [
        { "@type": "ListItem", "position": 1, "url": "https://www.example.com/texas-football/itemlist-url-entry", "name": "Texas &amp; Georgia: what to know" },
        { "@type": "ListItem", "position": 2, "item": { "@type": "NewsArticle", "@id": "https://www.example.com/texas-football/itemlist-nested-item", "headline": "Nested item headline" } },
        { "@type": "ListItem", "position": 3, "url": "https://elsewhere.example.net/texas", "name": "Other host in the list" }
      ]
    }
  ]
}
</script>
<script type="application/ld+json">
[{
  "@type": ["NewsArticle"],
  "headline": "Longhorns   land five-star quarterback",
  "mainEntityOfPage": { "@id": "https://www.example.com/texas-football/five-star-qb#top" },
  "datePublished": "2026-12-16T09:30:00-06:00",
  "description": "The Longhorns flipped a top recruit.",
  "image": { "@type": "ImageObject", "url": "https://cdn.example.com/qb.jpg", "width": 1200, "height": 675 }
},
{ "@type": "BlogPosting", "headline": "Insecure image post", "url": "/texas-football/insecure-image-post", "image": "http://cdn.example.com/x.jpg" },
{ "@type": "NewsArticle", "headline": "Duplicate of the list entry", "url": "https://www.example.com/texas-football/itemlist-url-entry" }]
</script>
</head>
<body>
<main><h2><a href="/texas-football/markup-only-headline-link">Markup only headline link, ignored when JSON-LD exists</a></h2></main>
</body></html>`;

describe("parseSectionPage (JSON-LD)", () => {
  it("prefers JSON-LD ItemList and article records, including @graph, over markup", () => {
    expect(parseSectionPage(JSON_LD_PAGE, PAGE_URL, "Example")).toEqual([
      {
        title: "Texas & Georgia: what to know",
        url: "https://www.example.com/texas-football/itemlist-url-entry",
        sourceName: "Example",
      },
      {
        title: "Nested item headline",
        url: "https://www.example.com/texas-football/itemlist-nested-item",
        sourceName: "Example",
      },
      {
        title: "Longhorns land five-star quarterback",
        url: "https://www.example.com/texas-football/five-star-qb",
        sourceName: "Example",
        publishedAt: new Date("2026-12-16T15:30:00Z"),
        snippet: "The Longhorns flipped a top recruit.",
        image: { url: "https://cdn.example.com/qb.jpg", width: 1200, height: 675 },
      },
      {
        title: "Insecure image post",
        url: "https://www.example.com/texas-football/insecure-image-post",
        sourceName: "Example",
      },
    ]);
  });

  it("falls back to markup when JSON-LD has no article or list records, or is malformed", () => {
    const body = `<main><h2><a href="/texas-football/markup-fallback-headline">Markup fallback headline link here</a></h2></main>`;
    const expected = [
      {
        title: "Markup fallback headline link here",
        url: "https://www.example.com/texas-football/markup-fallback-headline",
        sourceName: "Example",
      },
    ];
    const organization = `<script type="application/ld+json">{"@type":"Organization","name":"Example","url":"https://www.example.com/"}</script>`;
    const malformed = `<script type="application/ld+json">{"@type":"NewsArticle","headline":</script>`;
    expect(parseSectionPage(`<html><head>${organization}</head><body>${body}</body></html>`, PAGE_URL, "Example")).toEqual(expected);
    expect(parseSectionPage(`<html><head>${malformed}</head><body>${body}</body></html>`, PAGE_URL, "Example")).toEqual(expected);
  });

  it("falls back to markup when every JSON-LD article points to another host", () => {
    const html = `<html><head><script type="application/ld+json">{"@type":"NewsArticle","headline":"Elsewhere","url":"https://other.example.org/a"}</script></head>
<body><h3><a href="/texas-football/same-host-markup-headline">Same host markup headline link</a></h3></body></html>`;
    expect(parseSectionPage(html, PAGE_URL, "Example").map((i) => i.url)).toEqual([
      "https://www.example.com/texas-football/same-host-markup-headline",
    ]);
  });
});
