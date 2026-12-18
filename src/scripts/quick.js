// Quick mode: progressive enhancement for a CSS scroll-snap reel. Without this file the reel still
// swipes and every page links to the next. This adds keys, the counter and progress bar, "new
// since your last visit", intent-gated image warming, and loads the next page's cards before
// the reader reaches the end. Scrolling uses the reel's CSS scroll-behavior, so quick.css handles
// reduced motion.
(() => {
  const d = document;
  const $ = (s, r = d) => r.querySelector(s);
  const $$ = (s, r = d) => [...r.querySelectorAll(s)];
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
  const AHEAD = 4;

  let state = { visit: 0, seen: [] };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE));
    if (saved && Array.isArray(saved.seen)) state = saved;
  } catch {}
  const seen = new Set(state.seen);
  const lastVisit = +state.visit || 0;
  const save = () => {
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
  const jump = (c) => reel.scrollTo({ top: c.offsetTop, behavior: "instant" });

  // A story is new when it changed after the last visit and this browser has not shown it.
  const markNew = (list) => {
    if (!lastVisit) return;
    for (const c of list) {
      if (c.dataset.id && !seen.has(c.dataset.id) && +c.dataset.t > lastVisit) {
        c.dataset.new = "";
        fresh++;
      }
    }
  };
  markNew(cards);
  const start = Math.max(0, cards.findIndex((c) => c.dataset.new !== undefined));
  if (fresh) {
    $("b", chip).textContent = fresh;
    chip.hidden = false;
    if (start) jump(cards[start]);
  }

  // Hydrate deferred card images on demand (active card immediately; next 2 on interaction/advance).
  const hydrate = (c, prio) => {
    const m = c && $("img", c);
    if (!m) return;
    for (const k of ["srcset", "src"]) if (m.dataset[k]) (m[k] = m.dataset[k]), delete m.dataset[k];
    if (prio) m.fetchPriority = prio;
  };
  const warm = (i) => {
    for (const c of cards.slice(i + 1, i + 3)) hydrate(c, "low");
  };
  const unlock = () => {
    if (!warmed) {
      warmed = 1;
      if (current >= 0) warm(current);
    }
  };

  function load() {
    const url = next?.dataset.next;
    if (loading || !url) return;
    loading = 1;
    fetch(url)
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
        if (list.dataset.next) {
          next.dataset.next = list.dataset.next;
          next.href = list.dataset.page;
        } else {
          delete next.dataset.next;
          $(".end-more", end).hidden = true;
          $(".end-done", end).hidden = false;
        }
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
    // The end card counts the stories loaded so far: all of them once the deck is complete.
    const n = card.dataset.i === undefined ? cards.length - 1 : +card.dataset.i + 1;
    count.textContent = n;
    bar.value = n;
    navs[0].disabled = !i;
    navs[1].disabled = i === cards.length - 1;
    if (i !== start) chip.hidden = true;
    hydrate(card, "high");
    if (warmed) warm(i);
    if (!savedOnce || (card.dataset.id && !seen.has(card.dataset.id))) {
      if (card.dataset.id) seen.add(card.dataset.id);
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

  d.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key;
    if (k === "Escape") location.href = $(".close").href;
    const step = KEYS[k] || (k === " " && !e.target.closest("button, a") && (e.shiftKey ? -1 : 1));
    if (!step) return;
    e.preventDefault();
    go(step);
  });

  for (const t of ["touchstart", "wheel"]) reel.addEventListener(t, () => ((want = -1), unlock()), { passive: true });
  for (const b of navs) b.addEventListener("click", () => go(+b.dataset.go));

})();
