import { describe, expect, it, vi } from "vitest";
import { Command } from "commander";
import type { ProviderStatus } from "@groovenet/client";
import { addProvidersCommands, formatProviders, runProvidersList } from "./providers.js";

const base: ProviderStatus = {
  id: "apple-music",
  name: "Apple Music",
  version: "1.0.0",
  kind: "fetch",
  contract: 1,
  enabled: true,
  state: "ok",
  routable: true,
  health: {
    state: "ok",
    checks: [
      { id: "session", label: "Session", state: "signed_in", checked_at: "2026-12-24T12:00:00Z" },
    ],
  },
  first_seen_at: "2026-12-24T00:00:00.000Z",
  last_heartbeat_at: "2026-12-24T12:00:00.000Z",
  heartbeat_age_seconds: 12,
  queue_depth: 2,
};
const stale: ProviderStatus = {
  ...base,
  id: "yt-dlp",
  name: "yt-dlp",
  state: "down",
  routable: false,
  enabled: false,
  detail: "No heartbeat for 200 s",
  health: { state: "ok" },
};

describe("providers list (#1676)", () => {
  it("formats a provider with its checks, and a down one with its reason", () => {
    expect(formatProviders([base, stale])).toEqual([
      "apple-music  Apple Music 1.0.0  OK  (routable)  heartbeat 12s ago  queue 2",
      "  Session: signed in",
      "yt-dlp  yt-dlp 1.0.0  DOWN  (not routed, disabled)  heartbeat 12s ago  queue 2",
      "  No heartbeat for 200 s",
    ]);
    expect(formatProviders([])).toEqual(["No download provider has registered."]);
  });

  it("prints lines or JSON, and exits 1 when an enabled provider is not routable", async () => {
    const io = { log: vi.fn(), write: vi.fn() };
    const ok = { listDownloadProviders: vi.fn().mockResolvedValue({ providers: [base, stale] }) };
    expect(await runProvidersList(ok, {}, io)).toBe(0);
    expect(io.log).toHaveBeenCalledTimes(4);
    await runProvidersList(ok, { json: true }, io);
    expect(JSON.parse(io.write.mock.calls[0][0]).providers).toHaveLength(2);

    const down = {
      listDownloadProviders: vi.fn().mockResolvedValue({
        providers: [{ ...stale, enabled: true }],
      }),
    };
    expect(await runProvidersList(down, {}, io)).toBe(1);
  });

  it("is wired as a command and reports failures", async () => {
    const client = { listDownloadProviders: vi.fn().mockResolvedValue({ providers: [] }) };
    const run = async () => {
      const program = new Command().exitOverride();
      addProvidersCommands(program, () => client as never);
      await program.parseAsync(["node", "groovenet", "providers", "list"]);
    };
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    await run();
    expect(process.exitCode).toBe(0);
    client.listDownloadProviders.mockRejectedValueOnce(new Error("403"));
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await run();
    expect(process.exitCode).toBe(1);
    client.listDownloadProviders.mockRejectedValueOnce("gone");
    await run();
    expect(err).toHaveBeenLastCalledWith(expect.stringContaining("gone"));
    out.mockRestore();
    err.mockRestore();
    process.exitCode = undefined;
  });
});
