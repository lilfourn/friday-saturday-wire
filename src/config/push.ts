/**
 * Web Push settings shared by the page script, the Worker and scripts/send-alerts.ts.
 *
 * The VAPID public key identifies this site to browser push services. Its private half is the
 * VAPID_PRIVATE_KEY repository secret, used only by the send step. Changing the pair cuts off
 * every existing subscriber until they turn alerts on again.
 */
export const VAPID_PUBLIC_KEY = "BDewrWmLeaqz8XtEa1xFlBmtkJud3k_g5loPY0LVHrhbRAa7YZRZ7b6LFXBYa9U5P_934tGR627V6mb6KMLAylw";

/**
 * The PUSH_SUBSCRIPTIONS KV namespace. wrangler.jsonc binds the same id for the Worker; a test
 * keeps the two in step, so scripts/send-alerts.ts never has to parse JSONC.
 */
export const PUSH_KV_NAMESPACE_ID = "ad4e81dd0e984215ae8668bfed771c93";

/** Browser push services the Worker accepts subscriptions for. */
export const PUSH_SERVICE_HOSTS = [
  "fcm.googleapis.com",
  "push.apple.com",
  "push.services.mozilla.com",
  "notify.windows.com",
] as const;

export function isPushServiceHost(host: string): boolean {
  return PUSH_SERVICE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}
