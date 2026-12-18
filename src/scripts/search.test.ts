import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import { afterEach, describe, expect, it, vi } from "vitest";

class MockText {
  nodeType = 3;
  constructor(public textContent: string) {}
}

class MockFragment {
  children: Array<MockEl | MockText> = [];
  append(...nodes: Array<MockEl | MockText>) {
    this.children.push(...nodes);
  }
}

class MockEl {
  nodeType = 1;
  tagName: string;
  id = "";
  classes = new Set<string>();
  attrs = new Map<string, string>();
  parentNode: MockEl | null = null;
  children: Array<MockEl | MockText> = [];
  hidden = false;
  value = "";
  href = "";
  focused = 0;
  blurred = 0;
  clicked = 0;
  scrolledWith: unknown[] = [];
  listeners = new Map<string, Array<(e: unknown) => void>>();
  dataset: Record<string, string>;

  constructor(tag: string, opts?: { id?: string; classes?: string[]; hidden?: boolean; data?: Record<string, string> }) {
    this.tagName = tag.toUpperCase();
    if (opts?.id) this.id = opts.id;
    if (opts?.classes) for (const c of opts.classes) this.classes.add(c);
    if (opts?.hidden) this.hidden = true;
    if (opts?.data) {
      for (const [k, v] of Object.entries(opts.data)) {
        this.attrs.set("data-" + k.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase()), v);
      }
    }
    const el = this;
    this.dataset = new Proxy(
      {},
      {
        get(_t, prop: string) {
          return el.attrs.get("data-" + prop.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase()));
        },
        set(_t, prop: string, val: unknown) {
          el.attrs.set("data-" + prop.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase()), String(val));
          return true;
        },
        deleteProperty(_t, prop: string) {
          el.attrs.delete("data-" + prop.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase()));
          return true;
        },
        has(_t, prop: string) {
          return el.attrs.has("data-" + prop.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase()));
        },
      },
    );
  }

  get className() {
    return [...this.classes].join(" ");
  }
  set className(v: string) {
    this.classes = new Set(v.trim() ? v.trim().split(/\s+/) : []);
  }
  get textContent(): string {
    return this.children.map((c) => c.textContent).join("");
  }
  set textContent(v: string) {
    this.children = v ? [new MockText(v)] : [];
  }
  setAttribute(k: string, v: unknown) {
    this.attrs.set(k, String(v));
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  hasAttribute(k: string) {
    return this.attrs.has(k);
  }
  toggleAttribute(k: string, force?: boolean) {
    const next = force === undefined ? !this.attrs.has(k) : Boolean(force);
    if (next) this.attrs.set(k, "");
    else this.attrs.delete(k);
    return next;
  }
  append(...nodes: Array<MockEl | MockText | MockFragment>) {
    for (const n of nodes) {
      if (n instanceof MockFragment) {
        for (const c of n.children) this.append(c);
        n.children = [];
      } else {
        if (n instanceof MockEl) n.parentNode = this;
        this.children.push(n);
      }
    }
  }
  matches(sel: string): boolean {
    if (sel.startsWith(".")) return this.classes.has(sel.slice(1));
    return this.tagName === sel.toUpperCase();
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
        if (c instanceof MockEl) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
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
    let cur: MockEl | null = this;
    while (cur) {
      for (const fn of cur.listeners.get(ev) ?? []) fn(e);
      cur = ev === "click" ? cur.parentNode : null;
    }
    return prevented;
  }
  focus() {
    this.focused++;
  }
  blur() {
    this.blurred++;
  }
  click() {
    this.clicked++;
    this.dispatch("click");
  }
  scrollIntoView(opts?: unknown) {
    this.scrolledWith.push(opts);
  }
}

interface MockPagefind {
  destroy?: () => Promise<void>;
  init?: () => Promise<void>;
  search: (query: string, opts?: unknown) => Promise<{ results: Array<{ data: () => Promise<unknown> }> }>;
}

