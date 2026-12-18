import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import { afterEach, describe, expect, it, vi } from "vitest";

class MockEl {
  tagName: string;
  href = "";
  id = "";
  classes = new Set<string>();
  parentNode: MockEl | null = null;
  children: MockEl[] = [];
  dataset: Record<string, string> = {};
  hidden = false;
  open = false;
  src = "";
  srcset = "";
  complete = true;
  naturalWidth = 100;
  isContentEditable = false;
  textContent = "";
  focused = 0;
  selected = 0;
  listeners = new Map<string, Array<(e: unknown) => void>>();

  constructor(tag: string, opts?: Partial<Omit<MockEl, "classes">> & { classes?: string[] }) {
    this.tagName = tag.toUpperCase();
    if (opts) {
      for (const [k, v] of Object.entries(opts)) {
        if (k === "classes" && Array.isArray(v)) {
          for (const c of v as string[]) this.classes.add(c);
        } else {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (this as any)[k] = v;
        }
      }
    }
  }
  append(...kids: MockEl[]) {
    for (const k of kids) {
      k.parentNode = this;
      this.children.push(k);
    }
    return this;
  }
  contains(node: MockEl | null): boolean {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  matches(sel: string): boolean {
    return sel
      .split(",")
      .map((s) => s.trim())
      .some((part) => {
        const tokens = part.split(/\s+/);
        if (tokens.length === 2) {
          const [anc, self] = tokens;
          if (!this.matches(self!)) return false;
          let p = this.parentNode;
          while (p) {
            if (p.matches(anc!)) return true;
            p = p.parentNode;
          }
          return false;
        }
        if (part.startsWith("[") && part.endsWith("]")) {
          const attr = part.slice(1, -1);
          const prop = attr.replace(/^data-/, "").replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
          return this.dataset[prop] !== undefined;
        }
        if (part.startsWith(".")) return this.classes.has(part.slice(1));
        return this.tagName === part.toUpperCase();
      });
  }
  closest(sel: string): MockEl | null {
    let cur: MockEl | null = this;
    while (cur) {
      if (cur.matches(sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelector(sel: string): MockEl | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  querySelectorAll(sel: string): MockEl[] {
    const out: MockEl[] = [];
    const walk = (n: MockEl) => {
      for (const c of n.children) {
        if (c.matches(sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  addEventListener(ev: string, fn: (e: unknown) => void) {
    const arr = this.listeners.get(ev) ?? [];
    arr.push(fn);
    this.listeners.set(ev, arr);
  }
  dispatch(ev: string, extra: Record<string, unknown> = {}) {
    let prevented = false;
    const e = { target: this, preventDefault: () => (prevented = true), ...extra };
    for (const fn of this.listeners.get(ev) ?? []) fn(e);
    return prevented;
  }
  focus() {
    this.focused++;
  }
  select() {
    this.selected++;
  }
}

const source = readFileSync(new URL("./site.js", import.meta.url), "utf8");

function bootSite(opts?: {
  withSearchInput?: boolean;
  withSentinel?: boolean;
  reducedMotion?: boolean;
  gameDates?: string[];
  imgs?: {
    leadPending?: boolean;
    leadBroken?: boolean;
    thumbPending?: boolean;
    thumbBroken?: boolean;
    lazyThumb?: { src: string; srcset?: string };
  };
  noIO?: boolean;
}) {
  const html = new MockEl("html");
  const body = new MockEl("body");
  html.append(body);

  const sentinel = opts?.withSentinel === false ? null : new MockEl("span", { classes: ["scroll-sentinel"] });
  const mast = new MockEl("div", { classes: ["mast-top"] });
  const menu = new MockEl("details", { classes: ["menu"] });
  const summary = new MockEl("summary");
  const menuLink = new MockEl("a");
  menu.append(summary, menuLink);
  const backdrop = new MockEl("div", { classes: ["menu-backdrop"] });
  const toTop = new MockEl("button", { classes: ["to-top"], hidden: true });
  if (sentinel) body.append(sentinel);
  body.append(mast, menu, backdrop, toTop);

  let searchInput: MockEl | null = null;
  if (opts?.withSearchInput) {
    searchInput = new MockEl("input", { id: "search-input" });
    body.append(searchInput);
  }

  const mediaBox = new MockEl("div", { classes: ["media"] });
  const leadImg = new MockEl("img", {
    complete: !opts?.imgs?.leadPending,
    naturalWidth: opts?.imgs?.leadBroken ? 0 : 720,
  });
  mediaBox.append(leadImg);

  const thumbBox = new MockEl("a", { classes: ["thumb"] });
  const thumbImg = new MockEl("img", {
    complete: !opts?.imgs?.thumbPending,
    naturalWidth: opts?.imgs?.thumbBroken ? 0 : 200,
  });
  thumbBox.append(thumbImg);
  body.append(mediaBox, thumbBox);

  let lazyBox: MockEl | null = null;
  let lazyImg: MockEl | null = null;
  if (opts?.imgs?.lazyThumb) {
    lazyBox = new MockEl("a", { classes: ["thumb"] });
    lazyImg = new MockEl("img", {
      complete: true,
      naturalWidth: 0,
      dataset: {
        src: opts.imgs.lazyThumb.src,
        ...(opts.imgs.lazyThumb.srcset ? { srcset: opts.imgs.lazyThumb.srcset } : {}),
      },
    });
    lazyBox.append(lazyImg);
    body.append(lazyBox);
  }

  const badges: MockEl[] = [];
  for (const date of opts?.gameDates ?? []) {
    const b = new MockEl("span", { classes: ["game-badge"], dataset: { gameDate: date } });
    body.append(b);
    badges.push(b);
  }

  const docListeners = new Map<string, Array<{ fn: (e: unknown) => void; capture: boolean }>>();
  const doc = {
    documentElement: html,
    activeElement: body as MockEl | null,
    querySelector: (s: string) => html.querySelector(s),
    querySelectorAll: (s: string) => html.querySelectorAll(s),
    getElementById: (id: string) => (searchInput && searchInput.id === id ? searchInput : null),
    addEventListener(ev: string, fn: (e: unknown) => void, capture = false) {
      const list = docListeners.get(ev) ?? [];
      list.push({ fn, capture: Boolean(capture) });
      docListeners.set(ev, list);
    },
    dispatch(ev: string, event: Record<string, unknown>) {
      let prevented = false;
      const e = { preventDefault: () => (prevented = true), ...event };
      for (const h of docListeners.get(ev) ?? []) h.fn(e);
      return prevented;
    },
  };

  const observers: Array<{
    opts: unknown;
    target: MockEl | null;
    unobserved: MockEl[];
    cb: (entries: Array<{ isIntersecting: boolean; target?: MockEl }>) => void;
  }> = [];
  class MockIO {
    private rec: {
      opts: unknown;
      target: MockEl | null;
      unobserved: MockEl[];
      cb: (entries: Array<{ isIntersecting: boolean; target?: MockEl }>) => void;
    };
    constructor(cb: (entries: Array<{ isIntersecting: boolean; target?: MockEl }>) => void, options?: unknown) {
      this.rec = { opts: options, target: null, unobserved: [], cb };
      observers.push(this.rec);
    }
    observe(target: MockEl) {
      this.rec.target = target;
    }
    unobserve(target: MockEl) {
      this.rec.unobserved.push(target);
    }
  }

  const scrollCalls: unknown[] = [];
  const win = {
    IntersectionObserver: opts?.noIO ? undefined : MockIO,
    scrollTo: (arg: unknown) => scrollCalls.push(arg),
    matchMedia: () => ({ matches: Boolean(opts?.reducedMotion) }),
  };
  const location = { href: "https://wire.test/" };

  const fn = new Function("document", "window", "location", "matchMedia", "IntersectionObserver", source);
  fn(doc, win, location, win.matchMedia, win.IntersectionObserver);

  return {
    html,
    body,
    doc,
    sentinel,
    mast,
    menu,
    summary,
    menuLink,
    backdrop,
    toTop,
    searchInput,
    mediaBox,
    leadImg,
    thumbBox,
    thumbImg,
    lazyBox,
    lazyImg,
    badges,
    observers,
    scrollCalls,
    location,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("site.js bundle", () => {
  const [built] = buildSync({ entryPoints: [new URL("./site.js", import.meta.url).pathname], minify: true, write: false }).outputFiles;
  const shipped = built!.text;

  it("stays under 2.5 KB, uses zero scroll listeners, and needs no CSP exceptions", () => {
    expect(Buffer.byteLength(shipped)).toBeLessThan(2560);
    expect(shipped).not.toMatch(/\.style\b|setAttribute\(\s*["']on|\beval\(|new Function|unload|innerHTML/);
    expect(shipped).not.toMatch(/addEventListener\(\s*["']scroll["']/);
  });

  it("leaves the stream-only top.js small and free of CSP exceptions", () => {
    const [top] = buildSync({ entryPoints: [new URL("./top.js", import.meta.url).pathname], minify: true, write: false }).outputFiles;
    expect(Buffer.byteLength(top!.text)).toBeLessThan(1024);
    expect(top!.text).not.toMatch(/\.style\b|setAttribute\(\s*["']on|\beval\(|new Function|innerHTML/);
  });

  it("ships strict CSP (zero 'unsafe-inline') and immutable /_astro/* caching in public/_headers", () => {
    const headers = readFileSync(new URL("../../public/_headers", import.meta.url), "utf8");
    expect(headers).not.toMatch(/unsafe-inline/i);
    expect(headers).toMatch(/\/_astro\/\*\n[\s\S]*?Cache-Control:\s*public,\s*max-age=31536000,\s*immutable/);
    expect(headers).toMatch(/style-src 'self' 'sha256-[A-Za-z0-9+/=]+'/);
  });
});

describe("site.js behavior", () => {
  it("sets html[data-js] and closes .menu on Escape (restoring summary focus) and outside/backdrop clicks", () => {
    const env = bootSite();
    expect(env.html.dataset.js).toBe("");

    // Escape closes open menu and focuses summary.
    env.menu.open = true;
    env.doc.dispatch("keydown", { key: "Escape" });
    expect(env.menu.open).toBe(false);
    expect(env.summary.focused).toBe(1);

    // Click inside menu leaves it open.
    env.menu.open = true;
    env.doc.dispatch("click", { target: env.menuLink });
    expect(env.menu.open).toBe(true);

    // Click on backdrop / outside closes menu.
    env.doc.dispatch("click", { target: env.backdrop });
    expect(env.menu.open).toBe(false);
  });

  it("closes the drawer without cancelling same-page link navigation", () => {
    const env = bootSite();
    env.menu.open = true;
    env.menuLink.href = "/about/#minors";
    const child = new MockEl("span");
    env.menuLink.append(child);
    expect(env.doc.dispatch("click", { target: child })).toBe(false);
    expect(env.menu.open).toBe(false);
  });

  it("handles '/' shortcut to focus search or navigate to /search/, ignoring inputs and modifiers", () => {
    const onHome = bootSite();
    expect(onHome.doc.dispatch("keydown", { key: "/" })).toBe(true);
    expect(onHome.location.href).toBe("/search/");

    // Ignored with modifier keys.
    onHome.location.href = "https://wire.test/";
    expect(onHome.doc.dispatch("keydown", { key: "/", ctrlKey: true })).toBe(false);
    expect(onHome.doc.dispatch("keydown", { key: "/", metaKey: true })).toBe(false);
    expect(onHome.doc.dispatch("keydown", { key: "/", altKey: true })).toBe(false);
    expect(onHome.location.href).toBe("https://wire.test/");

    // Ignored when focused inside INPUT/TEXTAREA/SELECT/contentEditable.
    for (const active of [
      new MockEl("input"),
      new MockEl("textarea"),
      new MockEl("select"),
      new MockEl("div", { isContentEditable: true }),
    ]) {
      onHome.doc.activeElement = active;
      expect(onHome.doc.dispatch("keydown", { key: "/" })).toBe(false);
    }

    // On /search/, focuses and selects #search-input.
    const onSearch = bootSite({ withSearchInput: true });
    expect(onSearch.doc.dispatch("keydown", { key: "/" })).toBe(true);
    expect(onSearch.searchInput!.focused).toBe(1);
    expect(onSearch.searchInput!.selected).toBe(1);
  });

  it("fades only .thumb img (never LCP .media img) and marks broken images on initial sweep and capture error", () => {
    const env = bootSite({ imgs: { leadPending: true, thumbPending: true } });
    // Pending thumb gets data-img="pending"; lead .media img stays untouched!
    expect(env.thumbImg.dataset.img).toBe("pending");
    expect(env.leadImg.dataset.img).toBeUndefined();

    // Capture load marks .thumb img loaded; ignores .media img.
    env.doc.dispatch("load", { target: env.thumbImg });
    env.doc.dispatch("load", { target: env.leadImg });
    expect(env.thumbImg.dataset.img).toBe("loaded");
    expect(env.leadImg.dataset.img).toBeUndefined();

    // Capture error marks parent .thumb / .media with data-broken="".
    env.doc.dispatch("error", { target: env.leadImg });
    expect(env.mediaBox.dataset.broken).toBe("");

    // Initial sweep catches already-failed complete images (naturalWidth === 0).
    const brokenInit = bootSite({ imgs: { leadBroken: true, thumbBroken: true } });
    expect(brokenInit.mediaBox.dataset.broken).toBe("");
    expect(brokenInit.thumbBox.dataset.broken).toBe("");
  });

  it("drives data-scrolled and .to-top via .scroll-sentinel observers (with .mast-top fallback) and respects reduced motion on click", () => {
    const env = bootSite({ reducedMotion: false });
    expect(env.observers.length).toBe(2);
    expect(env.observers[0]!.target).toBe(env.sentinel);
    expect(env.observers[0]!.opts).toEqual({ rootMargin: "60px 0px 0px 0px" });
    expect(env.observers[1]!.target).toBe(env.sentinel);
    expect(env.observers[1]!.opts).toEqual({ rootMargin: "900px 0px 0px 0px" });

    // Falls back to .mast-top when .scroll-sentinel is absent.
    const fallback = bootSite({ withSentinel: false });
    expect(fallback.observers[0]!.target).toBe(fallback.mast);
    expect(fallback.observers[1]!.target).toBe(fallback.mast);

    // Scrolled past 60px sentinel.
    env.observers[0]!.cb([{ isIntersecting: false }]);
    expect(env.html.dataset.scrolled).toBe("true");
    env.observers[0]!.cb([{ isIntersecting: true }]);
    expect(env.html.dataset.scrolled).toBeUndefined();

    // Scrolled > 900px past sentinel -> shows .to-top.
    env.observers[1]!.cb([{ isIntersecting: false }]);
    expect(env.toTop.hidden).toBe(false);
    expect(env.toTop.dataset.show).toBe("true");

    env.toTop.dispatch("click");
    expect(env.scrollCalls).toEqual([{ top: 0, behavior: "smooth" }]);

    // Back near top -> hides .to-top.
    env.observers[1]!.cb([{ isIntersecting: true }]);
    expect(env.toTop.hidden).toBe(true);
    expect(env.toTop.dataset.show).toBeUndefined();

    // Reduced motion uses behavior: "auto".
    const reduced = bootSite({ reducedMotion: true });
    reduced.toTop.dispatch("click");
    expect(reduced.scrollCalls).toEqual([{ top: 0, behavior: "auto" }]);
  });

  it("syncs [data-game-date] countdown badges against America/Chicago midnight rollover", () => {
    vi.useFakeTimers();
    // 2026-12-17 03:00 UTC is still 2026-12-16 21:00 in America/Chicago (CST = UTC-6)!
    vi.setSystemTime(new Date("2026-12-17T03:00:00Z"));

    const env = bootSite({ gameDates: ["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-20"] });
    const [past, today, tomorrow, future] = env.badges;

    expect(past!.hidden).toBe(true);

    expect(today!.hidden).toBe(false);
    expect(today!.dataset.badgeKind).toBe("today");
    expect(today!.textContent).toBe("Game day");

    expect(tomorrow!.hidden).toBe(false);
    expect(tomorrow!.dataset.badgeKind).toBe("tomorrow");
    expect(tomorrow!.textContent).toBe("Tomorrow");

    expect(future!.hidden).toBe(false);
    expect(future!.dataset.badgeKind).toBe("upcoming");
    expect(future!.textContent).toBe("In 4 days");
  });

  it("hydrates far-offscreen data-src thumbs via IntersectionObserver without falsely marking them broken", () => {
    const env = bootSite({
      imgs: { lazyThumb: { src: "https://cdn.test/img-400.jpg", srcset: "https://cdn.test/img-200.jpg 200w" } },
    });
    expect(env.lazyBox!.dataset.broken).toBeUndefined();
    expect(env.lazyImg!.dataset.img).toBe("pending");
    expect(env.lazyImg!.src).toBe("");
    const imgIO = env.observers[0]!;
    expect(imgIO.opts).toEqual({ rootMargin: "50px 0px" });
    expect(imgIO.target).toBe(env.lazyImg);

    imgIO.cb([{ isIntersecting: true, target: env.lazyImg! }]);
    expect(env.lazyImg!.src).toBe("https://cdn.test/img-400.jpg");
    expect(env.lazyImg!.srcset).toBe("https://cdn.test/img-200.jpg 200w");
    expect(env.lazyImg!.dataset.src).toBeUndefined();
    expect(env.lazyImg!.dataset.srcset).toBeUndefined();
    expect(imgIO.unobserved).toEqual([env.lazyImg]);

    // Without IntersectionObserver, hydrates immediately.
    const noIoEnv = bootSite({
      noIO: true,
      imgs: { lazyThumb: { src: "https://cdn.test/fallback.jpg" } },
    });
    expect(noIoEnv.lazyImg!.src).toBe("https://cdn.test/fallback.jpg");
    expect(noIoEnv.lazyImg!.dataset.src).toBeUndefined();
  });

  it("warms a story ring's opening Quick photo once on pointer/focus intent in top.js", () => {
    const topSrc = readFileSync(new URL("./top.js", import.meta.url), "utf8");
    const nav = new MockEl("nav", {
      classes: ["rings"],
      dataset: { sizes: "(min-width: 1024px) 480px, 100vw" },
    });
    const ring = new MockEl("a", {
      classes: ["ring"],
      dataset: {
        id: "c1",
        w: "https://cdn.test/hero-1200.jpg",
        ws: "https://cdn.test/hero-720.jpg 720w, https://cdn.test/hero-1200.jpg 1200w",
      },
    });
    const label = new MockEl("span");
    ring.append(label);
    nav.append(ring);
    const doc = {
      querySelector: (s: string) => (s === ".rings" ? nav : null),
      querySelectorAll: () => [],
    };
    const warmed: Array<{ src: string; srcset: string; sizes: string; referrerPolicy: string }> = [];
    class MockImage {
      src = "";
      srcset = "";
      sizes = "";
      referrerPolicy = "";
      constructor() {
        warmed.push(this);
      }
    }
    const localStorage = { getItem: () => JSON.stringify({ seen: ["c1"] }) };
    new Function("document", "localStorage", "Image", topSrc)(doc, localStorage, MockImage);

    expect(ring.dataset.seen).toBe("");
    nav.dispatch("pointerdown", { target: label });
    expect(warmed).toEqual([
      {
        src: "https://cdn.test/hero-1200.jpg",
        srcset: "https://cdn.test/hero-720.jpg 720w, https://cdn.test/hero-1200.jpg 1200w",
        sizes: "(min-width: 1024px) 480px, 100vw",
        referrerPolicy: "no-referrer",
      },
    ]);
    // Subsequent focusin on the same ring does not duplicate the warm fetch.
    nav.dispatch("focusin", { target: ring });
    expect(warmed).toHaveLength(1);
    // Hover alone never warms (a mouse sweep would fetch every ring's photo).
    const other = new MockEl("a", { classes: ["ring"], dataset: { id: "c2", w: "https://cdn.test/other.jpg" } });
    nav.append(other);
    nav.dispatch("pointerenter", { target: other });
    expect(warmed).toHaveLength(1);
  });
});
