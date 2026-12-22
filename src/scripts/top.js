// Top of the stream pages: story-ring "seen" marks, opening-photo pre-warming on ring intent, and
// the game-day kickoff countdown. Strict CSP: no inline styles, handlers, or raw innerHTML.
(() => {
  const d = document;
  const q = (s) => d.querySelector(s);
  const qa = (s, r) => r.querySelectorAll(s);

  // Story rings: grey out stories this browser has already opened in Quick, and warm the deck's
  // opening photo on pointer/focus intent so Safari/iOS/Firefox get a head start before navigation.
  const nav = q(".rings");
  if (nav) {
    try {
      const seen = new Set(JSON.parse(localStorage.getItem("fsw-quick"))?.seen);
      for (const r of qa("[data-id]", nav)) if (seen.has(r.dataset.id)) r.dataset.seen = "";
    } catch {}
    const warm = (e) => {
      const ds = e.target?.closest?.("[data-w]")?.dataset;
      if (!ds) return;
      const m = new Image();
      m.referrerPolicy = "no-referrer";
      if (ds.ws) (m.sizes = nav.dataset.sizes), (m.srcset = ds.ws);
      m.src = ds.w;
      delete ds.w;
    };
    // No pointerenter: sweeping the mouse across the strip would fetch every ring's photo, and
    // Chromium already prerenders on hover via speculation rules.
    for (const t of ["pointerdown", "focusin"]) nav.addEventListener(t, warm, true);
  }

  // Game-day banner: count down to kickoff (same rule as countdownParts in src/lib/dates.ts), read
  // "Underway" during the game, then hide the banner once the game is surely over.
  const cd = q("[data-kickoff]");
  const kickoff = cd && Date.parse(cd.dataset.kickoff);
  if (kickoff) {
    const H = 36e5;
    const D = 24 * H;
    const plural = (w, n) => w + (n === 1 ? "" : "s");
    let timer;
    const tick = () => {
      const left = kickoff - Date.now();
      if (left <= 0) {
        if (left < -4.5 * H) clearInterval(timer), ((cd.closest(".game") ?? cd).hidden = true);
        else cd.textContent = "Underway";
        return;
      }
      const big = left >= D;
      const step = big ? D : H;
      const a = (left / step) | 0;
      const b = ((left % step) / (big ? H : 6e4)) | 0;
      const [n0, n1] = qa(".cd-n", cd);
      const [u0, u1] = qa(".cd-u", cd);
      if (!n1 || !u1) return;
      n0.textContent = a;
      n1.textContent = b;
      u0.textContent = plural(big ? "day" : "hour", a);
      u1.textContent = big ? plural("hour", b) : "min";
    };
    tick();
    timer = setInterval(tick, 3e4);
  }
})();
