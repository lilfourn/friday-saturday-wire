// Site-wide progressive enhancements: menu drawer, '/' search shortcut, image fade/fallback,
// tight-margin lazy hydration for far-offscreen thumbs, zero-scroll-listener sentinel observers,
// and midnight CT game badge sync. Strict CSP: no inline styles, handlers, or raw innerHTML.
(() => {
  const d = document;
  const w = window;
  const root = d.documentElement;
  const IO = w.IntersectionObserver;
  const q = (s) => d.querySelector(s);
  const qa = (s) => d.querySelectorAll(s);
  const on = (t, ev, fn, cap) => t.addEventListener(ev, fn, cap);
  root.dataset.js = "";

  const menu = q(".menu");
  const summary = q(".menu summary");
  on(d, "click", (e) => {
    if (menu?.open && (!menu.contains(e.target) || e.target.closest("a")?.href)) menu.open = false;
  });

  on(d, "keydown", (e) => {
    if (e.key === "Escape" && menu?.open) {
      menu.open = false;
      summary?.focus();
    } else if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const el = d.activeElement;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName) || el?.isContentEditable) return;
      e.preventDefault();
      const input = d.getElementById("search-input");
      if (input) input.focus(), input.select?.();
      else location.href = "/search/";
    }
  });

  // Image fade-in (non-lead .thumb img only; never touches LCP .media img), tight-margin lazy
  // hydration for far-offscreen thumbs (<noscript> provides no-JS fallback), and broken fallback.
  const THUMB = ".thumb img";
  const IMGS = ".thumb img,.media img,.ring img";
  const broken = (el) => {
    // A story ring without its picture is dropped; a story keeps its placeholder box.
    const ring = el?.closest?.(".rings li");
    if (ring) return void (ring.hidden = true);
    const box = el?.closest?.(".thumb,.media");
    if (box) box.dataset.broken = "";
  };
  const hydrate = (m) => {
    for (const k of ["srcset", "src"]) if (m.dataset[k]) (m[k] = m.dataset[k]), delete m.dataset[k];
  };
  const lazy = [];
  for (const img of qa(IMGS)) {
    if (img.dataset.src) lazy.push(img);
    else if (img.complete) {
      img.naturalWidth || broken(img);
      continue;
    }
    if (img.matches(THUMB)) img.dataset.img = "pending";
  }
  if (lazy.length) {
    const imgIO = IO && new IO((es) => es.forEach((e) => e.isIntersecting && (imgIO.unobserve(e.target), hydrate(e.target))), { rootMargin: "50px 0px" });
    for (const m of lazy) imgIO ? imgIO.observe(m) : hydrate(m);
  }
  on(d, "load", (e) => e.target?.matches?.(THUMB) && (e.target.dataset.img = "loaded"), true);
  on(d, "error", (e) => e.target?.matches?.(IMGS) && broken(e.target), true);

  // Zero scroll listeners: observe .scroll-sentinel (fallback .mast-top) for sticky shadow and Back-to-Top.
  const sent = q(".scroll-sentinel") || q(".mast-top");
  const topBtn = q(".to-top");
  if (topBtn) {
    on(topBtn, "click", () =>
      w.scrollTo({ top: 0, behavior: w.matchMedia?.("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth" }),
    );
  }
  if (sent && IO) {
    const watch = (fn, px) =>
      new IO((es) => es.length && fn(es[es.length - 1].isIntersecting), { rootMargin: `${px}px 0px 0px 0px` }).observe(sent);
    watch((hit) => (hit ? delete root.dataset.scrolled : (root.dataset.scrolled = "true")), 60);
    if (topBtn) {
      watch((hit) => ((topBtn.hidden = hit) ? delete topBtn.dataset.show : (topBtn.dataset.show = "true")), 900);
    }
  }

  // Optional midnight CT rollover sync for [data-game-date] countdown badges.
  const badges = qa("[data-game-date]");
  if (badges.length) {
    try {
      const day = (s) => Date.parse(`${s}T00:00:00Z`);
      const now = day(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date()));
      for (const b of badges) {
        const diff = Math.round((day(b.dataset.gameDate) - now) / 864e5);
        if (Number.isNaN(diff)) continue;
        if (!(b.hidden = diff < 0)) {
          b.dataset.badgeKind = diff ? (diff === 1 ? "tomorrow" : "upcoming") : "today";
          b.textContent = diff ? (diff === 1 ? "Tomorrow" : `In ${diff} days`) : "Game day";
        }
      }
    } catch {}
  }
})();
