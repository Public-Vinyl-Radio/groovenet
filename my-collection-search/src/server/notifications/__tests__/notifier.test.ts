import { generateKeyPairSync, createPrivateKey } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { ApnsClient, apnsProviderFor } from "@/server/push/apnsClient";
import { ApnsNotifier, apnsAlertPayload, type BannerMessage } from "../notifier";
import { notificationRepository } from "@/server/repositories/notificationRepository";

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
    const client = {
      sendTo: vi.fn().mockResolvedValue({ outcome: "sent", environment: "production" }),
      close: vi.fn(),
    };
    const remember = vi.fn().mockResolvedValue(undefined);
    const notifier = new ApnsNotifier(client, remember);
    expect(notifier.channel).toBe("apns");
    expect(await notifier.send(TOKEN, { ...message, passive: true })).toEqual({
      outcome: "sent",
    });
    expect(client.sendTo).toHaveBeenCalledWith(
      TOKEN,
      apnsAlertPayload({ ...message, passive: true }),
      { type: "alert", passive: true, collapseId: undefined },
      null,
    );
    await notifier.send(TOKEN, { ...message, collapseId: "download_failed:1" }, "production");
    expect(client.sendTo).toHaveBeenLastCalledWith(
      TOKEN,
      apnsAlertPayload(message),
      { type: "alert", passive: undefined, collapseId: "download_failed:1" },
      "production",
    );
    // Learned once, for the token whose environment was unknown; never for a known one.
    expect(remember).toHaveBeenCalledTimes(1);
    expect(remember).toHaveBeenCalledWith(TOKEN, "production");
    notifier.close();
    expect(client.close).toHaveBeenCalled();
  });

  it("passes Apple's reason up", async () => {
    const client = {
      sendTo: vi.fn().mockResolvedValue({ outcome: "failed", reason: "403 InvalidProviderToken" }),
      close: vi.fn(),
    };
    expect(await new ApnsNotifier(client).send(TOKEN, message)).toEqual({
      outcome: "failed",
      reason: "403 InvalidProviderToken",
    });
  });

  it("still reports the outcome when remembering the environment fails", async () => {
    const client = {
      sendTo: vi.fn().mockResolvedValue({ outcome: "sent", environment: "sandbox" }),
      close: vi.fn(),
    };
    const notifier = new ApnsNotifier(client, vi.fn().mockRejectedValue(new Error("db down")));
    expect(await notifier.send(TOKEN, message)).toEqual({ outcome: "sent" });
  });

  it("stores the learned environment through the repository by default", async () => {
    const spy = vi
      .spyOn(notificationRepository, "setTargetEnvironment")
      .mockResolvedValue(undefined);
    const client = {
      sendTo: vi.fn().mockResolvedValue({ outcome: "sent", environment: "sandbox" }),
      close: vi.fn(),
    };
    await new ApnsNotifier(client).send(TOKEN, message);
    expect(spy).toHaveBeenCalledWith(TOKEN, "sandbox");
    spy.mockRestore();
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
    // One provider token for the process, shared with the lock-screen pushes (#1616).
    const client = (notifier as unknown as { client: ApnsClient }).client;
    expect(client.provider).toBe(
      apnsProviderFor({ key: createPrivateKey(pem), keyId: "KEY123", teamId: "TEAM456" }),
    );
    notifier.close();
  });
});
