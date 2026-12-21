import { generateKeyPairSync, createPrivateKey } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { ApnsNotifier, apnsAlertPayload, type BannerMessage } from "../notifier";

const TOKEN = "ab".repeat(32);
const message: BannerMessage = {
  id: "n1",
  category: "test",
  title: "Groovenet",
  body: "hello",
  deepLink: "groovenet://settings",
};

describe("apnsAlertPayload", () => {
  it("builds an active alert with the deep link beside aps", () => {
    expect(apnsAlertPayload(message)).toEqual({
      aps: {
        alert: { title: "Groovenet", body: "hello" },
        "thread-id": "test",
        "interruption-level": "active",
        sound: "default",
      },
      category: "test",
      notification_id: "n1",
      deep_link: "groovenet://settings",
    });
  });

  it("never carries a badge", () => {
    for (const passive of [false, true]) {
      expect(apnsAlertPayload({ ...message, passive }).aps).not.toHaveProperty("badge");
    }
  });

  it("makes a passive one silent and leaves out a missing link", () => {
    const payload = apnsAlertPayload({ ...message, deepLink: null, passive: true });
    expect(payload.aps).toEqual({
      alert: { title: "Groovenet", body: "hello" },
      "thread-id": "test",
      "interruption-level": "passive",
    });
    expect(payload).not.toHaveProperty("deep_link");
  });
});

describe("ApnsNotifier", () => {
  it("sends an alert push through the client and closes it", async () => {
    const client = { send: vi.fn().mockResolvedValue("sent"), close: vi.fn() };
    const notifier = new ApnsNotifier(client);
    expect(notifier.channel).toBe("apns");
    expect(await notifier.send(TOKEN, { ...message, passive: true })).toBe("sent");
    expect(client.send).toHaveBeenCalledWith(
      TOKEN,
      apnsAlertPayload({ ...message, passive: true }),
      { type: "alert", passive: true, collapseId: undefined },
    );
    await notifier.send(TOKEN, { ...message, collapseId: "download_failed:1" });
    expect(client.send).toHaveBeenLastCalledWith(TOKEN, apnsAlertPayload(message), {
      type: "alert",
      passive: undefined,
      collapseId: "download_failed:1",
    });
    notifier.close();
    expect(client.close).toHaveBeenCalled();
  });

  it("builds its client from the APNs config", () => {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const notifier = ApnsNotifier.fromConfig({
      key: createPrivateKey(pem),
      keyId: "KEY123",
      teamId: "TEAM456",
      topic: "groovenet.DJPlaylist-Mobile",
      env: "sandbox",
    });
    expect(notifier).toBeInstanceOf(ApnsNotifier);
    notifier.close();
  });
});
