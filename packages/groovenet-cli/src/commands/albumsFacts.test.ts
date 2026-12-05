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
import type { AlbumExtractedFacts } from "@groovenet/client";
import {
  addAlbumFactsCommands,
  addLocalModelCommand,
  formatAlbumFacts,
  formatAlbumFactsRun,
  formatDuration,
  formatEstimate,
  formatLocalModel,
  runAlbumFacts,
  runAlbumFactsBackfill,
  runLocalModel,
} from "./albumsFacts.js";

const run = {
  run_id: "r",
  model: "qwen3.5:9b-q4_K_M",
  total: 10,
  processed: 10,
  unchanged: 2,
  extracted: 6,
  no_input: 1,
  facts: 21,
  dropped: 4,
  failed: 1,
  ms_per_album: 11800,
  errors: ["release 1: The model's reply is not JSON"],
  complete: true,
};
const estimate = {
  pending: 10,
  model: "qwen3.5:9b-q4_K_M",
  ms_per_album: 11800,
  measured_albums: 12,
  estimated_seconds: 118,
};
const facts: AlbumExtractedFacts = {
  release_id: "1065960",
  friend_id: 6,
  extraction_available: true,
  extraction: {
    status: "extracted",
    model: "qwen3.5:9b-q4_K_M",
    model_digest: "56671c2ab9385f9cfcb404638e32cd62",
    prompt_hash: "p",
    options: {},
    input_hash: "h",
    dropped: 1,
    duration_ms: 11792,
    error: null,
    extracted_at: "2026-12-04T05:23:33.000Z",
  },
  facts: [
    {
      id: 1,
      field: "region",
      value: "San Francisco",
      extracted_value: "San Francisco",
      source: "discogs_notes",
      source_name: null,
      source_url: null,
      passage: "Recorded at: Wally Heider Recording Studio, San Francisco.",
      status: "extracted",
    },
    {
      id: 2,
      field: "scene",
      value: "Latin rock",
      extracted_value: "Latin rock",
      source: "wikipedia_artist",
      source_name: "Santana",
      source_url: "https://en.wikipedia.org/wiki/Santana_(band)",
      passage: "pioneered a fusion of rock and Latin American music",
      status: "hidden",
    },
  ],
};
const settings = {
  enabled: false,
  model: "qwen3.5:9b-q4_K_M",
  configured: false,
  unavailable_reason: "OLLAMA_URL is not set",
};
const io = { log: vi.fn(), write: vi.fn() };
const client = {
  estimateAlbumFactsBackfill: vi.fn(),
  startAlbumFactsBackfill: vi.fn(),
  getAlbumFactsBackfillRun: vi.fn(),
  getAlbumExtractedFacts: vi.fn(),
  getLocalModelSettings: vi.fn(),
  updateLocalModelSettings: vi.fn(),
};
beforeEach(() => {
  vi.resetAllMocks();
  client.estimateAlbumFactsBackfill.mockResolvedValue(estimate);
  client.startAlbumFactsBackfill.mockResolvedValue(run);
  client.getAlbumFactsBackfillRun.mockResolvedValue(run);
  client.getAlbumExtractedFacts.mockResolvedValue(facts);
  client.getLocalModelSettings.mockResolvedValue(settings);
  client.updateLocalModelSettings.mockResolvedValue({ ...settings, enabled: true });
  m.resolveFriendId.mockReturnValue(6);
  m.makeClient.mockReturnValue(client);
});
afterEach(() => {
  vi.useRealTimers();
  process.exitCode = 0;
});