const source = readFileSync(new URL("./search.js", import.meta.url), "utf8");
const runnableSource = source.replace("import(/* @vite-ignore */ PF)", "__import(PF)");

function bootSearch(opts: { url?: string; loadPagefind: () => Promise<MockPagefind> }) {
  const root = new MockEl("search", { id: "search", data: { state: "idle" } });
  const box = new MockEl("div", { classes: ["search-box"] });
  const input = new MockEl("input", { id: "search-input" });
  const clearBtn = new MockEl("button", { id: "search-clear", hidden: true });
  box.append(input, clearBtn);

  const filterWrap = new MockEl("div", { classes: ["search-filters"] });
  const filterAll = new MockEl("button", { classes: ["search-filter"], data: { section: "" } });
  const filterHorns = new MockEl("button", { classes: ["search-filter"], data: { section: "Longhorns" } });
  const filterWestlake = new MockEl("button", { classes: ["search-filter"], data: { section: "Westlake" } });
  const filterSports = new MockEl("button", { classes: ["search-filter"], data: { section: "Texas Sports" } });
  filterWrap.append(filterAll, filterHorns, filterWestlake, filterSports);

  const statusEl = new MockEl("p", { id: "search-status" });
  const idleEl = new MockEl("div", { id: "search-idle" });
  const chipArch = new MockEl("button", { classes: ["search-chip"], data: { query: "Arch Manning" } });
  idleEl.append(chipArch);
  const skelEl = new MockEl("div", { id: "search-skel", hidden: true });
  const resultsEl = new MockEl("ol", { id: "search-results", hidden: true });
  const moreBtn = new MockEl("button", { id: "search-more", hidden: true });
  const emptyEl = new MockEl("div", { id: "search-empty", hidden: true });
  const errorEl = new MockEl("div", { id: "search-error", hidden: true });
  const retryBtn = new MockEl("button", { id: "search-retry" });
  errorEl.append(retryBtn);

  root.append(box, filterWrap, statusEl, idleEl, skelEl, resultsEl, moreBtn, emptyEl, errorEl);

  const byId = new Map<string, MockEl>();
  const indexIds = (el: MockEl) => {
    if (el.id) byId.set(el.id, el);
    for (const c of el.children) if (c instanceof MockEl) indexIds(c);
  };
  indexIds(root);

  const doc = {
    getElementById: (id: string) => byId.get(id) ?? null,
    createElement: (tag: string) => new MockEl(tag),
    createTextNode: (text: string) => new MockText(text),
    createDocumentFragment: () => new MockFragment(),
  };

  const currentUrl = new URL(opts.url ?? "https://wire.test/search/");
  const location = {
    get href() {
      return currentUrl.href;
    },
    get search() {
      return currentUrl.search;
    },
  };
  const history = {
    state: null,
    replaceState(_s: unknown, _t: string, url: URL | string) {
      currentUrl.href = new URL(String(url), currentUrl.href).href;
    },
  };

  const mockImport = vi.fn(opts.loadPagefind);
  const fn = new Function("document", "location", "history", "URL", "setTimeout", "clearTimeout", "__import", runnableSource);
  fn(doc, location, history, URL, globalThis.setTimeout, globalThis.clearTimeout, mockImport);

  return {
    root,
    box,
    input,
    clearBtn,
    filterAll,
    filterHorns,
    filterWestlake,
    filterSports,
    statusEl,
    idleEl,
    skelEl,
    resultsEl,
    moreBtn,
    emptyEl,
    errorEl,
    retryBtn,
    chipArch,
    mockImport,
    get currentUrl() {
      return currentUrl.pathname + currentUrl.search;
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

afterEach(() => {
  vi.useRealTimers();
});

describe("search.js bundle", () => {
  const [built] = buildSync({
    entryPoints: [new URL("./search.js", import.meta.url).pathname],
    minify: true,
    format: "esm",
    write: false,
  }).outputFiles;
  const shipped = built!.text;

  it("stays under 4.5 KB and needs no CSP exceptions or innerHTML", () => {
    expect(Buffer.byteLength(shipped)).toBeLessThan(4608);
    expect(shipped).not.toMatch(/\.style\b|setAttribute\(\s*["']on|\beval\(|new Function|unload|innerHTML/);
  });
});

describe("search.js behavior", () => {
  it("preloads pagefind on startup, syncs ?q= and ?section= from URL, and passes section filter", async () => {
    const init = vi.fn(async () => {});
    const search = vi.fn(async () => ({
      results: [
        {
          data: async () => ({
            url: "/texas-football/",
            meta: { title: "Longhorns | Friday & Saturday Wire" },
            sub_results: [
              {
                url: "/texas-football/#story-abc",
                title: "Longhorns beat Oklahoma 34-3",
                excerpt: "Texas <mark>Manning</mark> throws three TDs",
                weighted_locations: [{ balanced_score: 5 }],
              },
            ],
          }),
        },
      ],
    }));

    const env = bootSearch({
      url: "https://wire.test/search/?q=Manning&section=Longhorns",
      loadPagefind: async () => ({ init, search }),
    });
    await flush();

    expect(env.mockImport).toHaveBeenCalledWith("/pagefind/pagefind.js");
    expect(init).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith("Manning", { filters: { section: "Longhorns" } });
    expect(env.input.value).toBe("Manning");
    expect(env.box.hasAttribute("data-has-query")).toBe(true);
    expect(env.clearBtn.hidden).toBe(false);
    expect(env.filterHorns.getAttribute("aria-pressed")).toBe("true");
    expect(env.filterAll.getAttribute("aria-pressed")).toBe("false");
    expect(env.root.dataset.state).toBe("results");
    expect(env.resultsEl.hidden).toBe(false);
    expect(env.statusEl.textContent).toBe('1 result for "Manning" in Longhorns.');
    // Headline starting with "Longhorns beat..." must NOT have "Longhorns " stripped!
    expect(env.resultsEl.querySelector(".search-title")!.textContent).toBe("Longhorns beat Oklahoma 34-3");
    expect(env.resultsEl.querySelector(".search-kicker")!.textContent).toBe("Longhorns");
  });

  it("safely parses ONLY <mark> into Text + <mark> DOM nodes (XSS-proof & single-pass entity decode)", async () => {
    const xssExcerpt =
      '<script>alert(1)</script><img src=x onerror=alert(1)> <mark onclick="alert(1)">bad</mark> ' +
      "Texas <mark>Arch &amp; &lt;img src=x&gt;</mark> win &#39;big&#x27; &amp;lt;b&amp;gt; &quot;ok&quot;";

    const env = bootSearch({
      url: "https://wire.test/search/?q=Arch",
      loadPagefind: async () => ({
        search: async () => ({
          results: [
            {
              data: async () => ({
                url: "/texas-football/",
                meta: { title: "Longhorns | Friday & Saturday Wire" },
                sub_results: [{ url: "/texas-football/#story-1", title: "Arch &amp; Sark | Friday & Saturday Wire", excerpt: xssExcerpt }],
              }),
            },
          ],
        }),
      }),
    });
    await flush();

    const excerptEl = env.resultsEl.querySelector(".search-excerpt")!;
    // Every child element inside excerpt MUST be a bare <MARK> with zero attributes and zero element children!
    const childEls = excerptEl.children.filter((c): c is MockEl => c instanceof MockEl);
    expect(childEls.length).toBe(1);
    expect(childEls[0]!.tagName).toBe("MARK");
    expect(childEls[0]!.attrs.size).toBe(0);
    expect(childEls[0]!.textContent).toBe("Arch & <img src=x>");
    expect(childEls[0]!.children.every((c) => c instanceof MockText)).toBe(true);

    // Untrusted tags & attributes became inert plain text; &amp;lt;b&amp;gt; was NOT double-decoded!
    expect(excerptEl.textContent).toBe(
      '<script>alert(1)</script><img src=x onerror=alert(1)> <mark onclick="alert(1)">bad</mark> ' +
        'Texas Arch & <img src=x> win \'big\' &lt;b&gt; "ok"',
    );
    expect(env.resultsEl.querySelector(".search-title")!.textContent).toBe("Arch & Sark");
  });

  it("unwraps sub_results, prefers #story- hits, sorts by score within page, dedupes URLs, derives sections, and strips title clutter", async () => {
    const env = bootSearch({
      url: "https://wire.test/search/?q=Texas",
      loadPagefind: async () => ({
        search: async () => ({
          results: [
            {
              data: async () => ({
                url: "/westlake/",
                meta: { title: "Westlake | Friday & Saturday Wire" },
                sub_results: [
                  { url: "/westlake/", title: "Westlake wrapper (not #story-)", excerpt: "<mark>Texas</mark>" },
                  { url: "/westlake/#story-low", title: "Westlake — Low hit", excerpt: "<mark>Texas</mark>", weighted_locations: [{ balanced_score: 1 }] },
                  { url: "/westlake/#story-high", title: "High hit | Friday & Saturday Wire", excerpt: "<mark>Texas</mark>", weighted_locations: [{ balanced_score: 9 }] },
                  { url: "/westlake/index.html#story-high", title: "Duplicate of high", excerpt: "<mark>Texas</mark>" },
                ],
              }),
            },
            {
              data: async () => ({
                url: "/texas-athletics/page/2/",
                meta: { title: "Texas Sports | Friday & Saturday Wire" },
                excerpt: "Fallback page hit for <mark>Texas</mark>",
                sub_results: [],
              }),
            },
            {
              data: async () => ({
                url: "/texas-football/",
                meta: { title: "Longhorns | Friday & Saturday Wire" },
                sub_results: [{ url: "/texas-football/#story-fb", title: "Longhorns hit", excerpt: "<mark>Texas</mark>" }],
              }),
            },
          ],
        }),
      }),
    });
    await flush();

    const links = env.resultsEl.querySelectorAll("a");
    // #story- hits from page 1 (sorted high -> low, deduped), then page 3's #story- hit, then fallback page 2 last!
    expect(links.map((a) => a.href)).toEqual([
      "/westlake/#story-high",
      "/westlake/#story-low",
      "/texas-football/#story-fb",
      "/texas-athletics/page/2/",
    ]);
    expect(links.map((a) => a.querySelector(".search-kicker")!.textContent)).toEqual([
      "Westlake",
      "Westlake",
      "Longhorns",
      "Texas Sports",
    ]);
    expect(links.map((a) => a.querySelector(".search-title")!.textContent)).toEqual([
      "High hit",
      "Low hit",
      "Longhorns hit",
      "Texas Sports",
    ]);
  });

  it("batches 15 results with stagger 0..5, supports #search-more, and navigates with ArrowDown/ArrowUp/Enter/Escape", async () => {
    const subs = Array.from({ length: 20 }, (_, i) => ({
      url: `/texas-football/#story-${i}`,
      title: `Story ${i}`,
      excerpt: `Hit <mark>portal</mark> #${i}`,
    }));

    const env = bootSearch({
      url: "https://wire.test/search/?q=portal",
      loadPagefind: async () => ({
        search: async () => ({
          results: [{ data: async () => ({ url: "/texas-football/", meta: { title: "Longhorns" }, sub_results: subs }) }],
        }),
      }),
    });
    await flush();

    expect(env.resultsEl.children.length).toBe(15);
    expect(env.moreBtn.hidden).toBe(false);
    // First 6 get stream-item--enter + data-enter 0..5; rest do not.
    for (let i = 0; i < 6; i++) {
      const li = env.resultsEl.children[i] as MockEl;
      expect(li.classes.has("stream-item--enter")).toBe(true);
      expect(li.dataset.enter).toBe(String(i));
    }
    expect((env.resultsEl.children[6] as MockEl).classes.has("stream-item--enter")).toBe(false);

    // Keyboard navigation: ArrowDown -> 0, ArrowDown -> 1, ArrowUp -> 0, Enter clicks link 0.
    expect(env.input.dispatch("keydown", { key: "ArrowDown" })).toBe(true);
    const links = env.resultsEl.querySelectorAll("a");
    expect(links[0]!.dataset.active).toBe("true");
    expect(links[0]!.scrolledWith).toEqual([{ block: "nearest" }]);

    env.input.dispatch("keydown", { key: "ArrowDown" });
    expect(links[0]!.dataset.active).toBeUndefined();
    expect(links[1]!.dataset.active).toBe("true");

    env.input.dispatch("keydown", { key: "ArrowUp" });
    expect(links[0]!.dataset.active).toBe("true");

    env.input.dispatch("keydown", { key: "Enter" });
    expect(links[0]!.clicked).toBe(1);

    // Clicking "Show more results" loads remaining 5, hides button, focuses 16th link.
    env.moreBtn.click();
    expect(env.resultsEl.children.length).toBe(20);
    expect(env.moreBtn.hidden).toBe(true);
    expect(env.resultsEl.querySelectorAll("a")[15]!.focused).toBe(1);

    // Escape clears query to idle; second Escape blurs input.
    env.input.dispatch("keydown", { key: "Escape" });
    expect(env.input.value).toBe("");
    expect(env.root.dataset.state).toBe("idle");
    expect(env.currentUrl).toBe("/search/");
    env.input.dispatch("keydown", { key: "Escape" });
    expect(env.input.blurred).toBe(1);
  });

  it("debounces input, discards stale async responses, handles chips/filters/clear, and recovers from errors on retry", async () => {
    vi.useFakeTimers();

    const resolvers: Array<() => void> = [];
    let shouldFail = false;
    const search = vi.fn(
      (q: string) =>
        new Promise<{ results: Array<{ data: () => Promise<unknown> }> }>((resolve, reject) => {
          if (shouldFail) return reject(new Error("boom"));
          resolvers.push(() =>
            resolve({
              results:
                q === "zzz"
                  ? []
                  : [
                      {
                        data: async () => ({
                          url: "/texas-football/",
                          meta: { title: "Longhorns" },
                          sub_results: [{ url: `/texas-football/#story-${q}`, title: `Hit for ${q}`, excerpt: `<mark>${q}</mark>` }],
                        }),
                      },
                    ],
            }),
          );
        }),
    );

    const env = bootSearch({ loadPagefind: async () => ({ search }) });
    await flush();
    expect(env.root.dataset.state).toBe("idle");

    // Debounce: typing "a" then "b" before 140ms only searches "b".
    env.input.value = "a";
    env.input.dispatch("input");
    vi.advanceTimersByTime(100);
    expect(search).not.toHaveBeenCalled();

    env.input.value = "first";
    env.input.dispatch("input");
    vi.advanceTimersByTime(140);
    await flush();
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenLastCalledWith("first", undefined);

    // Trigger second query via chip click BEFORE first resolves -> stale first result must NOT overwrite!
    env.chipArch.click();
    await flush();
    expect(search).toHaveBeenCalledTimes(2);
    expect(env.input.value).toBe("Arch Manning");
    expect(env.input.focused).toBe(1);

    // Resolve second first, then stale first.
    resolvers[1]!();
    await flush();
    expect(env.resultsEl.querySelector(".search-title")!.textContent).toBe("Hit for Arch Manning");

    resolvers[0]!();
    await flush();
    expect(env.resultsEl.querySelector(".search-title")!.textContent).toBe("Hit for Arch Manning");

    // Zero results -> empty state.
    env.input.value = "zzz";
    env.input.dispatch("input");
    vi.advanceTimersByTime(140);
    await flush();
    resolvers.at(-1)!();
    await flush();
    expect(env.root.dataset.state).toBe("empty");
    expect(env.emptyEl.hidden).toBe(false);

    // Filter click updates section and re-runs query; error transitions to error state; retry recovers!
    shouldFail = true;
    env.filterWestlake.click();
    await flush();
    expect(env.root.dataset.state).toBe("error");
    expect(env.errorEl.hidden).toBe(false);

    shouldFail = false;
    env.input.value = "chaps";
    env.retryBtn.click();
    await flush();
    resolvers.at(-1)!();
    await flush();
    expect(env.root.dataset.state).toBe("results");
    expect(search).toHaveBeenLastCalledWith("chaps", { filters: { section: "Westlake" } });
    expect(env.currentUrl).toBe("/search/?q=chaps&section=Westlake");

    // Clear button returns to idle and preserves section filter.
    env.clearBtn.click();
    await flush();
    expect(env.root.dataset.state).toBe("idle");
    expect(env.currentUrl).toBe("/search/?section=Westlake");
  });

  it("recovers cleanly via #search-retry when initial /pagefind/pagefind.js import fails", async () => {
    let failImport = true;
    const env = bootSearch({
      loadPagefind: async () => {
        if (failImport) throw new Error("network down");
        return {
          init: async () => {},
          search: async () => ({
            results: [
              {
                data: async () => ({
                  url: "/westlake/",
                  meta: { title: "Westlake" },
                  sub_results: [{ url: "/westlake/#story-ok", title: "Recovered story", excerpt: "<mark>ok</mark>" }],
                }),
              },
            ],
          }),
        };
      },
    });
    await flush();
    // Initial background preload failure stays quietly in idle state.
    expect(env.root.dataset.state).toBe("idle");

    // Trigger search while import still failing -> error state.
    env.chipArch.click();
    await flush();
    expect(env.root.dataset.state).toBe("error");

    // Fix import and click Retry -> re-imports /pagefind/pagefind.js and succeeds!
    failImport = false;
    env.retryBtn.click();
    await flush();
    expect(env.root.dataset.state).toBe("results");
    expect(env.resultsEl.querySelector(".search-title")!.textContent).toBe("Recovered story");
  });

  it("resets a failed Pagefind instance before retrying the same query", async () => {
    let broken = true;
    const destroy = vi.fn(async () => { broken = false; });
    const pf = {
      destroy,
      search: async () => {
        if (broken) throw new Error("Failed to load Pagefind metadata");
        return { results: [{ data: async () => ({ url: "/westlake/", meta: { title: "Westlake" } }) }] };
      },
    };
    const env = bootSearch({ url: "https://wire.test/search/?q=Westlake", loadPagefind: async () => pf });
    await flush();
    expect(env.root.dataset.state).toBe("error");
    env.retryBtn.click();
    await flush();
    expect(env.root.dataset.state).toBe("results");
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("invalidates a selected result immediately when the query changes", async () => {
    vi.useFakeTimers();
    const search = async (q: string) => ({
      results: [{ data: async () => ({ url: "/westlake/", meta: { title: q } }) }],
    });
    const env = bootSearch({ url: "https://wire.test/search/?q=Arch+Manning", loadPagefind: async () => ({ search }) });
    await flush();
    env.input.dispatch("keydown", { key: "ArrowDown" });
    const old = env.resultsEl.querySelector("a")!;
    env.input.value = "Westlake";
    env.input.dispatch("input");
    env.input.dispatch("keydown", { key: "Enter" });
    expect(old.clicked).toBe(0);
    await flush();
    expect(env.resultsEl.querySelector(".search-title")!.textContent).toBe("Westlake");
  });

  it("keeps matches beyond the first 30 indexed pages reachable", async () => {
    const results = Array.from({ length: 31 }, (_, i) => ({
      data: async () => ({
        url: `/texas-football/page/${i + 1}/`,
        sub_results: [{ title: `Story ${i + 1}`, url: `/texas-football/page/${i + 1}/#story-${i}` }],
      }),
    }));
    const env = bootSearch({
      url: "https://wire.test/search/?q=Texas",
      loadPagefind: async () => ({ search: async () => ({ results }) }),
    });
    await flush();
    expect(env.statusEl.textContent).toBe('31 results for "Texas".');
    env.moreBtn.click();
    expect(env.moreBtn.hidden).toBe(false);
    env.moreBtn.click();
    expect(env.resultsEl.querySelectorAll("a")).toHaveLength(31);
    expect(env.resultsEl.querySelectorAll(".search-title").at(-1)!.textContent).toBe("Story 31");
    expect(env.moreBtn.hidden).toBe(true);
  });

  it("ranks fresh Page 1 / Page 2 matching stories above older archive pages (e.g. /page/16/)", async () => {
    const env = bootSearch({
      url: "https://wire.test/search/?q=Arch+Manning",
      loadPagefind: async () => ({
        search: async () => ({
          // Pagefind returns older page 16 first due to higher page-level BM25 density.
          results: [
            {
              data: async () => ({
                url: "/texas-football/page/16/",
                meta: { title: "Longhorns | Friday & Saturday Wire" },
                sub_results: [
                  {
                    url: "/texas-football/page/16/#story-nov",
                    title: "November Arch Manning recap",
                    excerpt: "<mark>Arch Manning</mark> in November",
                    weighted_locations: [{ balanced_score: 2 }],
                  },
                ],
              }),
            },
            {
              data: async () => ({
                url: "/texas-football/page/8/",
                meta: { title: "Longhorns | Friday & Saturday Wire" },
                sub_results: [
                  {
                    url: "/texas-football/page/8/#story-mid",
                    title: "Mid-archive Arch Manning note",
                    excerpt: "<mark>Arch Manning</mark> note",
                    weighted_locations: [{ balanced_score: 2 }],
                  },
                ],
              }),
            },
            {
              data: async () => ({
                url: "/texas-football/page/2/",
                meta: { title: "Longhorns | Friday & Saturday Wire" },
                sub_results: [
                  {
                    url: "/texas-football/page/2/#story-p2",
                    title: "Yesterday Arch Manning update",
                    excerpt: "<mark>Arch Manning</mark> update",
                    weighted_locations: [{ balanced_score: 2 }],
                  },
                ],
              }),
            },
            {
              data: async () => ({
                url: "/texas-football/",
                meta: { title: "Longhorns | Friday & Saturday Wire" },
                sub_results: [
                  {
                    url: "/texas-football/#story-today",
                    title: "Today Arch Manning headline",
                    excerpt: "<mark>Arch Manning</mark> today",
                    weighted_locations: [{ balanced_score: 2 }],
                  },
                ],
              }),
            },
          ],
        }),
      }),
    });
    await flush();

    const hrefs = env.resultsEl.querySelectorAll("a").map((a) => a.href);
    expect(hrefs).toEqual([
      "/texas-football/#story-today",
      "/texas-football/page/2/#story-p2",
      "/texas-football/page/8/#story-mid",
      "/texas-football/page/16/#story-nov",
    ]);
  });

  it("defers Pagefind import on idle load until focus/pointerdown and caches repeat queries", async () => {
    const search = vi.fn(async (q: string) => ({
      results: [{ data: async () => ({ url: "/westlake/", meta: { title: "Westlake" }, sub_results: [{ url: `/westlake/#story-${q}`, title: q }] }) }],
    }));
    const env = bootSearch({ loadPagefind: async () => ({ search }) });
    await flush();
    expect(env.mockImport).not.toHaveBeenCalled();

    // First focus warms Pagefind once.
    env.input.dispatch("focus");
    await flush();
    expect(env.mockImport).toHaveBeenCalledTimes(1);

    // Search "Arch", clear, then search "Arch" again -> served from cache without second pf.search call!
    env.chipArch.click();
    await flush();
    expect(search).toHaveBeenCalledTimes(1);
    env.clearBtn.click();
    env.chipArch.click();
    await flush();
    expect(search).toHaveBeenCalledTimes(1);
    expect(env.resultsEl.querySelector(".search-title")!.textContent).toBe("Arch Manning");
  });
});
