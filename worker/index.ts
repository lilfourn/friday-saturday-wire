// The site is static files. This Worker runs only for /api/* (assets.run_worker_first in
// wrangler.jsonc) and stores push subscriptions in KV. scripts/send-alerts.ts reads them back
// through the Cloudflare API and sends the alerts.
import { isPushEndpoint, parseSubscription, subscriptionKey } from "../src/lib/push/subscription";

interface KVLike {
  put(key: string, value: string, options?: { metadata?: unknown }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  PUSH_SUBSCRIPTIONS: KVLike;
  /** Workers Rate Limiting binding (wrangler.jsonc): per client IP. */
  PUSH_RATE_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

/** KV metadata is capped at 1024 bytes; larger subscriptions live in the value only. */
const MAX_METADATA = 1000;
const MAX_BODY = 4096;

function reply(status: number, message?: string): Response {
  return new Response(message ?? null, {
    status,
    headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" },
  });
}

/** Only this site's own pages and service worker may change subscriptions. */
function sameOrigin(request: Request, url: URL): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site) return site === "same-origin";
  const origin = request.headers.get("Origin");
  return origin === url.origin;
}

/** The body as text, or undefined once it passes MAX_BODY bytes. Never buffers more than that. */
async function readCapped(request: Request): Promise<string | undefined> {
  const declared = Number(request.headers.get("Content-Length") ?? 0);
  if (declared > MAX_BODY) return undefined;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function readBody(request: Request): Promise<Record<string, unknown> | undefined> {
  if (!request.headers.get("Content-Type")?.startsWith("application/json")) return undefined;
  const text = await readCapped(request);
  if (text === undefined) return undefined;
  try {
    const body = JSON.parse(text) as unknown;
    return body && typeof body === "object" ? (body as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export async function handleApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const action = /^\/api\/push\/(subscribe|unsubscribe)\/?$/.exec(url.pathname)?.[1];
  if (!action) return reply(404, "Not found");
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
  if (!sameOrigin(request, url)) return reply(403, "Forbidden");
  // Origin headers are easy to forge outside a browser, so writes are also limited per client.
  const client = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (env.PUSH_RATE_LIMIT && !(await env.PUSH_RATE_LIMIT.limit({ key: client })).success) {
    return reply(429, "Too many requests");
  }
  const body = await readBody(request);
  if (!body) return reply(400, "Bad request");

  if (action === "unsubscribe") {
    if (!isPushEndpoint(body.endpoint)) return reply(400, "Bad request");
    await env.PUSH_SUBSCRIPTIONS.delete(await subscriptionKey(body.endpoint));
    return reply(204);
  }

  const subscription = parseSubscription(body.subscription);
  if (!subscription) return reply(400, "Bad request");
  const value = JSON.stringify(subscription);
  await env.PUSH_SUBSCRIPTIONS.put(await subscriptionKey(subscription.endpoint), value, {
    ...(value.length <= MAX_METADATA ? { metadata: subscription } : {}),
  });
  // A browser that rotated its subscription (pushsubscriptionchange) names the one it replaces.
  if (isPushEndpoint(body.replaces) && body.replaces !== subscription.endpoint) {
    await env.PUSH_SUBSCRIPTIONS.delete(await subscriptionKey(body.replaces));
  }
  return reply(204);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname.startsWith("/api/")) return handleApi(request, env);
    return env.ASSETS.fetch(request);
  },
};
