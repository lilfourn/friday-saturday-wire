import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import { parse } from "parse5";
import { describe, expect, it, vi } from "vitest";

// Minimal DOM implementation backed by parse5 for testing src/scripts/infinite.js in Node.
class MockClassList {
  constructor(private el: MockElement) {}
  private list() {
    return this.el.className.trim() ? this.el.className.trim().split(/\s+/) : [];
  }
  add(...names: string[]) {
    const s = new Set(this.list());
    for (const n of names) s.add(n);
    this.el.className = [...s].join(" ");
  }
  contains(name: string) {
    return this.list().includes(name);
  }
}

class MockFragment {
  children: MockElement[] = [];
  append(...nodes: MockElement[]) {
    for (const n of nodes) {
      if (n.parentNode) n.parentNode.removeChild(n);
      this.children.push(n);
    }
  }
}

class MockElement {
  tagName: string;
  attrs = new Map<string, string>();
  children: MockElement[] = [];
  parentNode: MockElement | null = null;
  textContent = "";
  hidden = false;
  tabIndex?: number;
  listeners = new Map<string, Array<(e: unknown) => void>>();
  ownerDoc: MockDocument;
  scrolledWith: unknown[] = [];
  focusedCount = 0;
  classList: MockClassList;
  dataset: Record<string, string>;

  constructor(tag: string, ownerDoc: MockDocument) {
    this.tagName = tag.toUpperCase();
    this.ownerDoc = ownerDoc;
    this.classList = new MockClassList(this);
    const el = this;
    this.dataset = new Proxy(
      {},
      {
        get(_t, prop: string) {
          const attr = "data-" + prop.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
          return el.attrs.get(attr);
        },
        set(_t, prop: string, val: unknown) {
          const attr = "data-" + prop.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
          el.attrs.set(attr, String(val));
          return true;
        },
        deleteProperty(_t, prop: string) {
          const attr = "data-" + prop.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
          el.attrs.delete(attr);
          return true;
        },
      },
    );
  }

  get className() {
    return this.attrs.get("class") ?? "";
  }
  set className(v: string) {
    this.attrs.set("class", v);
  }
  get rel() {
    return this.attrs.get("rel");
  }
  get href() {
    return this.attrs.get("href") ?? "";
  }
  set innerHTML(html: string) {
    this.children = [];
    const parsed = parseHtml(html, new MockDocument());
    for (const c of [...parsed.body.children]) {
      c.ownerDoc = this.ownerDoc;
      this.appendChild(c);
    }
  }
  get nextElementSibling(): MockElement | null {
    if (!this.parentNode) return null;
    const i = this.parentNode.children.indexOf(this);
    return i >= 0 ? (this.parentNode.children[i + 1] ?? null) : null;
  }
  setAttribute(k: string, v: string) {
    this.attrs.set(k, String(v));
    if (k === "hidden") this.hidden = true;
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  hasAttribute(k: string) {
    return this.attrs.has(k);
  }
  removeChild(child: MockElement) {
    const i = this.children.indexOf(child);
    if (i >= 0) {
      this.children.splice(i, 1);
      child.parentNode = null;
    }
  }
  appendChild(child: MockElement) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...nodes: Array<MockElement | MockFragment>) {
    this.ownerDoc.appendCalls.push({ target: this, args: nodes });
    for (const n of nodes) {
      if (n instanceof MockFragment) {
        for (const c of [...n.children]) this.appendChild(c);
        n.children = [];
      } else {
        this.appendChild(n);
      }
    }
  }
  after(node: MockElement) {
    if (!this.parentNode) return;
    if (node.parentNode) node.parentNode.removeChild(node);
    const i = this.parentNode.children.indexOf(this);
    this.parentNode.children.splice(i + 1, 0, node);
    node.parentNode = this.parentNode;
  }
  addEventListener(type: string, fn: (e: unknown) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  dispatch(type: string) {
    for (const fn of this.listeners.get(type) ?? []) fn({ target: this });
  }
  focus() {
    this.focusedCount++;
    this.ownerDoc.activeElement = this;
  }
  scrollIntoView(opts?: unknown) {
    this.scrolledWith.push(opts);
  }
  matches(selector: string): boolean {
    return selector
      .split(",")
      .map((s) => s.trim())
      .some((sel) => matchSimple(this, sel));
  }
  querySelector(selector: string): MockElement | null {
    for (const c of this.children) {
      if (c.matches(selector)) return c;
      const deep = c.querySelector(selector);
      if (deep) return deep;
    }
    return null;
  }
}

function matchSimple(el: MockElement, sel: string): boolean {
  let rest = sel;
  const notMatches = [...rest.matchAll(/:not\(\[([^\]]+)\]\)/g)];
  for (const m of notMatches) {
    if (el.hasAttribute(m[1]!)) return false;
    rest = rest.replace(m[0], "");
  }
  const attrMatches = [...rest.matchAll(/\[([^=\]]+)(?:=["']?([^"'\]]+)["']?)?\]/g)];
  for (const m of attrMatches) {
    const k = m[1]!;
    const v = m[2];
    if (!el.hasAttribute(k)) return false;
    if (v !== undefined && el.getAttribute(k) !== v) return false;
    rest = rest.replace(m[0], "");
  }
  const [tagPart, ...classes] = rest.split(".");
  if (tagPart && el.tagName !== tagPart.toUpperCase()) return false;
  for (const cls of classes) {
    if (cls && !el.classList.contains(cls)) return false;
  }
  return true;
}

