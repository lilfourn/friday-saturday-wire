// Push alerts: the switch on /alerts/ and, in the Home Screen app, a one-time prompt under the
// masthead. The service worker (public/sw.js) is registered only where alerts can be turned on,
// so ordinary visits load nothing extra. Strict CSP: no inline styles, handlers or innerHTML.
import { VAPID_PUBLIC_KEY } from "../config/push";

const DISMISSED = "fsw-alerts-prompt";

/** The VAPID key as the bytes PushManager.subscribe wants. */
export function keyBytes(base64url) {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/**
 * What the switch can do here:
 * - "setup": the site has no VAPID key yet
 * - "install": iPhone or iPad in Safari, where alerts need the Home Screen app
 * - "unsupported": no Web Push in this browser
 * - "blocked": the reader denied notifications
 * - "ready": can be turned on or off
 */
export function alertSupport({ key, push, ios, standalone, permission }) {
  if (!key) return "setup";
  if (!push) return ios && !standalone ? "install" : "unsupported";
  if (permission === "denied") return "blocked";
  return "ready";
}

export const MESSAGES = {
  setup: "Alerts aren't available yet.",
  install: "On iPhone or iPad, tap Share, then Add to Home Screen. Open the site from your Home Screen and turn alerts on here.",
  unsupported: "This browser can't show alerts.",
  blocked: "Notifications are blocked for this site. Allow them in your settings, then come back.",
  on: "On. You'll get final scores and the day's biggest stories, a few a day at most.",
  off: "Off.",
  busy: "One moment…",
  failed: "Couldn't change alerts. Try again.",
};

/**
 * Runs `start` once and shares its promise, but forgets a rejected one so the next call tries
 * again: one failed service-worker registration must not break the switch until a reload.
 */
export function onceUntilFailure(start) {
  let pending;
  return () =>
    (pending ??= start().catch((error) => {
      pending = undefined;
      throw error;
    }));
}

function init() {
  const d = document;
  const nav = navigator;
  const controls = [...d.querySelectorAll("[data-alerts]")];
  const prompt = d.querySelector("[data-alerts-prompt]");
  if (!controls.length && !prompt) return;

  const standalone = matchMedia("(display-mode: standalone)").matches || nav.standalone === true;
  const ios = /iP(hone|ad|od)/.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
  const push = "serviceWorker" in nav && "PushManager" in window && "Notification" in window;
  const support = () =>
    alertSupport({ key: VAPID_PUBLIC_KEY, push, ios, standalone, permission: push ? Notification.permission : "default" });

  const ready = onceUntilFailure(() => nav.serviceWorker.register("/sw.js").then(() => nav.serviceWorker.ready));
  const current = async () => (await (await ready()).pushManager.getSubscription()) ?? undefined;
  const post = (path, body) =>
    fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    });

  const render = (state) => {
    for (const el of controls) {
      const button = el.querySelector("[data-alerts-toggle]");
      const status = el.querySelector("[data-alerts-status]");
      el.dataset.state = state;
      if (status) status.textContent = MESSAGES[state] ?? "";
      if (button) {
        button.hidden = !["on", "off", "busy", "failed"].includes(state);
        button.disabled = state === "busy";
        button.textContent = state === "on" ? "Turn off alerts" : "Turn on alerts";
        button.setAttribute("aria-pressed", String(state === "on"));
      }
    }
  };

  const turnOn = async () => {
    // Ask first, straight from the tap: Safari only shows the prompt for a user gesture.
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return permission === "denied" ? "blocked" : "off";
    const reg = await ready();
    const subscription =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) }));
    try {
      await post("/api/push/subscribe", { subscription: subscription.toJSON() });
    } catch (error) {
      await subscription.unsubscribe().catch(() => {});
      throw error;
    }
    return "on";
  };

  const turnOff = async () => {
    const subscription = await current();
    if (subscription) {
      const { endpoint } = subscription;
      await subscription.unsubscribe();
      await post("/api/push/unsubscribe", { endpoint }).catch(() => {});
    }
    return "off";
  };

  let busy = false;
  const toggle = async (want) => {
    if (busy) return;
    busy = true;
    render("busy");
    let state;
    try {
      state = await (want === "on" ? turnOn() : turnOff());
    } catch {
      state = "failed";
    }
    busy = false;
    render(state);
    return state;
  };

  if (support() !== "ready") {
    render(support());
    return;
  }

  const hidePrompt = () => {
    if (!prompt) return;
    prompt.hidden = true;
    try {
      localStorage.setItem(DISMISSED, "1");
    } catch {}
  };
  let dismissed = false;
  try {
    dismissed = localStorage.getItem(DISMISSED) === "1";
  } catch {}
  // Away from /alerts/, only the Home Screen app offers alerts, once. Nothing is registered otherwise.
  if (!controls.length && (!standalone || dismissed || Notification.permission !== "default")) return;

  current()
    .then((sub) => {
      render(sub ? "on" : "off");
      if (prompt && standalone && !sub && Notification.permission === "default" && !dismissed) prompt.hidden = false;
    })
    .catch(() => render("off"));

  for (const el of controls) {
    el.querySelector("[data-alerts-toggle]")?.addEventListener("click", () =>
      toggle(el.dataset.state === "on" ? "off" : "on"),
    );
  }
  prompt?.querySelector("[data-alerts-toggle]")?.addEventListener("click", async () => {
    const state = await toggle("on");
    if (state === "on" || state === "blocked") hidePrompt();
  });
  prompt?.querySelector("[data-alerts-dismiss]")?.addEventListener("click", hidePrompt);
}

if (typeof document !== "undefined") init();