describe("albums extract-facts (#1334)", () => {
  it("formats durations, the estimate and the run", () => {
    expect(formatDuration(0.2)).toBe("about 1 s");
    expect(formatDuration(118)).toBe("about 2 min");
    expect(formatDuration(3 * 3600 + 300)).toBe("about 3 h 5 min");
    expect(formatEstimate(estimate)).toBe(
      "10 albums to extract with qwen3.5:9b-q4_K_M: about 2 min at 11.8 s per album (median of the last 12 extracted).",
    );
    expect(
      formatEstimate({ ...estimate, pending: 1, ms_per_album: null, estimated_seconds: null }),
    ).toBe(
      "1 album to extract with qwen3.5:9b-q4_K_M; no timing measured yet for this model, so no estimate (the run reports its time per album).",
    );
    expect(formatEstimate({ ...estimate, pending: 0 })).toMatch(/^Nothing to extract/);
    expect(formatAlbumFactsRun(run)).toBe(
      "10 of 10 processed: 6 extracted, 2 unchanged, 1 without text, 1 failed; 21 facts kept, 4 dropped by the checks; 11.8 s per album",
    );
    expect(formatAlbumFactsRun({ ...run, ms_per_album: null })).not.toContain("per album");
  });

  it("prints the estimate before starting, then the result", async () => {
    expect(await runAlbumFactsBackfill(client, { limit: 10 }, io)).toBe(1);
    expect(client.estimateAlbumFactsBackfill).toHaveBeenCalledWith({ friend_id: 6, limit: 10 });
    expect(client.startAlbumFactsBackfill).toHaveBeenCalledWith({ friend_id: 6, limit: 10 });
    expect(io.log.mock.calls[0][0]).toMatch(/^10 albums to extract/);
    expect(client.estimateAlbumFactsBackfill.mock.invocationCallOrder[0]).toBeLessThan(
      client.startAlbumFactsBackfill.mock.invocationCallOrder[0],
    );
    expect(io.log).toHaveBeenCalledWith("release 1: The model's reply is not JSON");
  });

  it("stops after the estimate when asked, or when nothing is pending", async () => {
    expect(await runAlbumFactsBackfill(client, { estimateOnly: true }, io)).toBe(0);
    await runAlbumFactsBackfill(client, { estimateOnly: true, json: true }, io);
    expect(JSON.parse(io.write.mock.calls[0][0])).toEqual(estimate);
    client.estimateAlbumFactsBackfill.mockResolvedValue({ ...estimate, pending: 0 });
    expect(await runAlbumFactsBackfill(client, {}, io)).toBe(0);
    await runAlbumFactsBackfill(client, { json: true }, io);
    expect(client.startAlbumFactsBackfill).not.toHaveBeenCalled();
  });

  it("forces one album within a library, and polls with progress", async () => {
    await runAlbumFactsBackfill(
      client,
      { album: "737224", force: true, wait: false, json: true },
      io,
    );
    expect(client.startAlbumFactsBackfill).toHaveBeenCalledWith({
      friend_id: 6,
      release_id: "737224",
      force: true,
    });
    expect(client.getAlbumFactsBackfillRun).not.toHaveBeenCalled();
    m.resolveFriendId.mockReturnValue(undefined);
    await expect(runAlbumFactsBackfill(client, { album: "1" }, io)).rejects.toThrow(
      "--album needs a library",
    );
    vi.useFakeTimers();
    client.startAlbumFactsBackfill.mockResolvedValue({
      ...run,
      complete: false,
      processed: 0,
      failed: 0,
    });
    client.getAlbumFactsBackfillRun
      .mockResolvedValueOnce({ ...run, complete: false, processed: 10, failed: 0 })
      .mockResolvedValueOnce({ ...run, failed: 0 });
    const result = runAlbumFactsBackfill(client, { pollInterval: 10 }, io);
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toBe(0);
    expect(io.log).toHaveBeenCalledWith(expect.stringMatching(/^10 of 10 processed/));
    client.getAlbumFactsBackfillRun.mockResolvedValue({ ...run, failed: 0 });
    const quiet = runAlbumFactsBackfill(client, { json: true }, io);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await quiet).toBe(0);
  });

  it("wires the command and reports failures", async () => {
    const parse = (args: string[]) => {
      const cmd = new Command();
      addAlbumFactsCommands(cmd);
      return cmd.parseAsync(["node", "groovenet", "extract-facts", ...args]);
    };
    await parse(["--friend-id", "6", "--limit", "10", "--force", "--estimate-only"]);
    expect(client.estimateAlbumFactsBackfill).toHaveBeenLastCalledWith({
      friend_id: 6,
      limit: 10,
      force: true,
    });
    client.estimateAlbumFactsBackfill.mockRejectedValueOnce(
      new Error("Local-model extraction is off"),
    );
    await parse([]);
    expect(m.printError).toHaveBeenCalledWith("Local-model extraction is off");
    client.estimateAlbumFactsBackfill.mockRejectedValueOnce("odd");
    await parse([]);
    expect(m.printError).toHaveBeenCalledWith("odd");
    expect(process.exitCode).toBe(1);
  });
});

