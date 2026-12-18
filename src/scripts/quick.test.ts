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

describe("quick.js image hydration, post-LCP warming, and pre-decode", () => {
  type MockImg = {
    src: string;
    srcset: string;
    fetchPriority: string;
    complete: boolean;
    dataset: Record<string, string>;
    decoded: number;
    priorityAtSrc: string | null;
    listeners: Map<string, Array<() => void>>;
    addEventListener: (ev: string, fn: () => void) => void;
    fire: (ev: string) => void;
    decode: () => Promise<void>;
  };

  function makeImg(url: string, deferred: boolean, complete = false): MockImg {
    let _src = deferred ? "" : url;
    const listeners = new Map<string, Array<() => void>>();
    const img: MockImg = {
      get src() {
        return _src;
      },
      set src(v: string) {
        if (img.priorityAtSrc === null && v) img.priorityAtSrc = img.fetchPriority;
        _src = v;
      },
      srcset: "",
      fetchPriority: deferred ? "low" : "high",
      complete,
      dataset: deferred ? { src: url, srcset: `${url} 1200w` } : {},
      decoded: 0,
      priorityAtSrc: null,
      listeners,
      addEventListener(ev: string, fn: () => void) {
        listeners.set(ev, [...(listeners.get(ev) ?? []), fn]);
      },
      fire(ev: string) {
        if (ev === "load") img.complete = true;
        for (const fn of listeners.get(ev) ?? []) fn();
      },
      decode() {
        img.decoded++;
        return Promise.resolve();
      },
    };
    return img;
  }

  function makeCard(id: string, idx: number, img: MockImg | null) {
    return {
      id: `s-${id}`,
      dataset: { id, i: String(idx), t: "1000" } as Record<string, string>,
      offsetTop: idx * 800,
      focus: () => {},
      querySelector: (s: string) => (s === "img" ? img : null),
    };
  }

  function bootQuick(cards: ReturnType<typeof makeCard>[], hash = "", prerendering = false) {
    const end = {
      id: "end",
      dataset: {} as Record<string, string>,
      offsetTop: cards.length * 800,
      focus: () => {},
      querySelector: () => null,
      before: () => {},
    };
    const reelListeners = new Map<string, Array<(e?: unknown) => void>>();
    const docListeners = new Map<string, Array<() => void>>();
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
      getElementById: (id: string) => cards.find((c) => c.id === id) ?? null,
      prerendering,
      addEventListener: (ev: string, fn: () => void) => {
        docListeners.set(ev, [...new Set([...(docListeners.get(ev) ?? []), fn])]);
      },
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

    new Function("document", "IntersectionObserver", "localStorage", "location", source)(
      doc,
      MockIO,
      localStorage,
      { href: `https://wire.test/quick/${hash}`, hash },
    );
    const activate = () => {
      doc.prerendering = false;
      for (const fn of docListeners.get("prerenderingchange") ?? []) fn();
    };
    return { ioCb: ioCb!, reelListeners, store, activate };
  }

  it("never competes with card 0 LCP while loading, then warms and decodes the next 4 photo cards (skipping text-only cards) once card 0 loads", () => {
    const img0 = makeImg("https://cdn.test/0.jpg", false, false);
    const img1 = makeImg("https://cdn.test/1.jpg", true);
    const img3 = makeImg("https://cdn.test/3.jpg", true);
    const img4 = makeImg("https://cdn.test/4.jpg", true);
    const img6 = makeImg("https://cdn.test/6.jpg", true);
    const img7 = makeImg("https://cdn.test/7.jpg", true);
    const cards = [
      makeCard("c0", 0, img0),
      makeCard("c1", 1, img1),
      makeCard("c2", 2, null), // text-only card--type
      makeCard("c3", 3, img3),
      makeCard("c4", 4, img4),
      makeCard("c5", 5, null), // text-only card--type
      makeCard("c6", 6, img6),
      makeCard("c7", 7, img7),
    ];
    const { ioCb } = bootQuick(cards);

    // Initial activation of card 0 while img0 is still loading MUST NOT hydrate cards 1+.
    ioCb([{ isIntersecting: true, target: cards[0] }]);
    expect(img1.src).toBe("");
    expect(img3.src).toBe("");
    expect(cards[0]!.dataset.near).toBe("");
    expect(cards[1]!.dataset.near).toBe("");
    expect(cards[2]!.dataset.near).toBeUndefined();

    // Once card 0 finishes loading, the next 4 PHOTO cards (1, 3, 4, 6) warm + decode immediately.
    img0.fire("load");
    expect(img1.src).toBe("https://cdn.test/1.jpg");
    expect(img1.srcset).toBe("https://cdn.test/1.jpg 1200w");
    expect(img1.priorityAtSrc).toBe("high");
    expect(img1.decoded).toBeGreaterThanOrEqual(1);
    expect(img3.src).toBe("https://cdn.test/3.jpg");
    expect(img3.priorityAtSrc).toBe("low");
    expect(img4.src).toBe("https://cdn.test/4.jpg");
    expect(img6.src).toBe("https://cdn.test/6.jpg");
    // 5th photo card (card 7) stays deferred until advancing.
    expect(img7.src).toBe("");
  });

  it("warms immediately when card 0 is text-only (e.g. podcast lead) or on touch gesture, and hydrates #s-<id> hash targets synchronously at boot", () => {
    const img1 = makeImg("https://cdn.test/1.jpg", true);
    const img2 = makeImg("https://cdn.test/2.jpg", true);
    const cards = [makeCard("c0", 0, null), makeCard("c1", 1, img1), makeCard("c2", 2, img2)];
    const { ioCb } = bootQuick(cards);

    // Text-only card 0 has no LCP photo to protect, so cards 1 & 2 warm right away.
    ioCb([{ isIntersecting: true, target: cards[0] }]);
    expect(img1.src).toBe("https://cdn.test/1.jpg");
    expect(img1.priorityAtSrc).toBe("high");
    expect(img2.src).toBe("https://cdn.test/2.jpg");
    expect(img2.priorityAtSrc).toBe("low");

    // Deep-linked story ring (#s-c2) hydrates target card synchronously before IO even fires.
    const hImg0 = makeImg("https://cdn.test/0.jpg", false, false);
    const hImg1 = makeImg("https://cdn.test/1.jpg", true);
    const hImg2 = makeImg("https://cdn.test/2.jpg", true);
    const hCards = [makeCard("c0", 0, hImg0), makeCard("c1", 1, hImg1), makeCard("c2", 2, hImg2)];
    const { ioCb: hIo } = bootQuick(hCards, "#s-c2");
    expect(hImg2.src).toBe("https://cdn.test/2.jpg");
    expect(hImg2.priorityAtSrc).toBe("high");
    // Activating card 2 also warms 1 photo card behind (card 1) after load/unlock.
    hImg2.complete = true;
    hIo([{ isIntersecting: true, target: hCards[2] }]);
    expect(hImg1.src).toBe("https://cdn.test/1.jpg");
    expect(hImg1.priorityAtSrc).toBe("low");
  });

  it("does not mark cards seen or move the visit time while speculatively prerendered", () => {
    const cards = [makeCard("c0", 0, null), makeCard("c1", 1, null)];
    const { ioCb, store, activate } = bootQuick(cards, "", true);
    ioCb([{ isIntersecting: true, target: cards[0] }]);
    ioCb([{ isIntersecting: true, target: cards[1] }]);
    expect(store.size).toBe(0);
    // Once the reader actually opens the page, the cards it showed are saved once.
    activate();
    expect(JSON.parse(store.get("fsw-quick")!).seen).toEqual(["c0", "c1"]);
  });
});
