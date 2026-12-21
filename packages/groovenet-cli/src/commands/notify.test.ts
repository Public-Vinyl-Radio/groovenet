import { describe, expect, it, vi } from "vitest";
import { Command } from "commander";
import { addNotifyCommands, formatNotifyTest, runNotifyTest } from "./notify.js";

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
