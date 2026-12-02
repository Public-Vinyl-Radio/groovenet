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
  addArtistContextCommands,
  addOpenDataCommand,
  formatArtistContextRun,
  formatOpenData,
  runArtistContextBackfill,
  runOpenData,
} from "./artistsContext.js";
const run = {
  run_id: "r",
  total: 10,
  processed: 9,
  matched: 6,
  unconfirmed: 2,
  no_match: 1,
  with_summary: 5,
  with_image: 3,
  images_skipped: 1,
  failed: 1,
  requests: 41,
  errors: ["one failed"],
  complete: true,
};
const settings = {
  enabled: true,
  sites: [{ name: "MusicBrainz", host: "musicbrainz.org", purpose: "Artist identifiers" }],
};
const io = { log: vi.fn(), write: vi.fn() };
const client = {
  startArtistContextBackfill: vi.fn(),
  getArtistContextBackfillRun: vi.fn(),
  getOpenDataSettings: vi.fn(),
  updateOpenDataSettings: vi.fn(),
};
beforeEach(() => {
  vi.resetAllMocks();
  client.startArtistContextBackfill.mockResolvedValue(run);
  client.getArtistContextBackfillRun.mockResolvedValue(run);
  client.getOpenDataSettings.mockResolvedValue({ ...settings, enabled: false });
  client.updateOpenDataSettings.mockResolvedValue(settings);
  m.resolveFriendId.mockReturnValue(6);
  m.makeClient.mockReturnValue(client);
});
afterEach(() => {
  vi.useRealTimers();
  process.exitCode = 0;
});
describe("artists context-backfill", () => {
  it("formats counts and runs a bounded scope", async () => {
    expect(formatArtistContextRun(run)).toBe(
      "9 of 10 processed: 6 matched, 2 unconfirmed, 1 no match, 1 failed; summaries 5, photos 3 (1 skipped by licence); 41 requests",
    );
    expect(await runArtistContextBackfill(client, { limit: 10 }, io)).toBe(1);
    expect(client.startArtistContextBackfill).toHaveBeenCalledWith({ friend_id: 6, limit: 10 });
    expect(io.log).toHaveBeenCalledWith("one failed");
  });
  it("prints JSON, unscoped, and polls or not", async () => {
    m.resolveFriendId.mockReturnValue(undefined);
    client.startArtistContextBackfill.mockResolvedValue({ ...run, failed: 0 });
    expect(await runArtistContextBackfill(client, { json: true }, io)).toBe(0);
    expect(client.startArtistContextBackfill).toHaveBeenCalledWith({});
    expect(JSON.parse(io.write.mock.calls[0][0])).toMatchObject({ run_id: "r" });
    vi.useFakeTimers();
    client.startArtistContextBackfill.mockResolvedValue({ ...run, complete: false });
    const result = runArtistContextBackfill(client, { pollInterval: 10 }, io);
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toBe(1);
    expect(client.getArtistContextBackfillRun).toHaveBeenCalledWith("r");
    client.getArtistContextBackfillRun.mockClear();
    await runArtistContextBackfill(client, { wait: false }, io);
    expect(client.getArtistContextBackfillRun).not.toHaveBeenCalled();
    const result2 = runArtistContextBackfill(client, {}, io);
    await vi.advanceTimersByTimeAsync(2000);
    await result2;
  });
  it("wires the command and reports failures", async () => {
    const parse = (args: string[]) => {
      const cmd = new Command();
      addArtistContextCommands(cmd);
      return cmd.parseAsync(["node", "groovenet", "context-backfill", ...args]);
    };
    await parse(["--friend-id", "6", "--limit", "10", "--no-wait", "--json"]);
    expect(process.exitCode).toBe(1);
    await parse(["--artist", "santana", "--no-wait"]);
    expect(client.startArtistContextBackfill).toHaveBeenLastCalledWith({
      friend_id: 6,
      artist: "santana",
    });
    client.startArtistContextBackfill.mockRejectedValueOnce(new Error("Open data sources are off"));
    await parse([]);
    expect(m.printError).toHaveBeenCalledWith("Open data sources are off");
    client.startArtistContextBackfill.mockRejectedValueOnce("failed");
    await parse([]);
    expect(m.printError).toHaveBeenCalledWith("failed");
  });
});
describe("open-data", () => {
  it("shows, switches and validates the setting", async () => {
    expect(formatOpenData(settings)).toEqual([
      "Open data: on",
      "  MusicBrainz (musicbrainz.org): Artist identifiers",
    ]);
    expect(await runOpenData(client, undefined, {}, io)).toBe(0);
    expect(io.log).toHaveBeenCalledWith("Open data: off");
    await runOpenData(client, "on", { json: true }, io);
    expect(client.updateOpenDataSettings).toHaveBeenCalledWith(true);
    expect(JSON.parse(io.write.mock.calls[0][0])).toMatchObject({ enabled: true });
    await runOpenData(client, "off", {}, io);
    expect(client.updateOpenDataSettings).toHaveBeenLastCalledWith(false);
    await expect(runOpenData(client, "maybe", {}, io)).rejects.toThrow('Expected "on" or "off"');
  });
  it("wires the command", async () => {
    const parse = (args: string[]) => {
      const cmd = new Command();
      addOpenDataCommand(cmd);
      return cmd.parseAsync(["node", "groovenet", "open-data", ...args]);
    };
    await parse(["on"]);
    expect(client.updateOpenDataSettings).toHaveBeenCalledWith(true);
    await parse(["maybe"]);
    expect(m.printError).toHaveBeenCalledWith('Expected "on" or "off", got "maybe"');
    expect(process.exitCode).toBe(1);
  });
});
