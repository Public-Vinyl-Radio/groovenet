import { describe, expect, it } from "vitest";
import { sessionAttributes, sessionIdFor, worthPushing } from "../nowPlayingAttributes";
import { ENTRY_B, player } from "./fixtures";

const URL = "https://groovenet.example.ts.net";

describe("sessionAttributes", () => {
  it("is exactly the JSON the app's PlayerSessionAttributes decodes, dates as numbers", () => {
    expect(sessionAttributes(player(), URL, 1_800_000_000.5)).toEqual({
      id: "player-lounge",
      serverURL: URL,
      playerID: "lounge",
      playerName: "Lounge",
      entryID: "00000000-0000-4000-8000-00000000000a",
      trackID: "t1",
      friendID: 1,
      title: "First",
      artist: "A",
      status: "playing",
      position: 10,
      positionTimestamp: 1_800_000_000.5,
      duration: 200,
      volume: 0.4,
      hasNext: true,
      hasPrevious: false,
      revision: 7,
    });
    expect(sessionIdFor("lounge")).toBe("player-lounge");
  });

  it("maps statuses as the app does, with no card when stopped or ended", () => {
    const status = (s: "loading" | "paused" | "error" | "stopped" | "ended") =>
      sessionAttributes(player({ status: s }), URL, 0)?.status ?? null;
    expect(status("loading")).toBe("loading");
    expect(status("paused")).toBe("paused");
    expect(status("error")).toBe("interrupted");
    expect(status("stopped")).toBeNull();
    expect(status("ended")).toBeNull();
  });

  it("has no card without a current entry", () => {
    expect(sessionAttributes(player({ current_entry_id: null }), URL, 0)).toBeNull();
  });

  it("leaves out an unknown duration and clamps position and volume", () => {
    const last = sessionAttributes(
      player({ current_entry_id: ENTRY_B, duration: 0, volume: 100, position: 0 }),
      URL,
      0,
    );
    expect(last).not.toHaveProperty("duration");
    expect(last).toMatchObject({ hasNext: false, hasPrevious: true, volume: 1, position: 0 });
    expect(sessionAttributes(player({ duration: null }), URL, 0)).not.toHaveProperty("duration");
  });
});

describe("worthPushing", () => {
  const at = (p = player(), t = 1000) => sessionAttributes(p, URL, t);

  it("ignores the position moving on with the clock and a bare revision", () => {
    expect(
      worthPushing(at(player({ position: 10 }), 1000), at(player({ position: 15 }), 1005)),
    ).toBe(false);
    expect(worthPushing(at(), at(player({}, { revision: 8 })))).toBe(false);
    const paused = player({ status: "paused" });
    expect(worthPushing(at(paused, 1000), at(paused, 1060))).toBe(false);
  });

  it("pushes for a seek, a track, status or volume change", () => {
    expect(
      worthPushing(at(player({ position: 10 }), 1000), at(player({ position: 90 }), 1001)),
    ).toBe(true);
    expect(worthPushing(at(), at(player({ current_entry_id: ENTRY_B })))).toBe(true);
    expect(worthPushing(at(), at(player({ status: "paused" })))).toBe(true);
    expect(worthPushing(at(), at(player({ volume: 41 })))).toBe(true);
  });

  it("pushes when the card appears or goes", () => {
    expect(worthPushing(null, at())).toBe(true);
    expect(worthPushing(at(), null)).toBe(true);
    expect(worthPushing(null, null)).toBe(false);
  });
});
