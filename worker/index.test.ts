import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PUSH_KV_NAMESPACE_ID } from "../src/config/push";
import { subscriptionKey } from "../src/lib/push/subscription";
import worker, { type Env, handleApi } from "./index";

const SUB = {
  endpoint: "https://web.push.apple.com/QGuQyavXutnMH3Ru3ATPsBTHg2Hgu4hl6DZG8x",
  keys: { p256dh: `B${"A".repeat(86)}`, auth: "abcdefghijklmnopqrstuv" },
};

function env(allowed = Infinity) {
  const store = new Map<string, { value: string; metadata?: unknown }>();
  const assets: Request[] = [];
  const hits = new Map<string, number>();
  const e: Env = {
    PUSH_RATE_LIMIT: {
      limit: async ({ key }) => {
        hits.set(key, (hits.get(key) ?? 0) + 1);
        return { success: hits.get(key)! <= allowed };
      },
    },
    ASSETS: { fetch: async (r) => (assets.push(r), new Response("asset")) },
    PUSH_SUBSCRIPTIONS: {
      put: async (key, value, options) => void store.set(key, { value, metadata: options?.metadata }),
      delete: async (key) => void store.delete(key),
    },
  };
  return { e, store, assets };
}

const post = (path: string, body: unknown, headers: Record<string, string> = { "Sec-Fetch-Site": "same-origin" }) =>
  new Request(`https://newsforjohn.com${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("push API", () => {
  it("stores a subscription under a hash of its endpoint, and removes it", async () => {
    const { e, store } = env();
    expect((await handleApi(post("/api/push/subscribe", { subscription: SUB }), e)).status).toBe(204);
    const key = await subscriptionKey(SUB.endpoint);
    expect(key).toMatch(/^sub:[0-9a-f]{40}$/);
    expect(store.get(key)).toEqual({ value: JSON.stringify(SUB), metadata: SUB });
    expect((await handleApi(post("/api/push/unsubscribe", { endpoint: SUB.endpoint }), e)).status).toBe(204);
    expect(store.size).toBe(0);
  });

  it("replaces a rotated subscription", async () => {
    const { e, store } = env();
    const old = { ...SUB, endpoint: `${SUB.endpoint}OLD` };
    await handleApi(post("/api/push/subscribe", { subscription: old }), e);
    await handleApi(post("/api/push/subscribe", { subscription: SUB, replaces: old.endpoint }), e);
    expect([...store.keys()]).toEqual([await subscriptionKey(SUB.endpoint)]);
  });

  it("accepts the Origin header when Sec-Fetch-Site is absent", async () => {
    const { e } = env();
    expect((await handleApi(post("/api/push/subscribe", { subscription: SUB }, { Origin: "https://newsforjohn.com" }), e)).status).toBe(204);
  });

  it("refuses other sites, other methods and bad input", async () => {
    const { e, store } = env();
    expect((await handleApi(post("/api/push/subscribe", { subscription: SUB }, { "Sec-Fetch-Site": "cross-site" }), e)).status).toBe(403);
    expect((await handleApi(post("/api/push/subscribe", { subscription: SUB }, { Origin: "https://evil.example" }), e)).status).toBe(403);
    expect((await handleApi(new Request("https://newsforjohn.com/api/push/subscribe"), e)).status).toBe(405);
    expect((await handleApi(post("/api/push/subscribe", "{"), e)).status).toBe(400);
    const notPush = { ...SUB, endpoint: "https://evil.example/push" };
    expect((await handleApi(post("/api/push/subscribe", { subscription: notPush }), e)).status).toBe(400);
    const badKey = { ...SUB, keys: { ...SUB.keys, auth: "short" } };
    expect((await handleApi(post("/api/push/subscribe", { subscription: badKey }), e)).status).toBe(400);
    // Right length, but not an uncompressed P-256 point (must start 0x04): Web Push can't encrypt to it.
    const notAPoint = { ...SUB, keys: { ...SUB.keys, p256dh: "A".repeat(87) } };
    expect((await handleApi(post("/api/push/subscribe", { subscription: notAPoint }), e)).status).toBe(400);
    const shortAuth = { ...SUB, keys: { ...SUB.keys, auth: "abcdefghijklmnopqrstuvwxyz" } };
    expect((await handleApi(post("/api/push/subscribe", { subscription: shortAuth }), e)).status).toBe(400);
    expect((await handleApi(post("/api/push/subscribe", { subscription: SUB, pad: "x".repeat(5000) }), e)).status).toBe(400);
    expect((await handleApi(post("/api/push/nope", {}), e)).status).toBe(404);
    expect(store.size).toBe(0);
  });

  it("rejects large bodies without buffering them", async () => {
    const { e, store } = env();
    const declared = post("/api/push/subscribe", { subscription: SUB }, { "Sec-Fetch-Site": "same-origin", "Content-Length": "90000000" });
    expect((await handleApi(declared, e)).status).toBe(400);
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(1024).fill(32));
      },
    });
    const streamed = new Request("https://newsforjohn.com/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" },
      body: endless,
      duplex: "half",
    } as RequestInit);
    expect((await handleApi(streamed, e)).status).toBe(400);
    expect(pulled).toBeLessThan(10);
    expect(store.size).toBe(0);
  });

  it("limits requests per client", async () => {
    const { e, store } = env(2);
    const from = (ip: string) => post("/api/push/subscribe", { subscription: SUB }, { "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": ip });
    expect((await handleApi(from("1.1.1.1"), e)).status).toBe(204);
    expect((await handleApi(from("1.1.1.1"), e)).status).toBe(204);
    expect((await handleApi(from("1.1.1.1"), e)).status).toBe(429);
    expect((await handleApi(from("2.2.2.2"), e)).status).toBe(204);
    expect(store.size).toBe(1);
  });

  it("uses the same KV namespace as wrangler.jsonc", () => {
    expect(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8")).toContain(`"id": "${PUSH_KV_NAMESPACE_ID}"`);
  });

  it("hands every other path to the static assets", async () => {
    const { e, assets } = env();
    const res = await worker.fetch(new Request("https://newsforjohn.com/alerts/"), e);
    expect(await res.text()).toBe("asset");
    expect(assets).toHaveLength(1);
  });
});
