import { describe, expect, it, vi } from "vitest";
vi.mock("@groovenet/client", async (original) => ({
  ...(await original<object>()),
  loadConfig: () => ({ default_friend_id: 6 }),
}));

import { Command } from "commander";
import {
  addSpinsCommands,
  formatSpinLogged,
  parseMedium,
  parsePlayedAt,
  runSpinsLog,
} from "./spins.js";

const track = { title: "Power", artist: "Ray Barretto", release_id: "9" };
const created = {
  session: { id: 41, medium: "vinyl", played_at: "2026-12-20T21:30:00.000Z" },
};

function setup(overrides: { track?: object } = {}) {
  const client = {
    getTrack: vi.fn().mockResolvedValue({ ...track, ...overrides.track }),
    createSpin: vi.fn().mockResolvedValue(created),
  };
  const io = { log: vi.fn(), write: vi.fn() };
  return { client, io };
}

describe("parsePlayedAt", () => {
  it("defaults to now and normalises a given time", () => {
    const now = new Date("2026-12-20T10:00:00.000Z");
    expect(parsePlayedAt(undefined, now)).toBe("2026-12-20T10:00:00.000Z");
    expect(parsePlayedAt("2026-12-20T21:30:00Z")).toBe("2026-12-20T21:30:00.000Z");
  });
  it("rejects a time it cannot read", () => {
    expect(() => parsePlayedAt("last tuesday")).toThrow(/not a time/);
  });
});

describe("parseMedium", () => {
  it("defaults to vinyl and accepts digital", () => {
    expect(parseMedium(undefined)).toBe("vinyl");
    expect(parseMedium("digital")).toBe("digital");
    expect(parseMedium("vinyl")).toBe("vinyl");
  });
  it("rejects anything else", () => {
    expect(() => parseMedium("cassette")).toThrow(/vinyl or digital/);
  });
});

describe("formatSpinLogged", () => {
  it("names the spin and the track", () => {
    expect(formatSpinLogged(created as never, track)).toEqual([
      "Logged spin 41: Ray Barretto - Power (vinyl, 2026-12-20T21:30:00.000Z).",
    ]);
  });
});

describe("runSpinsLog", () => {
  it("creates a vinyl spin against the track's release at the default friend", async () => {
    const { client, io } = setup();
    const now = new Date("2026-12-20T10:00:00.000Z");
    expect(await runSpinsLog(client, "t1", {}, 6, io, now)).toBe(0);
    expect(client.getTrack).toHaveBeenCalledWith("t1", 6);
    expect(client.createSpin).toHaveBeenCalledWith({
      friend_id: 6,
      release_id: "9",
      played_at: "2026-12-20T10:00:00.000Z",
      medium: "vinyl",
      track_refs: [{ track_id: "t1", friend_id: 6 }],
    });
    expect(io.log).toHaveBeenCalledWith(expect.stringContaining("Logged spin 41"));
  });

  it("takes --friend-id, --at and --medium, and prints JSON on request", async () => {
    const { client, io } = setup();
    await runSpinsLog(
      client,
      "t1",
      { friendId: 2, at: "2026-12-19T20:00:00Z", medium: "digital", json: true },
      6,
      io,
    );
    expect(client.createSpin).toHaveBeenCalledWith(
      expect.objectContaining({
        friend_id: 2,
        played_at: "2026-12-19T20:00:00.000Z",
        medium: "digital",
      }),
    );
    expect(JSON.parse(io.write.mock.calls[0][0])).toEqual(created);
    expect(io.log).not.toHaveBeenCalled();
  });

  it("needs a friend id from somewhere", async () => {
    const { client, io } = setup();
    await expect(runSpinsLog(client, "t1", {}, undefined, io)).rejects.toThrow(/--friend-id/);
    expect(client.createSpin).not.toHaveBeenCalled();
  });

  it("refuses a track with no release", async () => {
    const { client, io } = setup({ track: { release_id: null } });
    await expect(runSpinsLog(client, "t1", {}, 6, io)).rejects.toThrow(/no release/);
    expect(client.createSpin).not.toHaveBeenCalled();
  });
});

describe("addSpinsCommands", () => {
  const run = async (args: string[], client: object) => {
    const program = new Command().exitOverride();
    addSpinsCommands(
      program,
      () => client as never,
      () => friend,
    );
    await program.parseAsync(["node", "groovenet", "spins", "log", ...args]);
  };

  it("wires the options through to createSpin", async () => {
    const { client } = setup();
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    await run(["t1", "--medium", "digital"], client);
    expect(client.createSpin).toHaveBeenCalledWith(
      expect.objectContaining({ friend_id: 6, medium: "digital" }),
    );
    expect(process.exitCode).toBe(0);
    out.mockRestore();
    process.exitCode = undefined;
  });

  it("reports a failure and sets the exit code", async () => {
    const { client } = setup();
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => {});
    await run(["t1", "--medium", "cassette"], client);
    expect(process.exitCode).toBe(1);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
    process.exitCode = undefined;
  });

  it("reports a non-Error failure as text", async () => {
    const client = {
      getTrack: vi.fn().mockRejectedValue("boom"),
      createSpin: vi.fn(),
    };
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => {});
    await run(["t1"], client);
    expect(process.exitCode).toBe(1);
    err.mockRestore();
    process.exitCode = undefined;
  });
});
