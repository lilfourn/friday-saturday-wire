// Sends this run's alerts (data/alerts-outbox.json, written by scripts/alerts.ts) to every
// subscriber. Runs after the deploy, so each alert's page is live when the notification lands.
// Subscriptions the push service reports gone are deleted. Missing settings skip the step.
import { readFile, rm } from "node:fs/promises";
import { sendNotification, setVapidDetails } from "web-push";
import { PUSH_KV_NAMESPACE_ID, VAPID_PUBLIC_KEY } from "../src/config/push";
import { DEFAULT_SITE_URL } from "../src/config/site";
import { parseAlerts } from "../src/lib/alerts/select";
import { alertPayload } from "../src/lib/alerts/types";
import { deleteSubscriber, type KvConfig, listSubscribers } from "../src/lib/push/kv";
import { type SendNotification, sendToAll } from "../src/lib/push/send";

const ALERTS_PATH = new URL("../data/alerts.json", import.meta.url);
const OUTBOX_PATH = new URL("../data/alerts-outbox.json", import.meta.url);

function warn(message: string): void {
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : `warning: ${message}`);
}

async function main(): Promise<void> {
  const ids = JSON.parse(await readFile(OUTBOX_PATH, "utf8").catch(() => "[]")) as string[];
  const alerts = parseAlerts(JSON.parse(await readFile(ALERTS_PATH, "utf8").catch(() => "[]"))).filter((a) => ids.includes(a.id));
  if (alerts.length === 0) {
    console.log("send-alerts: nothing to send");
    return;
  }

  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const nsId = PUSH_KV_NAMESPACE_ID;
  const missing = [
    !VAPID_PUBLIC_KEY && "VAPID_PUBLIC_KEY in src/config/push.ts",
    !privateKey && "VAPID_PRIVATE_KEY",
    !apiToken && "CLOUDFLARE_API_TOKEN",
    !accountId && "CLOUDFLARE_ACCOUNT_ID",
    !nsId && "PUSH_KV_NAMESPACE_ID in src/config/push.ts",
  ].filter(Boolean);
  if (missing.length > 0) {
    warn(`send-alerts: not configured (missing ${missing.join(", ")}); ${alerts.length} alerts not sent`);
    return;
  }

  // Push services contact this address about problems; the About page says who runs the site.
  setVapidDetails(new URL("/about/", process.env.SITE_URL || DEFAULT_SITE_URL).href, VAPID_PUBLIC_KEY, privateKey!);
  const kv: KvConfig = { accountId: accountId!, namespaceId: nsId!, apiToken: apiToken! };
  const { subscribers, invalid } = await listSubscribers(kv);
  console.log(`send-alerts: ${subscribers.length} subscribers, ${invalid.length} invalid entries`);

  const gone = new Set<string>(invalid);
  for (const alert of alerts) {
    const result = await sendToAll(subscribers, alertPayload(alert), {
      urgency: alert.kind === "score" ? "high" : "normal",
      send: sendNotification as SendNotification,
    });
    for (const key of [...result.gone, ...result.rejected]) gone.add(key);
    console.log(
      `send-alerts: "${alert.title}": ${result.sent} sent, ${result.gone.length} gone, ${result.rejected.length} refused, ${result.failed} failed`,
    );
    if (result.failed > 0) warn(`send-alerts: failures for "${alert.title}": ${[...new Set(result.errors)].join(", ")}`);
  }
  let removed = 0;
  for (const key of gone) if (await deleteSubscriber(kv, key)) removed++;
  if (gone.size > 0) console.log(`send-alerts: removed ${removed} of ${gone.size} expired, refused or invalid subscriptions`);
  await rm(OUTBOX_PATH, { force: true });
}

await main();
