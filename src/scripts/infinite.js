// Infinite stream loader. Contract:
//   page:     <ol class="stream" data-next="/feed/all/2/"> <li class="stream-item">… </ol>
//             followed by a no-JS fallback link (or <nav class="pager">) to /page/2/.
//   fragment: GET data-next -> <!DOCTYPE html><ol class="stream" data-next="/feed/all/3/"><li class="stream-item">…</ol>
// Served from 'self' for CSP script-src 'self'; sets no inline styles, handlers, or raw untrusted HTML.
(() => {
  const d = document;
  const IO = window.IntersectionObserver;
  const qs = (p, s) => p.querySelector(s);
  const STREAM = "ol.stream";
  const list = qs(d, STREAM);
  if (!list || !IO) return;

  const ds = list.dataset;
  const addr = new URL(location.href);
  const sp = addr.searchParams;
  const pageOf = (u) => +u?.match(/\d+(?=\/?$)/) | 0;
  const seen = Object.create(null);
  const fb = list.nextElementSibling;
  const nl = fb?.rel == "next" ? fb : fb && qs(fb, "a[rel=next]");
  const end = d.createElement("div");
  const ERR = "error";
  const MS = " more stories";

  let left = 5;
  let busy;
  let target;
  let cache;
  const np = pageOf(ds.next);
  let want = +sp.get("page") | 0;
  want = np && want >= np ? want : 0;

  // Hide only a[rel="next"] so "Newer stories" (a[rel="prev"]) stays visible on /page/N/.
  if (nl) nl.hidden = true;
  end.className = "stream-end";
  end.innerHTML = "<div class=stream-skel aria-hidden=true></div><p role=status></p><button type=button></button>";
  list.after(end);

  const [, status, btn] = end.children;
  const mark = (li) => {
    const k = li.dataset.id || qs(li, "a")?.href;
    return k && (seen[k] ? 1 : !(seen[k] = 1));
  };
  const show = (st, msg = "") => {
    end.dataset.state = st;
    status.textContent = msg;
    btn.hidden = st != ERR && st != "more";
    btn.textContent = st == ERR ? "Try again" : "More stories";
  };
  const req = (u) =>
    fetch(u).then((r) => {
      if (!r.ok) throw 0;
      return r.text();
    });
  const pre = () => {
    const u = ds.next;
    if (u && !busy && cache?.u != u) cache = { u, p: req(u).catch(() => (cache = "")) };
  };
  const load = async (fromBtn) => {
    const u = ds.next;
    if (busy || !u) return;
    busy = 1;
    io.disconnect();
    show("loading", "Loading" + MS + "…");
    try {
      const p = cache?.u == u ? cache.p : req(u);
      cache = 0;
      const src = qs(new DOMParser().parseFromString(await p, "text/html"), STREAM);

      const frag = d.createDocumentFragment();
      let added = 0;
      let first;
      for (let li of [...src.children]) {
        if (mark(li)) continue;
        li = d.adoptNode(li);
        if (!want && added < 6) {
          li.classList.add("stream-item--enter");
          li.dataset.enter = added;
        }
        frag.append(li);
        first ||= li;
        added++;
      }
      list.append(frag);
      if (first) target = first;

      const next = src.dataset.next;
      next ? (ds.next = next) : delete ds.next;

      const page = pageOf(u);
      if (page && !/\/page\/\d/.test(addr.pathname) && (!want || !next || page >= want)) {
        sp.set("page", page);
        history.replaceState(history.state, "", addr);
      }

      busy = 0;
      next
        ? (left && io.observe(end), show(left ? "idle" : "more", added ? added + MS + " loaded." : ""))
        : show("done", "You're all caught up.");

      if (fromBtn && first) {
        (qs(first, "a:not([aria-hidden])") || ((first.tabIndex = -1), first)).focus();
      }

      if (want) {
        if (next && page && page < want) load();
        else {
          want = 0;
          target?.scrollIntoView({ behavior: "auto" });
        }
      }
    } catch {
      busy = want = 0;
      show(ERR, "Couldn't load" + MS + ".");
      if (fromBtn) btn.focus();
    }
  };
  const io = new IO(
    (es) => {
      if (es.at(-1)?.isIntersecting && left && !busy) {
        left--;
        load();
      }
    },
    { rootMargin: "1200px 0px" },
  );
  const on = (ev, fn) => btn.addEventListener(ev, fn);

  for (const li of list.children) mark(li);
  on("click", () => load(1));
  on("pointerenter", pre);
  on("focus", pre);
  show(ds.next ? (io.observe(end), "idle") : "done");
  if (want) load();
})();
