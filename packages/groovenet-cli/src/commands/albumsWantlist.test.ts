import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Command } from "commander";
import type {
  GroovenetClient,
  WantlistAddResponse,
  WantlistRemoveResponse,
} from "@groovenet/client";

vi.mock("./fingerprintLibrary.js", () => ({
  consoleIO: { log: vi.fn(), write: vi.fn() },
  makeClient: vi.fn(),
}));

import {
  addAlbumWantlistCommands,
  formatUnwant,
  formatWant,
  parseReleaseRef,
  runUnwant,
  runWant,
} from "./albumsWantlist.js";

const add = (outcome: WantlistAddResponse["outcome"], error: string | null = null) => ({
  release_id: "249504",
  outcome,
  ownership: outcome === "not_imported" ? null : ("wanted" as const),
  error,
});
const remove = (outcome: WantlistRemoveResponse["outcome"]) => ({
  release_id: "249504",
  outcome,
  ownership: "passed" as const,
});

describe("parseReleaseRef (#1416)", () => {
  it("takes an ID or a release URL, with or without a locale", () => {
    expect(parseReleaseRef(" 249504 ")).toBe("249504");
    expect(parseReleaseRef("https://www.discogs.com/release/249504-Artist-Title")).toBe("249504");
    expect(parseReleaseRef("https://www.discogs.com/de/release/249504")).toBe("249504");
    expect(parseReleaseRef("https://discogs.com/release/249504?x=1")).toBe("249504");
  });

  it("refuses a master, another site and nonsense", () => {
    expect(() => parseReleaseRef("https://www.discogs.com/master/12-Title")).toThrow(/master/);
    expect(() => parseReleaseRef("https://example.com/release/1")).toThrow(/not a Discogs/);
    expect(() => parseReleaseRef("https://www.discogs.com/artist/5")).toThrow(/not a Discogs/);
    expect(() => parseReleaseRef("abc")).toThrow(/not a Discogs/);
    expect(() => parseReleaseRef("0")).toThrow(/not a Discogs/);
  });
});

describe("formatting", () => {
  it("says what each add did, and what a failed import means", () => {
    expect(formatWant(add("added"))[0]).toContain("Added release 249504");
    expect(formatWant(add("restored"))[0]).toContain("back on your Discogs wantlist");
    expect(formatWant(add("unchanged"))[0]).toContain("already wanted");
    const late = formatWant(add("not_imported", "boom"));
    expect(late[0]).toContain("could not import it yet: boom");
    expect(late[1]).toContain("next Discogs import");
    expect(formatWant(add("not_imported"))[0]).toContain("unknown error");
  });

  it("says what a remove did", () => {
    expect(formatUnwant(remove("removed"))[0]).toContain("passed here now");
    expect(formatUnwant(remove("unchanged"))[0]).toContain("Nothing changed");
  });
});

describe("runWant / runUnwant", () => {
  const io = { log: vi.fn(), write: vi.fn() };
  beforeEach(() => vi.clearAllMocks());

  it("adds with notes, prints, and exits 0", async () => {
    const client = { addToWantlist: vi.fn(async () => add("added")) };
    expect(await runWant(client, "249504", { notes: "n" }, io)).toBe(0);
    expect(client.addToWantlist).toHaveBeenCalledWith("249504", { notes: "n" });
    expect(io.log).toHaveBeenCalled();
  });

  it("prints JSON, and exits 1 when the import failed after a good add", async () => {
    const client = { addToWantlist: vi.fn(async () => add("not_imported", "boom")) };
    expect(await runWant(client, "249504", { json: true }, io)).toBe(1);
    expect(JSON.parse(io.write.mock.calls[0][0]).outcome).toBe("not_imported");
  });

  it("removes, in text and JSON", async () => {
    const client = { removeFromWantlist: vi.fn(async () => remove("removed")) };
    expect(await runUnwant(client, "249504", {}, io)).toBe(0);
    expect(client.removeFromWantlist).toHaveBeenCalledWith("249504", {});
    expect(await runUnwant(client, "249504", { json: true }, io)).toBe(0);
    expect(io.write).toHaveBeenCalledTimes(1);
  });

  it("passes a dig's topic to the exploration log (#1437)", async () => {
    const client = {
      addToWantlist: vi.fn(async () => add("added")),
      removeFromWantlist: vi.fn(async () => remove("removed")),
    };
    await runWant(client, "249504", { topic: "Afrobeat" }, io);
    expect(client.addToWantlist).toHaveBeenCalledWith("249504", {
      notes: undefined,
      topic: "Afrobeat",
    });
    await runUnwant(client, "249504", { topic: "Afrobeat" }, io);
    expect(client.removeFromWantlist).toHaveBeenCalledWith("249504", { topic: "Afrobeat" });
  });
});

describe("albums want / unwant wiring", () => {
  const client = {
    addToWantlist: vi.fn(async () => add("added")),
    removeFromWantlist: vi.fn(async () => remove("removed")),
  };
  let program: Command;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    program = new Command().exitOverride();
    addAlbumWantlistCommands(program.command("albums"), () => client as unknown as GroovenetClient);
    process.exitCode = undefined;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
  });

  const run = (...args: string[]) => program.parseAsync(["node", "groovenet", "albums", ...args]);

  it("wants and unwants", async () => {
    await run("want", "https://www.discogs.com/release/249504-X", "--notes", "first press");
    expect(client.addToWantlist).toHaveBeenCalledWith("249504", { notes: "first press" });
    await run("unwant", "249504", "--json", "--topic", "Jazz");
    expect(client.removeFromWantlist).toHaveBeenCalledWith("249504", { topic: "Jazz" });
    expect(process.exitCode).toBe(0);
  });

  it("reports a bad reference and a failure as exit code 1", async () => {
    await run("want", "abc");
    expect(process.exitCode).toBe(1);
    expect(client.addToWantlist).not.toHaveBeenCalled();
    process.exitCode = undefined;
    client.removeFromWantlist.mockRejectedValueOnce("plain");
    await run("unwant", "9");
    expect(process.exitCode).toBe(1);
  });
});
