import { describe, expect, it } from "vitest";
import { alertSupport, keyBytes, MESSAGES, onceUntilFailure } from "./alerts.js";

describe("alertSupport", () => {
  const base = { key: "BKey", push: true, ios: false, standalone: false, permission: "default" };

  it("is ready where Web Push works", () => {
    expect(alertSupport(base)).toBe("ready");
    expect(alertSupport({ ...base, ios: true, standalone: true })).toBe("ready");
  });

  it("sends iPhone Safari readers to the Home Screen app", () => {
    expect(alertSupport({ ...base, push: false, ios: true })).toBe("install");
    expect(MESSAGES.install).toMatch(/Add to Home Screen/);
  });

  it("explains blocked, unsupported and unconfigured states", () => {
    expect(alertSupport({ ...base, permission: "denied" })).toBe("blocked");
    expect(alertSupport({ ...base, push: false })).toBe("unsupported");
    expect(alertSupport({ ...base, key: "" })).toBe("setup");
  });
});

describe("keyBytes", () => {
  it("decodes a base64url VAPID key", () => {
    expect([...keyBytes("AQID_-8")]).toEqual([1, 2, 3, 255, 239]);
  });
});

describe("onceUntilFailure", () => {
  it("shares one successful registration", async () => {
    let calls = 0;
    const ready = onceUntilFailure(async () => ++calls);
    expect(await ready()).toBe(1);
    expect(await ready()).toBe(1);
    expect(calls).toBe(1);
  });

  it("tries again after a failed registration", async () => {
    let calls = 0;
    const ready = onceUntilFailure(async () => {
      if (++calls === 1) throw new Error("offline");
      return "registered";
    });
    await expect(ready()).rejects.toThrow("offline");
    expect(await ready()).toBe("registered");
    expect(calls).toBe(2);
  });
});
