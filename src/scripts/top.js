// Top of the stream pages: story-ring "seen" marks and the game-day kickoff countdown. Strict CSP:
// no inline styles, handlers, or raw innerHTML.
(() => {
  const d = document;
  const q = (s) => d.querySelector(s);
  const qa = (s) => d.querySelectorAll(s);

  // Story rings: grey out stories this browser has already opened in Quick (quick.js keeps the list).
  const rings = qa(".ring[data-id]");
  if (rings.length) {
    try {
      const seen = new Set(JSON.parse(localStorage.getItem("fsw-quick"))?.seen);
      for (const r of rings) if (seen.has(r.dataset.id)) r.dataset.seen = "";
    } catch {}
  }

  // Game-day banner: count down to kickoff (same rule as countdownParts in src/lib/dates.ts), read
  // "Underway" during the game, then hide the banner once the game is surely over.
  const cd = q("[data-kickoff]");
  const kickoff = cd ? Date.parse(cd.dataset.kickoff) : NaN;
  if (cd && !Number.isNaN(kickoff)) {
    const H = 36e5;
    const D = 24 * H;
    const unit = (n, one, many) => (n === 1 ? one : many);
    let timer;
    const tick = () => {
      const left = kickoff - Date.now();
      if (left <= 0) {
        if (left < -4.5 * H) clearInterval(timer), (cd.closest(".game").hidden = true);
        else cd.textContent = "Underway";
        return;
      }
      const big = left >= D;
      const a = Math.floor(left / (big ? D : H));
      const b = Math.floor((left % (big ? D : H)) / (big ? H : 6e4));
      const nums = cd.querySelectorAll(".cd-n");
      const units = cd.querySelectorAll(".cd-u");
      if (nums.length !== 2 || units.length !== 2) return;
      nums[0].textContent = a;
      nums[1].textContent = b;
      units[0].textContent = big ? unit(a, "day", "days") : unit(a, "hour", "hours");
      units[1].textContent = big ? unit(b, "hour", "hours") : "min";
    };
    tick();
    timer = setInterval(tick, 3e4);
  }
})();
