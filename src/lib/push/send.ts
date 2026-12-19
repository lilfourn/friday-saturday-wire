import type { AlertPayload } from "../alerts/types";
import type { Subscriber } from "./kv";

/** The part of web-push's sendNotification this module uses. */
export type SendNotification = (
  subscription: Subscriber["subscription"],
  payload: string,
  options: { TTL: number; urgency: "high" | "normal"; topic: string },
) => Promise<unknown>;

export interface SendResult {
  sent: number;
  /** Subscriptions the push service says no longer exist (404 or 410). */
  gone: string[];
  /**
   * Subscriptions the push service refused (400 or 403: malformed, or bound to another VAPID
   * key). Safe to delete only when some sends succeeded, which shows our own key and payload work.
   */
  rejected: string[];
  failed: number;
  /** Status codes or error names of failures, for the log. Never endpoints. */
  errors: string[];
}

/** A notification is dropped if the phone stays offline longer than this. */
const TTL_SECONDS = 6 * 60 * 60;
const CONCURRENCY = 10;

/** Web Push Topic header: at most 32 URL-safe characters. A newer push with the same topic replaces an undelivered one. */
export function pushTopic(tag: string): string {
  return tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || "alert";
}

export async function sendToAll(
  subscribers: readonly Subscriber[],
  payload: AlertPayload,
  options: { urgency: "high" | "normal"; send: SendNotification },
): Promise<SendResult> {
  const result: SendResult = { sent: 0, gone: [], rejected: [], failed: 0, errors: [] };
  const body = JSON.stringify(payload);
  const queue = [...subscribers];
  const worker = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      try {
        await options.send(s.subscription, body, { TTL: TTL_SECONDS, urgency: options.urgency, topic: pushTopic(payload.tag) });
        result.sent++;
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) result.gone.push(s.key);
        else if (status === 400 || status === 403) result.rejected.push(s.key);
        else {
          result.failed++;
          result.errors.push(status ? `HTTP ${status}` : (error as Error).name || "error");
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, subscribers.length) }, worker));
  // Every send refused points at our setup (a bad VAPID key), not the subscribers: keep them.
  if (result.sent === 0 && result.rejected.length > 0) {
    result.failed += result.rejected.length;
    result.errors.push(`${result.rejected.length} refused (HTTP 400/403) with no successful send`);
    result.rejected = [];
  }
  return result;
}
