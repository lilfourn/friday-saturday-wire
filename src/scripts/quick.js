// Quick mode: progressive enhancement for a CSS scroll-snap reel. Without this file the reel still
// swipes and every page links to the next. This adds keys, the counter and progress bar, "new
// since your last visit", post-LCP & intent-gated image warming with pre-decode, and loads the
// next page's cards before the reader reaches the end. Scrolling uses the reel's CSS
// scroll-behavior, so quick.css handles reduced motion.
(() => {
  const d = document;
  const $ = (s, r = d) => r.querySelector(s);
  const $$ = (s, r = d) => [...r.querySelectorAll(s)];
  const on = (t, e, f, o) => t.addEventListener?.(e, f, o);
  const reel = $("#reel");
  const end = $("#end");
  const count = $(".count b");
  const bar = $(".prog");
  const chip = $(".new");
  const navs = $$("[data-go]");
  const next = $("[data-next]", end);
  const KEYS = { ArrowDown: 1, j: 1, PageDown: 1, ArrowUp: -1, k: -1, PageUp: -1 };
  const STORE = "fsw-quick";
  const KEEP = 600;
  // Load the next page once the reader is this many cards from the end card.
  const AHEAD = 6;
  // Keep this many upcoming photo cards hydrated and decoded ahead of the reader.
  const WARM = 4;

  let state = {};
  try {
    state = JSON.parse(localStorage.getItem(STORE)) || {};
  } catch {}
  const seen = new Set(Array.isArray(state.seen) ? state.seen : []);
  const lastVisit = +state.visit || 0;
  // A speculative prerender (hover/touch on a ring) must not mark cards seen or move the visit
  // time; write once the page is actually shown (the event fires once; addEventListener dedupes).
  const save = () => {
    if (d.prerendering) return on(d, "prerenderingchange", save);
    try {
      localStorage.setItem(STORE, JSON.stringify({ visit: Date.now(), seen: [...seen].slice(-KEEP) }));
    } catch {}
  };

  let cards;
  let idxOf;
  const sync = () => {
    cards = $$(".card", reel);
    idxOf = new Map(cards.map((c, i) => [c, i]));
  };
  sync();
  let current = -1;
  let want = -1;
  let loading = 0;
  let fresh = 0;
  let warmed = 0;
  let savedOnce = 0;
  let near = [];
  const jump = (c) => reel.scrollTo({ top: c.offsetTop, behavior: "instant" });

  // Hydrate deferred card images on demand: set fetchPriority before src/srcset so the browser
  // queues at the right priority, then pre-decode off the main thread so swipes paint in 0ms.
  const hydrate = (c, prio) => {
    const m = c && $("img", c);
    if (!m) return;
    if (prio) m.fetchPriority = prio;
    const ds = m.dataset;
    for (const k of ["srcset", "src"]) if (ds[k]) (m[k] = ds[k]), delete ds[k];
    m.decode?.().catch(() => {});
    return m;
  };
  const warm = (i) => {
    let n = 0;
    for (let j = i + 1; j < cards.length && n < WARM; j++) if (hydrate(cards[j], n ? "low" : "high")) n++;
    for (let j = i - 1; j >= 0; j--) if (hydrate(cards[j], "low")) break;
  };
  const unlock = () => {
    if (!warmed) {
      warmed = 1;
      if (current >= 0) warm(current);
    }
  };

  // A story is new when it changed after the last visit and this browser has not shown it.
  const markNew = (list) => {
    if (!lastVisit) return;
    for (const c of list) {
      const ds = c.dataset;
      if (ds.id && !seen.has(ds.id) && +ds.t > lastVisit) (ds.new = ""), fresh++;
    }
  };
  markNew(cards);
  const hashCard = location.hash.startsWith("#s-") ? d.getElementById(location.hash.slice(1)) : 0;
  const start = Math.max(0, cards.findIndex((c) => c.dataset.new !== undefined));
  if (hashCard) {
    hydrate(hashCard, "high");
  } else if (fresh) {
    $("b", chip).textContent = fresh;
    chip.hidden = false;
    if (start) hydrate(cards[start], "high"), jump(cards[start]);
  }

  function load() {
    const nds = next?.dataset;
    if (loading || !nds?.next) return;
    loading = 1;
    fetch(nds.next)
      .then((r) => (r.ok ? r.text() : Promise.reject(r.status)))
      .then((html) => {
        const list = $(".cards", new DOMParser().parseFromString(html, "text/html"));
        const added = $$(".card", list);
        markNew(added);
        const shown = cards[current];
        const onEnd = shown === end;
        end.before(...added);
        sync();
        current = idxOf.get(shown) ?? -1;
        for (const c of added) io.observe(c);
        // After a layout change a snap container re-snaps to the card it was on (CSS Scroll Snap
        // "re-snapping"), which would keep the end card in view with the new cards above it.
        if (onEnd && added.length) jump(added[0]);
        const lds = list.dataset;
        if (lds.next) {
          nds.next = lds.next;
          next.href = lds.page;
        } else {
          delete nds.next;
          $(".end-more", end).hidden = true;
          $(".end-done", end).hidden = false;
        }
        if (warmed && current >= 0) warm(current);
      })
      // The link on the end card still opens the next page; the next card shown tries again.
      .catch(() => {})
      .finally(() => (loading = 0));
  }

  function activate(i) {
    if (i === want) want = -1;
    if (i < 0 || i === current) return;
    if (current >= 0) warmed = 1;
    current = i;
    const card = cards[i];
    const ds = card.dataset;
    // The end card counts the stories loaded so far: all of them once the deck is complete.
    const n = ds.i === undefined ? cards.length - 1 : +ds.i + 1;
    count.textContent = n;
    bar.value = n;
    navs[0].disabled = !i;
    navs[1].disabled = i === cards.length - 1;
    if (i !== start) chip.hidden = true;
    for (const c of near) delete c.dataset.near;
    near = cards.slice(Math.max(0, i - 1), i + 2);
    for (const c of near) c.dataset.near = "";
    const m = hydrate(card, "high");
    if (warmed) warm(i);
    // Never compete with the active card's LCP photo; once it loads (or if text-only), warm ahead.
    // unlock() runs once, so the listeners need no { once }.
    else if (!m || m.complete) unlock();
    else for (const ev of ["load", "error"]) on(m, ev, unlock);
    if (!savedOnce || (ds.id && !seen.has(ds.id))) {
      if (ds.id) seen.add(ds.id);
      savedOnce = 1;
      save();
    }
    if (i >= cards.length - 1 - AHEAD) load();
  }

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (e.isIntersecting) activate(idxOf.get(e.target) ?? -1);
    },
    { root: reel, threshold: 0.6 },
  );
  for (const c of cards) io.observe(c);
  if (!cards.length) save();

  function go(step) {
    unlock();
    want = Math.max(0, Math.min(cards.length - 1, (want < 0 ? current : want) + step));
    reel.scrollTo({ top: cards[want].offsetTop });
    cards[want].focus({ preventScroll: true });
  }

  on(d, "keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key;
    if (k === "Escape") location.href = $(".close").href;
    const step = KEYS[k] || (k === " " && !e.target.closest("button, a") && (e.shiftKey ? -1 : 1));
    if (!step) return;
    e.preventDefault();
    go(step);
  });

  for (const t of ["touchstart", "pointerdown", "wheel"]) on(reel, t, () => ((want = -1), unlock()), { passive: true });
  for (const b of navs) on(b, "click", () => go(+b.dataset.go));
})();
