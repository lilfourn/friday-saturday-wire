import { parseSubscription, type StoredSubscription } from "./subscription";

/** Reads and deletes push subscriptions in Workers KV through the Cloudflare REST API. */
export interface KvConfig {
  accountId: string;
  namespaceId: string;
  apiToken: string;
  fetch?: typeof fetch;
}

interface ListResponse {
  success: boolean;
  errors?: { message: string }[];
  result: { name: string; metadata?: unknown }[];
  result_info?: { cursor?: string };
}

function base(config: KvConfig): string {
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(config.accountId)}/storage/kv/namespaces/${encodeURIComponent(config.namespaceId)}`;
}

async function call(config: KvConfig, path: string, init: RequestInit = {}): Promise<Response> {
  const response = await (config.fetch ?? fetch)(`${base(config)}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${config.apiToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  return response;
}

export interface Subscriber {
  key: string;
  subscription: StoredSubscription;
}

export interface SubscriberList {
  subscribers: Subscriber[];
  /** Keys whose stored value could never receive a push (stored before validation tightened, or corrupt). */
  invalid: string[];
}

/** Every stored subscription. Ones too large for key metadata are read one by one. */
export async function listSubscribers(config: KvConfig): Promise<SubscriberList> {
  const subscribers: Subscriber[] = [];
  const invalid: string[] = [];
  let cursor: string | undefined;
  do {
    const query = new URLSearchParams({ prefix: "sub:", limit: "1000", ...(cursor ? { cursor } : {}) });
    const response = await call(config, `/keys?${query}`);
    const body = (await response.json()) as ListResponse;
    if (!response.ok || !body.success) {
      throw new Error(`KV list failed: HTTP ${response.status} ${body.errors?.map((e) => e.message).join("; ") ?? ""}`.trim());
    }
    for (const { name, metadata } of body.result) {
      let subscription = parseSubscription(metadata);
      if (!subscription) {
        const value = await call(config, `/values/${encodeURIComponent(name)}`);
        // A failed read says nothing about the entry: skip it this run rather than delete it.
        if (!value.ok) continue;
        subscription = parseSubscription(await value.json().catch(() => undefined));
      }
      if (subscription) subscribers.push({ key: name, subscription });
      else invalid.push(name);
    }
    cursor = body.result_info?.cursor || undefined;
  } while (cursor);
  return { subscribers, invalid };
}

export async function deleteSubscriber(config: KvConfig, key: string): Promise<boolean> {
  const response = await call(config, `/values/${encodeURIComponent(key)}`, { method: "DELETE" });
  return response.ok;
}
