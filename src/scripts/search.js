// Bespoke Pagefind search client on /pagefind/pagefind.js.
// Served as an ES module from 'self' for strict CSP; zero inline styles, handlers, or raw innerHTML.
const d = document;
const P = "search-";
const $ = (s) => d.getElementById(s ? P + s : "search");
const root = $();
const input = $("input");
const resultsEl = $("results");

if (root && input && resultsEl) {
  const ENT = { amp: "&", lt: "<", gt: ">", quot: '"' };
  const SECS = { __proto__: null, "texas-football": "Longhorns", westlake: "Westlake", "texas-athletics": "Texas Sports" };
  const dec = (s) => (s || "").replace(/&(amp|lt|gt|quot|apos|#39|#x27);/gi, (_, g) => ENT[g.toLowerCase()] || "'");
  const strip = (s) => dec(s).replace(/\s*\|\s*Friday & Saturday Wire$/i, "").trim();

  const qa = (n, s) => n.querySelectorAll(s);
  const box = root.querySelector(".search-box");
  const clearBtn = $("clear");
  const statusEl = $("status");
  const moreBtn = $("more");
  const filters = qa(root, ".search-filter");
  const u = new URL(location.href);
  const sp = u.searchParams;

  let pfProm;
  let sec = "";
  let reqId = 0;
  let timer;
  let items = [];
  let shown = 0;
  let active = -1;
  const cache = Object.create(null);

  const mk = (t, c, txt) => {
    const n = d.createElement(t);
    if (c) n.className = c;
    if (txt) n.textContent = txt;
    return n;
  };
  const span = (c, txt) => mk("span", P + c, txt);
  const on = (n, ev, fn, opts) => n.addEventListener(ev, fn, opts);
  const links = () => qa(resultsEl, "a");

  const PF = "/pagefind/pagefind.js";
  const getPf = () =>
    (pfProm ||= import(/* @vite-ignore */ PF)
      .then(async (pf) => {
        await pf.init?.();
        return pf;
      })
      .catch((e) => {
        pfProm = 0;
        throw e;
      }));

  const setState = (st, msg = "") => {
    root.dataset.state = st;
    for (const n of ["idle", "skel", "results", "empty", "error"]) $(n).hidden = st != (n == "skel" ? "loading" : n);
    if (st != "results") moreBtn.hidden = true;
    statusEl.textContent = msg;
  };

  const syncBox = () => box?.toggleAttribute("data-has-query", !(clearBtn.hidden = !input.value));

  const syncFilters = () => filters.forEach((b) => b.setAttribute("aria-pressed", b.dataset.section == sec));

  const move = (delta) => {
    const all = links();
    const n = all.length;
    if (!n) return;
    delete all[active]?.dataset.active;
    const el = all[(active = active < 0 ? (delta > 0 ? 0 : n - 1) : (active + delta + n) % n)];
    el.dataset.active = "true";
    el.scrollIntoView?.({ block: "nearest" });
  };

  const render = (focus) => {
    const frag = d.createDocumentFragment();
    let first;
    items.slice(shown, (shown += 15)).forEach((it, off) => {
      const li = mk("li", P + "item" + (off < 6 ? " stream-item--enter" : ""));
      if (off < 6) li.dataset.enter = off;
      const a = mk("a", P + "link");
      a.href = it.u;
      if (it.s) a.append(span("kicker", it.s));
      a.append(span("title", it.t));
      if (it.e) {
        const ex = span("excerpt");
        it.e.split(/(<mark>[\s\S]*?<\/mark>)/gi).forEach((p, i) => {
          const t = dec(i & 1 ? p.slice(6, -7) : p);
          if (t) ex.append(i & 1 ? mk("mark", 0, t) : d.createTextNode(t));
        });
        a.append(ex);
      }
      li.append(a);
      frag.append(li);
      first ||= a;
    });
    resultsEl.append(frag);
    moreBtn.hidden = shown >= items.length;
    if (focus) first?.focus();
  };

  const search = async (q, my) => {
    timer = 0;
    q ? sp.set("q", q) : sp.delete("q");
    sec ? sp.set("section", sec) : sp.delete("section");
    history.replaceState(history.state, "", u);
    if (!q) return setState("idle");
    const ck = sec + "\0" + q;
    let pf;
    try {
      let list = cache[ck];
      if (!list) {
        pf = await getPf();
        if (my != reqId) return;
        const res = await pf.search(q, sec ? { filters: { section: sec } } : undefined);
        if (my != reqId) return;
        const pages = await Promise.all(res.results.map((r) => r.data()));
        if (my != reqId) return;

        // Unwrap #story- sub_results, dedupe by URL, and blend Pagefind relevance with page recency.
        const seen = new Set();
        const stories = [];
        const fallbacks = [];
        const add = (arr, raw, pt, f, pr) => {
          let url = (raw.url || "").replace(/\/index\.html(?=#|$)/, "/");
          if (!/^(\/|https?:)/i.test(url)) url = "/";
          if (seen.has(url)) return;
          seen.add(url);
          let t = strip(raw.title || pt || url);
          if (pt && t.startsWith(pt)) t = t.slice(pt.length).match(/^\s*[-–—:|·]\s*(.+)/)?.[1] || t;
          const ex = raw.excerpt || "";
          const sc =
            raw.weighted_locations?.reduce((a, w) => a + (w.balanced_score || w.weight || 1), 0) ||
            ex.split(/<mark>/i).length - 1;
          arr.push({
            u: url,
            t,
            e: ex,
            s: SECS[url.split("/")[1]] || f?.section?.[0] || "",
            r: (1 / (1 + pr * 0.08) + (sc > 8 ? 8 : sc) * 0.06) * (1 + 2.5 * (+url.match(/page\/(\d+)/)?.[1] || 1) ** -0.5),
          });
        };
        pages.forEach((p, pr) => {
          const pt = strip(p?.meta?.title);
          const subs = p?.sub_results?.filter((s) => s?.url?.includes("#story-"));
          if (subs?.length) for (const s of subs) add(stories, s, pt, p.filters, pr);
          else if (p?.url) add(fallbacks, p, pt, p.filters, pr);
        });
        list = cache[ck] = [...stories.sort((a, b) => b.r - a.r), ...fallbacks];
      }
      items = list;
      const tail = ` for "${q}"${sec ? " in " + sec : ""}.`;
      if (!items.length) return setState("empty", "No results" + tail);
      render();
      setState("results", `${items.length} result${items.length - 1 ? "s" : ""}${tail}`);
    } catch {
      if (my != reqId) return;
      // Pagefind caches failed metadata initialization until destroy() completes.
      if (pf?.destroy) pfProm = pf.destroy().then(() => pf);
      setState("error", "Couldn't load search.");
    }
  };

  const run = (rawQ, debounce) => {
    clearTimeout(timer);
    const my = ++reqId;
    resultsEl.textContent = "";
    items = [];
    shown = 0;
    active = -1;
    const q = rawQ.trim();
    if (q) setState("loading", "Searching…");
    if (q && debounce) timer = setTimeout(() => search(q, my), 140);
    else search(q, my);
  };

  const setQuery = (v, focus) => {
    input.value = v;
    syncBox();
    run(v);
    if (focus) input.focus();
  };

  on(input, "input", () => {
    syncBox();
    run(input.value, true);
  });

  on(input, "keydown", (e) => {
    const k = e.key;
    const pd = () => e.preventDefault();
    const dir = k == "ArrowDown" ? 1 : k == "ArrowUp" ? -1 : 0;
    if (dir && !resultsEl.hidden) {
      pd();
      move(dir);
    } else if (k == "Enter") {
      const hit = links()[active];
      if (hit || timer) {
        pd();
        hit ? hit.click() : run(input.value);
      }
    } else if (k == "Escape") {
      input.value ? (pd(), setQuery("")) : input.blur();
    }
  });

  on(root, "click", (e) => {
    const btn = e.target?.closest?.("button");
    if (!btn) return;
    const ds = btn.dataset;
    if (btn == clearBtn) setQuery("", 1);
    else if (btn == moreBtn) render(1);
    else if (btn.id == P + "retry") run(input.value);
    else if ("section" in ds) {
      sec = ds.section;
      syncFilters();
      run(input.value);
    } else if ("query" in ds) setQuery(ds.query, 1);
  });

  const initSec = sp.get("section");
  for (const b of filters) if (b.dataset.section == initSec) sec = initSec;
  syncFilters();

  const initQ = sp.get("q")?.trim();
  if (initQ) setQuery(initQ);
  else {
    syncBox();
    setState("idle");
    // Lazy-warm Pagefind on first user intent (avoiding 75KB+ WASM/JS on idle load).
    const warm = () => getPf().catch(() => {});
    const once = { once: true };
    on(input, "focus", warm, once);
    on(root, "pointerdown", warm, once);
  }
}
