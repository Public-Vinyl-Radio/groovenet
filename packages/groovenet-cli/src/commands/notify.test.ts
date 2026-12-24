import { describe, expect, it, vi } from "vitest";
import { Command } from "commander";
import {
  addNotifyCommands,
  formatNotifyPrefs,
  formatNotifyTest,
  runNotifyPrefs,
  runNotifyTest,
} from "./notify.js";

const queued = { notification_id: "n1", created: true, targets: 1, delivery: "apns" as const };

function setup(result: object = queued) {
  const client = { sendTestNotification: vi.fn().mockResolvedValue(result) };
  const io = { log: vi.fn(), write: vi.fn() };
  return { client, io };
}

describe("formatNotifyTest", () => {
  it("says it is queued and for how many devices", () => {
    expect(formatNotifyTest(queued)).toEqual(["Queued test notification n1 for 1 device."]);
    expect(formatNotifyTest({ ...queued, targets: 2 })).toEqual([
      "Queued test notification n1 for 2 devices.",
    ]);
  });

  it("names what stops the banner arriving", () => {
    expect(formatNotifyTest({ ...queued, created: false, targets: 0, delivery: "off" })).toEqual([
      "A test notification is already waiting (n1).",
      "The server has no APNs key (APNS_*), so it can't send banners.",
      "No device is registered: turn on Notifications in the iOS app's Settings.",
    ]);
  });
});

describe("runNotifyTest", () => {
  it("sends the message as the body and the title when given", async () => {
    const { client, io } = setup();
    expect(await runNotifyTest(client, " hello ", { title: " Hi " }, io)).toBe(0);
    expect(client.sendTestNotification).toHaveBeenCalledWith({ title: "Hi", body: "hello" });
    expect(io.log).toHaveBeenCalledWith("Queued test notification n1 for 1 device.");
  });

  it("leaves both to the server's defaults when blank", async () => {
    const { client, io } = setup();
    await runNotifyTest(client, undefined, {}, io);
    await runNotifyTest(client, "  ", { title: "" }, io);
    expect(client.sendTestNotification).toHaveBeenNthCalledWith(1, {});
    expect(client.sendTestNotification).toHaveBeenNthCalledWith(2, {});
  });

  it("prints JSON, and fails when the banner can't arrive", async () => {
    const { client, io } = setup({ ...queued, targets: 0 });
    expect(await runNotifyTest(client, "hello", { json: true }, io)).toBe(1);
    expect(JSON.parse(io.write.mock.calls[0][0])).toEqual({ ...queued, targets: 0 });
    expect(io.log).not.toHaveBeenCalled();
    const off = setup({ ...queued, delivery: "off" });
    expect(await runNotifyTest(off.client, "hello", {}, off.io)).toBe(1);
  });
});

describe("addNotifyCommands", () => {
  const run = async (args: string[], client: object) => {
    const program = new Command().exitOverride();
    addNotifyCommands(program, () => client as never);
    await program.parseAsync(["node", "groovenet", "notify", "test", ...args]);
  };

  it("wires the message and --title through", async () => {
    const { client } = setup();
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    await run(["hello", "--title", "Hi"], client);
    expect(client.sendTestNotification).toHaveBeenCalledWith({ title: "Hi", body: "hello" });
    expect(process.exitCode).toBe(0);
    out.mockRestore();
    process.exitCode = undefined;
  });

  it("reports a failure and sets the exit code", async () => {
    const client = { sendTestNotification: vi.fn().mockRejectedValue(new Error("403")) };
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await run([], client);
    client.sendTestNotification.mockRejectedValueOnce("odd");
    await run([], client);
    expect(process.exitCode).toBe(1);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
    process.exitCode = undefined;
  });
});

const prefs = {
  push: { available: true },
  preferences: [
    {
      category: "download_failed",
      label: "Failed downloads",
      description: "",
      enabled: true,
      default: true,
    },
    {
      category: "wantlist_price",
      label: "Wantlist price hits",
      description: "",
      enabled: false,
      default: true,
    },
  ],
};

describe("notify prefs (#1579)", () => {
  const prefClient = () => ({
    getNotificationPreferences: vi.fn().mockResolvedValue(prefs),
    updateNotificationPreferences: vi.fn().mockResolvedValue(prefs),
  });

  it("formats on and off", () => {
    expect(formatNotifyPrefs(prefs)).toEqual([
      "on   download_failed  Failed downloads",
      "off  wantlist_price  Wantlist price hits",
    ]);
  });

  it("lists, or prints JSON", async () => {
    const client = prefClient();
    const io = { log: vi.fn(), write: vi.fn() };
    expect(await runNotifyPrefs(client, undefined, undefined, {}, io)).toBe(0);
    expect(io.log).toHaveBeenCalledTimes(2);
    await runNotifyPrefs(client, undefined, undefined, { json: true }, io);
    expect(JSON.parse(io.write.mock.calls[0][0])).toEqual(prefs);
    expect(client.updateNotificationPreferences).not.toHaveBeenCalled();
  });

  it("switches a category", async () => {
    const client = prefClient();
    const io = { log: vi.fn(), write: vi.fn() };
    await runNotifyPrefs(client, "wantlist_price", "on", {}, io);
    await runNotifyPrefs(client, "wantlist_price", "off", {}, io);
    expect(client.updateNotificationPreferences).toHaveBeenNthCalledWith(1, [
      { category: "wantlist_price", enabled: true },
    ]);
    expect(client.updateNotificationPreferences).toHaveBeenNthCalledWith(2, [
      { category: "wantlist_price", enabled: false },
    ]);
  });

  it("wants on or off", async () => {
    await expect(
      runNotifyPrefs(prefClient(), "wantlist_price", "maybe", {}, { log: vi.fn(), write: vi.fn() }),
    ).rejects.toThrow('"on" or "off"');
  });

  it("wires the command and reports failures", async () => {
    const client = prefClient();
    const program = new Command().exitOverride();
    addNotifyCommands(program, () => client as never);
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    await program.parseAsync(["node", "groovenet", "notify", "prefs", "wantlist_price", "off"]);
    expect(client.updateNotificationPreferences).toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
    out.mockRestore();
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await program.parseAsync(["node", "groovenet", "notify", "prefs", "x", "maybe"]);
    expect(process.exitCode).toBe(1);
    client.getNotificationPreferences.mockRejectedValueOnce("odd");
    await program.parseAsync(["node", "groovenet", "notify", "prefs"]);
    expect(process.exitCode).toBe(1);
    err.mockRestore();
    process.exitCode = undefined;
  });
});
