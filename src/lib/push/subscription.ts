import { isPushServiceHost } from "../../config/push";

/** A browser's PushSubscription as JSON, the only thing stored about a subscriber. */
export interface StoredSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;
const MAX_ENDPOINT = 800;

/** Decoded bytes of a base64url string, or undefined when it isn't one. */
export function base64UrlBytes(value: string): Uint8Array | undefined {
  if (!BASE64URL.test(value)) return undefined;
  const b64 = value.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/");
  try {
    return Uint8Array.from(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/**
 * The subscription if it points at a known browser push service and carries keys Web Push can
 * encrypt to: an uncompressed P-256 public key (65 bytes, starting 0x04) and a 16-byte auth
 * secret (RFC 8291). Anything else could never receive a notification.
 */
export function parseSubscription(value: unknown): StoredSubscription | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { endpoint, keys } = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (!isPushEndpoint(endpoint)) return undefined;
  const p256dh = keys?.p256dh;
  const auth = keys?.auth;
  if (typeof p256dh !== "string" || typeof auth !== "string") return undefined;
  const point = base64UrlBytes(p256dh);
  if (!point || point.length !== 65 || point[0] !== 0x04) return undefined;
  if (base64UrlBytes(auth)?.length !== 16) return undefined;
  return { endpoint, keys: { p256dh, auth } };
}

export function isPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > MAX_ENDPOINT) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.username && !url.password && isPushServiceHost(url.hostname);
  } catch {
    return false;
  }
}

/** KV key for a subscription: a hash of its endpoint, so the endpoint never appears in key listings or logs. */
export async function subscriptionKey(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `sub:${hex.slice(0, 40)}`;
}