describe("albums facts", () => {
  it("lists each fact with its status, source and passage", () => {
    expect(formatAlbumFacts(facts)).toEqual([
      "Extraction: extracted with qwen3.5:9b-q4_K_M (56671c2ab938), 2026-12-04T05:23:33.000Z; 2 facts, 1 dropped by the checks",
      "region (#1): San Francisco",
      '  Discogs notes: "Recorded at: Wally Heider Recording Studio, San Francisco."',
      "scene (#2): Latin rock [hidden]",
      '  Wikipedia (artist): Santana: "pioneered a fusion of rock and Latin American music"',
    ]);
    expect(formatAlbumFacts({ ...facts, extraction: null })).toEqual([
      "Not extracted yet: run `groovenet albums extract-facts`.",
    ]);
    const empty = {
      ...facts.extraction!,
      status: "no_input" as const,
      model: null,
      model_digest: null,
    };
    expect(formatAlbumFacts({ ...facts, extraction: { ...empty, error: "x" }, facts: [] })[0]).toBe(
      "Extraction: no_input with no model (no text), 2026-12-04T05:23:33.000Z; 0 facts, 1 dropped by the checks; error: x",
    );
  });
  it("prints text or JSON and wires the command", async () => {
    expect(await runAlbumFacts(client, "1065960", { friendId: 6 }, io)).toBe(0);
    expect(io.log).toHaveBeenCalledWith("region (#1): San Francisco");
    await runAlbumFacts(client, "1065960", { friendId: 6, json: true }, io);
    expect(JSON.parse(io.write.mock.calls[0][0])).toMatchObject({ release_id: "1065960" });
    const parse = (args: string[]) => {
      const cmd = new Command();
      addAlbumFactsCommands(cmd);
      return cmd.parseAsync(["node", "groovenet", "facts", ...args]);
    };
    await parse(["1065960", "--friend-id", "6", "--json"]);
    expect(client.getAlbumExtractedFacts).toHaveBeenLastCalledWith("1065960", 6);
    m.resolveFriendId.mockReturnValue(undefined);
    await parse(["1065960"]);
    expect(m.printError).toHaveBeenCalledWith("Pass --friend-id or set default_friend_id");
  });
});

describe("local-model", () => {
  it("shows and switches the setting", async () => {
    expect(formatLocalModel(settings)).toEqual([
      "Local-model fact extraction: off",
      "Model: qwen3.5:9b-q4_K_M",
      "Ollama: unavailable (OLLAMA_URL is not set)",
    ]);
    expect(
      formatLocalModel({ ...settings, enabled: true, configured: true, unavailable_reason: null }),
    ).toEqual([
      "Local-model fact extraction: on",
      "Model: qwen3.5:9b-q4_K_M",
      "Ollama: configured (loopback or private address)",
    ]);
    expect(formatLocalModel({ ...settings, unavailable_reason: null })[2]).toBe(
      "Ollama: unavailable (not configured)",
    );
    await runLocalModel(client, undefined, {}, io);
    expect(client.getLocalModelSettings).toHaveBeenCalled();
    await runLocalModel(client, "on", { json: true }, io);
    expect(client.updateLocalModelSettings).toHaveBeenCalledWith(true);
    await expect(runLocalModel(client, "maybe", {}, io)).rejects.toThrow('Expected "on" or "off"');
    const cmd = new Command();
    addLocalModelCommand(cmd);
    await cmd.parseAsync(["node", "groovenet", "local-model", "off"]);
    expect(client.updateLocalModelSettings).toHaveBeenLastCalledWith(false);
  });
});
