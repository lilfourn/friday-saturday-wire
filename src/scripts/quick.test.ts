import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./quick.js", import.meta.url), "utf8");

// Bundled & content-hashed into /_astro/*.js by Astro for immutable caching.
describe("quick.js bundle", () => {
  const [built] = buildSync({ entryPoints: [new URL("./quick.js", import.meta.url).pathname], minify: true, write: false }).outputFiles;
  const shipped = built!.text;

  it("stays under 3 KB and needs no CSP exceptions", () => {
    expect(Buffer.byteLength(shipped)).toBeLessThan(3072);
    expect(shipped).not.toMatch(/\.style\b|setAttribute\(\s*["']on|\beval\(|new Function|innerHTML|unload/);
  });
});

describe("quick.js intent-gated image hydration", () => {
  it("defers hydrating cards 1 and 2 until user interaction or advancing past card 0", () => {
    const makeImg = (src: string, deferred: boolean) => ({
      src: deferred ? "" : src,
      srcset: "",
      fetchPriority: deferred ? "low" : "high",
      dataset: deferred ? { src, srcset: `${src} 1200w` } : {},
    });
    const makeCard = (id: string, idx: number, img: ReturnType<typeof makeImg>) => ({
      dataset: { id, i: String(idx), t: "1000" },
      offsetTop: idx * 800,
      focus: () => {},
      querySelector: (s: string) => (s === "img" ? img : null),
    });

    const img0 = makeImg("https://cdn.test/0.jpg", false);
    const img1 = makeImg("https://cdn.test/1.jpg", true);
    const img2 = makeImg("https://cdn.test/2.jpg", true);
    const cards = [makeCard("c0", 0, img0), makeCard("c1", 1, img1), makeCard("c2", 2, img2)];
    const end = { dataset: {}, offsetTop: 2400, focus: () => {}, querySelector: () => null, before: () => {} };
    const reelListeners = new Map<string, Array<(e?: unknown) => void>>();
    const reel = {
      querySelectorAll: (s: string) => (s === ".card" ? [...cards, end] : []),
      querySelector: () => null,
      scrollTo: () => {},
      addEventListener: (ev: string, fn: (e?: unknown) => void) => {
        reelListeners.set(ev, [...(reelListeners.get(ev) ?? []), fn]);
      },
    };
    const navs = [
      { dataset: { go: "-1" }, disabled: false, addEventListener: () => {} },
      { dataset: { go: "1" }, disabled: false, addEventListener: () => {} },
    ];
    const count = { textContent: "1" };
    const bar = { value: 1 };
    const chip = { hidden: true, querySelector: () => ({ textContent: "" }) };
    const doc = {
      querySelector: (s: string) =>
        ({ "#reel": reel, "#end": end, ".count b": count, ".prog": bar, ".new": chip, ".close": { href: "/" } }[s] ?? null),
      querySelectorAll: (s: string) => (s === "[data-go]" ? navs : []),
      addEventListener: () => {},
    };
    let ioCb: ((entries: Array<{ isIntersecting: boolean; target: unknown }>) => void) | null = null;
    class MockIO {
      constructor(cb: (entries: Array<{ isIntersecting: boolean; target: unknown }>) => void) {
        ioCb = cb;
      }
      observe() {}
    }
    const store = new Map<string, string>();
    const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };

    new Function("document", "IntersectionObserver", "localStorage", "location", "navigator", source)(
      doc,
      MockIO,
      localStorage,
      { href: "https://wire.test/quick/" },
      {},
    );

    // Initial activation of card 0 MUST NOT hydrate off-screen cards 1 & 2!
    ioCb!([{ isIntersecting: true, target: cards[0] }]);
    expect(img1.src).toBe("");
    expect(img2.src).toBe("");

    // First touch gesture immediately warms cards 1 & 2 at low priority.
    for (const fn of reelListeners.get("touchstart") ?? []) fn();
    expect(img1.src).toBe("https://cdn.test/1.jpg");
    expect(img1.srcset).toBe("https://cdn.test/1.jpg 1200w");
    expect(img1.fetchPriority).toBe("low");
    expect(img2.src).toBe("https://cdn.test/2.jpg");
    expect(img2.fetchPriority).toBe("low");
  });
});
