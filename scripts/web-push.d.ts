// web-push 4 ships no type declarations. Only what scripts/send-alerts.ts uses.
declare module "web-push" {
  export function setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
  export function generateVAPIDKeys(): { publicKey: string; privateKey: string };
  export function sendNotification(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options?: { TTL?: number; urgency?: "very-low" | "low" | "normal" | "high"; topic?: string },
  ): Promise<{ statusCode: number }>;
}
