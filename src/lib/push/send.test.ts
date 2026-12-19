import { describe, expect, it, vi } from "vitest";
import { deleteSubscriber, listSubscribers } from "./kv";
import { pushTopic, type SendNotification, sendToAll } from "./send";

const sub = (n: number) => ({
  key: `sub:${n}`,
  subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys: { p256dh: `B${"A".repeat(86)}`, auth: "abcdefghijklmnopqrstuv" } },
});
const payload = { title: "Texas beats Boise State 38-17", body: "Final", url: "/alerts/texas-2026-12-19/", tag: "texas-2026-12-19" };

describe("sendToAll", () => {
  it("sends to everyone and sorts out expired and failed subscriptions", async () => {
    const send = vi.fn<SendNotification>(async (s) => {
      if (s.endpoint.endsWith("/2")) throw Object.assign(new Error("gone"), { statusCode: 410 });
      if (s.endpoint.endsWith("/3")) throw Object.assign(new Error("server"), { statusCode: 500 });
    });
    const result = await sendToAll([sub(1), sub(2), sub(3)], payload, { urgency: "high", send });
    expect(result).toEqual({ sent: 1, gone: ["sub:2"], rejected: [], failed: 1, errors: ["HTTP 500"] });
    expect(send).toHaveBeenCalledWith(sub(1).subscription, JSON.stringify(payload), { TTL: 21600, urgency: "high", topic: "texas-2026-12-19" });
  });

  it("marks subscriptions the push service refuses for deletion, but only when other sends worked", async () => {
    const refuseTwo = vi.fn<SendNotification>(async (s) => {
      if (!s.endpoint.endsWith("/1")) throw Object.assign(new Error("bad"), { statusCode: s.endpoint.endsWith("/2") ? 400 : 403 });
    });
    expect(await sendToAll([sub(1), sub(2), sub(3)], payload, { urgency: "normal", send: refuseTwo })).toMatchObject({ sent: 1, rejected: ["sub:2", "sub:3"], failed: 0 });

    // Every send refused: our VAPID setup is the likely fault, so nobody is deleted.
    const refuseAll = vi.fn<SendNotification>(async () => {
      throw Object.assign(new Error("BadJwtToken"), { statusCode: 403 });
    });
    const all = await sendToAll([sub(1), sub(2)], payload, { urgency: "normal", send: refuseAll });
    expect(all).toMatchObject({ sent: 0, rejected: [], failed: 2 });
  });

  it("keeps the Topic header within Web Push limits", () => {
    expect(pushTopic("fec0166de1b26580")).toBe("fec0166de1b26580");
    expect(pushTopic("a".repeat(40) + "!")).toHaveLength(32);
  });
});

describe("KV over the Cloudflare API", () => {
  const config = (fetch: typeof globalThis.fetch) => ({ accountId: "acct", namespaceId: "ns", apiToken: "token", fetch });

  it("reports stored entries that could never receive, and skips ones it couldn't read", async () => {
    const junk = { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "A".repeat(87), auth: "abcdefghijklmnopqrstuv" } };
    const fetch = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.endsWith("/values/sub%3Ajunk")) return Response.json(junk);
      if (u.endsWith("/values/sub%3Aflaky")) return new Response("busy", { status: 503 });
      return Response.json({ success: true, result: [{ name: "sub:1", metadata: sub(1).subscription }, { name: "sub:junk", metadata: junk }, { name: "sub:flaky" }] });
    }) as unknown as typeof globalThis.fetch;
    const list = await listSubscribers(config(fetch));
    expect(list.subscribers.map((s) => s.key)).toEqual(["sub:1"]);
    expect(list.invalid).toEqual(["sub:junk"]);
  });

  it("lists subscriptions from key metadata, paging and falling back to the value", async () => {
    const calls: string[] = [];
    const fetch = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      calls.push(u.replace(/^.*\/ns/, ""));
      if (u.includes("/values/")) return Response.json(sub(3).subscription);
      if (!u.includes("cursor=")) {
        return Response.json({ success: true, result: [{ name: "sub:1", metadata: sub(1).subscription }, { name: "sub:3" }], result_info: { cursor: "next" } });
      }
      return Response.json({ success: true, result: [{ name: "sub:2", metadata: sub(2).subscription }], result_info: { cursor: "" } });
    }) as unknown as typeof globalThis.fetch;
    const list = await listSubscribers(config(fetch));
    expect(list.subscribers.map((s) => s.key)).toEqual(["sub:1", "sub:3", "sub:2"]);
    expect(list.invalid).toEqual([]);
    expect(calls).toEqual(["/keys?prefix=sub%3A&limit=1000", "/values/sub%3A3", "/keys?prefix=sub%3A&limit=1000&cursor=next"]);
  });

  it("throws when the list fails, so nothing is sent to a partial list", async () => {
    const fetch = (async () => Response.json({ success: false, errors: [{ message: "Authentication error" }], result: [] }, { status: 403 })) as unknown as typeof globalThis.fetch;
    await expect(listSubscribers(config(fetch))).rejects.toThrow(/403 Authentication error/);
  });

  it("deletes by key", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 200 })) as unknown as typeof globalThis.fetch;
    expect(await deleteSubscriber(config(fetch), "sub:9")).toBe(true);
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/values\/sub%3A9$/), expect.objectContaining({ method: "DELETE" }));
  });
});
