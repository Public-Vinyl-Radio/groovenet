import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  makeClient: vi.fn(),
  resolveFriendId: vi.fn(),
  printError: vi.fn(),
}));
vi.mock("./fingerprintLibrary.js", () => ({
  makeClient: m.makeClient,
  consoleIO: { log: vi.fn(), write: vi.fn() },
}));
vi.mock("./genres.js", () => ({ resolveFriendId: m.resolveFriendId }));
vi.mock("../output.js", () => ({ printError: m.printError }));
import { Command } from "commander";
import {
  addArtistAboutCommands,
  formatArtistAboutRun,
  runArtistAboutBackfill,
} from "./artistsAbout.js";
const run = {
  run_id: "r",
  total: 10,
  fetched: 9,
  failed: 1,
  with_bio: 8,
  with_image: 7,
  errors: ["one failed"],
  complete: true,
};
const io = { log: vi.fn(), write: vi.fn() };
const client = { startArtistAboutBackfill: vi.fn(), getArtistAboutBackfillRun: vi.fn() };
beforeEach(() => {
  vi.resetAllMocks();
  client.startArtistAboutBackfill.mockResolvedValue(run);
  client.getArtistAboutBackfillRun.mockResolvedValue(run);
  m.resolveFriendId.mockReturnValue(6);
  m.makeClient.mockReturnValue(client);
});
afterEach(() => {
  vi.useRealTimers();
  process.exitCode = 0;
});
describe("artists about-backfill", () => {
  it("formats counts and fetches a bounded scope", async () => {
    expect(formatArtistAboutRun(run)).toBe("9 fetched, 1 failed of 10; bios 8, images 7");
    expect(await runArtistAboutBackfill(client, { limit: 10 }, io)).toBe(1);
    expect(client.startArtistAboutBackfill).toHaveBeenCalledWith({ friend_id: 6, limit: 10 });
    expect(io.log).toHaveBeenCalledWith("one failed");
  });
  it("prints JSON and supports unscoped defaults", async () => {
    m.resolveFriendId.mockReturnValue(undefined);
    client.startArtistAboutBackfill.mockResolvedValue({ ...run, failed: 0 });
    expect(await runArtistAboutBackfill(client, { json: true }, io)).toBe(0);
    expect(client.startArtistAboutBackfill).toHaveBeenCalledWith({});
    expect(JSON.parse(io.write.mock.calls[0][0])).toMatchObject({ run_id: "r" });
  });
  it("polls by run id and supports no-wait", async () => {
    vi.useFakeTimers();
    client.startArtistAboutBackfill.mockResolvedValue({ ...run, complete: false });
    const result = runArtistAboutBackfill(client, { pollInterval: 10 }, io);
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toBe(1);
    expect(client.getArtistAboutBackfillRun).toHaveBeenCalledWith("r");
    client.getArtistAboutBackfillRun.mockClear();
    await runArtistAboutBackfill(client, { wait: false }, io);
    expect(client.getArtistAboutBackfillRun).not.toHaveBeenCalled();
    const result2 = runArtistAboutBackfill(client, {}, io);
    await vi.advanceTimersByTimeAsync(1000);
    await result2;
  });
  it("wires the command and reports failures", async () => {
    const parse = (args: string[]) => {
      const cmd = new Command();
      addArtistAboutCommands(cmd);
      return cmd.parseAsync(["node", "groovenet", "about-backfill", ...args]);
    };
    await parse(["--friend-id", "6", "--limit", "10", "--no-wait", "--json"]);
    expect(process.exitCode).toBe(1);
    client.startArtistAboutBackfill.mockRejectedValueOnce(new Error("offline"));
    await parse([]);
    expect(m.printError).toHaveBeenCalledWith("offline");
    client.startArtistAboutBackfill.mockRejectedValueOnce("failed");
    await parse([]);
    expect(m.printError).toHaveBeenCalledWith("failed");
  });
});