class MockDocument {
  body: MockElement;
  activeElement: MockElement | null = null;
  adopted: MockElement[] = [];
  appendCalls: Array<{ target: MockElement; args: unknown[] }> = [];
  constructor() {
    this.body = new MockElement("body", this);
  }
  createElement(tag: string) {
    return new MockElement(tag, this);
  }
  createDocumentFragment() {
    return new MockFragment();
  }
  adoptNode(el: MockElement) {
    if (el.parentNode) el.parentNode.removeChild(el);
    el.ownerDoc = this;
    this.adopted.push(el);
    return el;
  }
  querySelector(sel: string) {
    return this.body.querySelector(sel);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildFromAst(node: any, doc: MockDocument): MockElement | null {
  if (!node.tagName) return null;
  const el = new MockElement(node.tagName, doc);
  for (const attr of node.attrs ?? []) {
    el.setAttribute(attr.name, attr.value);
  }
  for (const child of node.childNodes ?? []) {
    if (child.nodeName === "#text") {
      el.textContent += child.value;
    } else {
      const built = buildFromAst(child, doc);
      if (built) el.appendChild(built);
    }
  }
  return el;
}

function parseHtml(html: string, doc = new MockDocument()): MockDocument {
  const ast = parse(html);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const findBody = (n: any): any => {
    if (n.tagName === "body") return n;
    for (const c of n.childNodes ?? []) {
      const found = findBody(c);
      if (found) return found;
    }
    return null;
  };
  const bodyAst = findBody(ast);
  if (bodyAst) {
    for (const c of bodyAst.childNodes ?? []) {
      const el = buildFromAst(c, doc);
      if (el) doc.body.appendChild(el);
    }
  }
  return doc;
}

const source = readFileSync(new URL("./infinite.js", import.meta.url), "utf8");

function bootInfinite(opts: {
  html: string;
  url?: string;
  fetchImpl?: (url: string) => Promise<{ ok: boolean; text: () => Promise<string> }>;
}) {
  const doc = parseHtml(opts.html);
  const currentUrl = new URL(opts.url ?? "https://wire.test/");
  const historyCalls: string[] = [];
  const location = {
    get href() {
      return currentUrl.href;
    },
    get pathname() {
      return currentUrl.pathname;
    },
    get search() {
      return currentUrl.search;
    },
  };
  const history = {
    state: { s: 1 },
    replaceState(_state: unknown, _title: string, url: URL | string) {
      const next = new URL(String(url), currentUrl.href);
      currentUrl.href = next.href;
      historyCalls.push(next.pathname + next.search);
    },
  };

  let ioCallback: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;
  let ioObserved = false;
  let ioObserveCount = 0;
  let ioDisconnectCount = 0;

  class MockIO {
    constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
      ioCallback = cb;
    }
    observe() {
      ioObserved = true;
      ioObserveCount++;
    }
    disconnect() {
      ioObserved = false;
      ioDisconnectCount++;
    }
  }

  class MockDOMParser {
    parseFromString(html: string) {
      return parseHtml(html, new MockDocument());
    }
  }

  const fetchMock = vi.fn(
    opts.fetchImpl ??
      (async () => ({
        ok: false,
        text: async () => "",
      })),
  );

  const win = { IntersectionObserver: MockIO };
  const fn = new Function(
    "document",
    "window",
    "location",
    "history",
    "URL",
    "DOMParser",
    "fetch",
    source,
  );
  fn(doc, win, location, history, URL, MockDOMParser, fetchMock);

  const list = doc.querySelector("ol.stream")!;
  const end = doc.querySelector(".stream-end")!;
  const status = end.querySelector("p")!;
  const btn = end.querySelector("button")!;

  return {
    doc,
    list,
    end,
    status,
    btn,
    fetchMock,
    historyCalls,
    get currentUrl() {
      return currentUrl.pathname + currentUrl.search;
    },
    get ioObserved() {
      return ioObserved;
    },
    get ioObserveCount() {
      return ioObserveCount;
    },
    get ioDisconnectCount() {
      return ioDisconnectCount;
    },
    triggerIO(entries: Array<{ isIntersecting: boolean }>) {
      if (ioObserved && ioCallback) ioCallback(entries);
    },
  };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

const storyItem = (id: string, title = `Story ${id}`, withThumb = true) =>
  `<li class="stream-item" data-id="${id}"><article class="story">${
    withThumb ? `<a class="thumb" href="https://ex.test/${id}" tabindex="-1" aria-hidden="true"></a>` : ""
  }<h2 class="h"><a href="https://ex.test/${id}">${title}</a></h2></article></li>`;

// Bundled & content-hashed into /_astro/*.js by Astro for immutable caching.
describe("infinite.js bundle", () => {
  const [built] = buildSync({ entryPoints: [new URL("./infinite.js", import.meta.url).pathname], minify: true, write: false }).outputFiles;
  const shipped = built!.text;

  it("stays under 2 KB and needs no CSP exceptions", () => {
    expect(Buffer.byteLength(shipped)).toBeLessThan(2048);
    expect(shipped).not.toMatch(/\.style\b|setAttribute\(\s*["']on|\beval\(|new Function|unload/);
  });
});

describe("infinite.js behavior", () => {
  it("hides only a[rel='next'] on page 1 and preserves a[rel='prev'] ('Newer stories') on /page/N/", () => {
    const p1 = bootInfinite({
      html: `<ol class="stream" data-next="/feed/all/2/">${storyItem("a")}</ol><a class="more" href="/page/2/" rel="next">More stories</a>`,
    });
    expect(p1.doc.querySelector('a[rel="next"]')!.hidden).toBe(true);

    const p2 = bootInfinite({
      url: "https://wire.test/page/2/",
      html: `<ol class="stream" data-next="/feed/all/3/">${storyItem("b")}</ol><nav class="pager"><a class="more" href="/" rel="prev">Newer stories</a><a class="more" href="/page/3/" rel="next">More stories</a></nav>`,
    });
    expect(p2.doc.querySelector("nav.pager")!.hidden).toBe(false);
    expect(p2.doc.querySelector('a[rel="prev"]')!.hidden).toBe(false);
    expect(p2.doc.querySelector('a[rel="next"]')!.hidden).toBe(true);

    const pLast = bootInfinite({
      url: "https://wire.test/page/25/",
      html: `<ol class="stream">${storyItem("z")}</ol><nav class="pager"><a class="more" href="/page/24/" rel="prev">Newer stories</a></nav>`,
    });
    expect(pLast.doc.querySelector('a[rel="prev"]')!.hidden).toBe(false);
    expect(pLast.end.dataset.state).toBe("done");
    expect(pLast.status.textContent).toBe("");
    expect(pLast.ioObserved).toBe(false);
  });

  it("restores ?page=N without clobbering target URL mid-restore and skips stagger during restore", async () => {
    const pages: Record<string, string> = {
      "/feed/all/2/": `<ol class="stream" data-next="/feed/all/3/">${storyItem("p2")}</ol>`,
      "/feed/all/3/": `<ol class="stream" data-next="/feed/all/4/">${storyItem("p3")}</ol>`,
      "/feed/all/4/": `<ol class="stream" data-next="/feed/all/5/">${storyItem("p4")}</ol>`,
    };
    const env = bootInfinite({
      url: "https://wire.test/?page=4",
      html: `<ol class="stream" data-next="/feed/all/2/">${storyItem("p1")}</ol>`,
      fetchImpl: async (u) => ({ ok: true, text: async () => pages[u]! }),
    });
    await flush();

    expect(env.fetchMock.mock.calls.map((c) => c[0])).toEqual(["/feed/all/2/", "/feed/all/3/", "/feed/all/4/"]);
    // Intermediate pages 2 and 3 did NOT overwrite ?page=4.
    expect(env.historyCalls).toEqual(["/?page=4"]);
    expect(env.list.children.map((li) => li.dataset.id)).toEqual(["p1", "p2", "p3", "p4"]);
    // Restored items skip entrance stagger and final batch scrolls into view.
    expect(env.list.children[1]!.classList.contains("stream-item--enter")).toBe(false);
    expect(env.list.children[3]!.scrolledWith).toEqual([{ behavior: "auto" }]);
  });

  it("handles ?page=99 overshoot cleanly, updating URL to last page and scrolling to last batch", async () => {
    const pages: Record<string, string> = {
      "/feed/all/2/": `<ol class="stream" data-next="/feed/all/3/">${storyItem("p2")}</ol>`,
      "/feed/all/3/": `<ol class="stream">${storyItem("p3")}</ol>`,
    };
    const env = bootInfinite({
      url: "https://wire.test/?page=99",
      html: `<ol class="stream" data-next="/feed/all/2/">${storyItem("p1")}</ol>`,
      fetchImpl: async (u) => ({ ok: true, text: async () => pages[u]! }),
    });
    await flush();

    expect(env.currentUrl).toBe("/?page=3");
    expect(env.end.dataset.state).toBe("done");
    expect(env.ioObserved).toBe(false);
    expect(env.list.children[2]!.scrolledWith).toEqual([{ behavior: "auto" }]);
  });

  it("clears want and pauses observer on error so scrolling offline does not burn auto-loads", async () => {
    let fail = true;
    const env = bootInfinite({
      url: "https://wire.test/?page=5",
      html: `<ol class="stream" data-next="/feed/all/2/">${storyItem("p1")}</ol>`,
      fetchImpl: async (u) => {
        if (u === "/feed/all/2/") return { ok: true, text: async () => `<ol class="stream" data-next="/feed/all/3/">${storyItem("p2")}</ol>` };
        if (fail) return { ok: false, text: async () => "" };
        return { ok: true, text: async () => `<ol class="stream" data-next="/feed/all/4/">${storyItem("p3")}</ol>` };
      },
    });
    await flush();

    // Failed on page 3: target ?page=5 preserved, state is error, observer disconnected.
    expect(env.currentUrl).toBe("/?page=5");
    expect(env.end.dataset.state).toBe("error");
    expect(env.btn.hidden).toBe(false);
    expect(env.btn.textContent).toBe("Try again");
    expect(env.ioObserved).toBe(false);

    // Scrolling offline does NOT auto-retry.
    env.triggerIO([{ isIntersecting: true }]);
    await flush();
    expect(env.fetchMock).toHaveBeenCalledTimes(2);

    // Recovering via "Try again" succeeds, resumes observer, and focuses first new headline link.
    fail = false;
    env.btn.dispatch("click");
    await flush();
    expect(env.end.dataset.state).toBe("idle");
    expect(env.ioObserved).toBe(true);
    const p3Link = env.list.children[2]!.querySelector("h2 a")!;
    expect(env.doc.activeElement).toBe(p3Link);
  });

  it("does not corrupt /page/5/?page=3 or mix ?page= into /page/5/ routes", async () => {
    const env = bootInfinite({
      url: "https://wire.test/page/5/?page=3",
      html: `<ol class="stream" data-next="/feed/all/6/">${storyItem("p5")}</ol>`,
      fetchImpl: async () => ({ ok: true, text: async () => `<ol class="stream" data-next="/feed/all/7/">${storyItem("p6")}</ol>` }),
    });
    await flush();

    // want (3) < nextPage (6), so no auto-restore fetch occurred.
    expect(env.fetchMock).not.toHaveBeenCalled();
    expect(env.currentUrl).toBe("/page/5/?page=3");

    // Normal scroll appends page 6 without overwriting /page/5/?page=3.
    env.triggerIO([{ isIntersecting: true }]);
    await flush();
    expect(env.fetchMock).toHaveBeenCalledWith("/feed/all/6/");
    expect(env.historyCalls).toEqual([]);
    expect(env.currentUrl).toBe("/page/5/?page=3");
  });

  it("dedupes safely (null-proto & missing keys), batches via adoptNode + DocumentFragment, caps stagger at 6, and skips 0-loaded announcement", async () => {
    const itemsHtml = [
      storyItem("constructor"), // prototype property name must work cleanly!
      storyItem("dup"),
      `<li class="stream-item"><span>No key item</span></li>`,
      ...Array.from({ length: 7 }, (_, i) => storyItem(`n${i}`)),
    ].join("");

    let call = 0;
    const env = bootInfinite({
      html: `<ol class="stream" data-next="/feed/all/2/">${storyItem("dup")}<li class="stream-item"><span>Init no key</span></li></ol>`,
      fetchImpl: async () => {
        call++;
        if (call === 1) return { ok: true, text: async () => `<ol class="stream" data-next="/feed/all/3/">${itemsHtml}</ol>` };
        // Second page has only duplicates -> added === 0.
        return { ok: true, text: async () => `<ol class="stream" data-next="/feed/all/4/">${storyItem("dup")}</ol>` };
      },
    });

    const beforeAppends = env.doc.appendCalls.filter((c) => c.target === env.list).length;
    // Latest observer entry [false, true] triggers load.
    env.triggerIO([{ isIntersecting: false }, { isIntersecting: true }]);
    await flush();

    const listAppends = env.doc.appendCalls.filter((c) => c.target === env.list);
    // Exactly 1 batched DocumentFragment append on list!
    expect(listAppends.length - beforeAppends).toBe(1);
    expect(listAppends.at(-1)!.args[0]).toBeInstanceOf(MockFragment);
    // Every added item was adopted (9 new items: constructor + no-key + n0..n6).
    expect(env.doc.adopted.length).toBe(9);
    // Stagger applied to indices 0..5 ONLY (capped at < 6).
    const addedLis = env.list.children.slice(2);
    expect(addedLis.length).toBe(9);
    for (let i = 0; i < 6; i++) {
      expect(addedLis[i]!.classList.contains("stream-item--enter")).toBe(true);
      expect(addedLis[i]!.dataset.enter).toBe(String(i));
    }
    for (let i = 6; i < 9; i++) {
      expect(addedLis[i]!.classList.contains("stream-item--enter")).toBe(false);
      expect(addedLis[i]!.dataset.enter).toBeUndefined();
    }
    expect(env.status.textContent).toBe("9 more stories loaded.");

    // Second fragment with 0 new items must NOT announce "0 more stories loaded."
    env.triggerIO([{ isIntersecting: true }]);
    await flush();
    expect(env.status.textContent).toBe("");
  });

  it("stops observing after 5 auto-loads, prefetches on button hover/focus without double-fetching, and focuses fallback li if no link exists", async () => {
    const env = bootInfinite({
      html: `<ol class="stream" data-next="/feed/all/2/">${storyItem("p1")}</ol>`,
      fetchImpl: async (u) => {
        const n = Number(u.match(/(\d+)/)![1]);
        const item = n === 7 ? `<li class="stream-item" data-id="p7"><p>No link story</p></li>` : storyItem(`p${n}`);
        return { ok: true, text: async () => `<ol class="stream" data-next="/feed/all/${n + 1}/">${item}</ol>` };
      },
    });

    // Latest entry false does not load.
    env.triggerIO([{ isIntersecting: true }, { isIntersecting: false }]);
    await flush();
    expect(env.fetchMock).not.toHaveBeenCalled();

    // 5 auto-loads -> stops observing and switches to "more" button.
    for (let i = 0; i < 5; i++) {
      env.triggerIO([{ isIntersecting: true }]);
      await flush();
    }
    expect(env.end.dataset.state).toBe("more");
    expect(env.btn.hidden).toBe(false);
    expect(env.ioObserved).toBe(false);
    expect(env.fetchMock).toHaveBeenCalledTimes(5);

    // Prefetch on pointerenter + focus only fetches /feed/all/7/ once, and click reuses it!
    env.btn.dispatch("pointerenter");
    env.btn.dispatch("focus");
    expect(env.fetchMock).toHaveBeenCalledTimes(6);
    expect(env.fetchMock).toHaveBeenLastCalledWith("/feed/all/7/");

    env.btn.dispatch("click");
    await flush();
    expect(env.fetchMock).toHaveBeenCalledTimes(6); // Reused prefetched promise!

    // Fallback focus on <li> with tabIndex = -1 when story has no accessible link.
    const p7 = env.list.children.at(-1)!;
    expect(p7.dataset.id).toBe("p7");
    expect(p7.tabIndex).toBe(-1);
    expect(env.doc.activeElement).toBe(p7);
  });

  it("clears failed prefetch cache cleanly so clicking 'More stories' retries fresh", async () => {
    let fail = true;
    const env = bootInfinite({
      html: `<ol class="stream" data-next="/feed/all/2/">${storyItem("p1")}</ol>`,
      fetchImpl: async (u) => {
        const n = Number(u.match(/(\d+)/)![1]);
        if (n === 7 && fail) return { ok: false, text: async () => "" };
        return { ok: true, text: async () => `<ol class="stream" data-next="/feed/all/${n + 1}/">${storyItem(`p${n}`)}</ol>` };
      },
    });
    for (let i = 0; i < 5; i++) {
      env.triggerIO([{ isIntersecting: true }]);
      await flush();
    }
    // Prefetch fails while offline -> cache cleared without unhandled rejection.
    env.btn.dispatch("pointerenter");
    await flush();
    expect(env.fetchMock).toHaveBeenCalledTimes(6);

    // Back online -> clicking "More stories" fetches /feed/all/7/ fresh and succeeds!
    fail = false;
    env.btn.dispatch("click");
    await flush();
    expect(env.fetchMock).toHaveBeenCalledTimes(7);
    expect(env.list.children.at(-1)!.dataset.id).toBe("p7");
  });
});
