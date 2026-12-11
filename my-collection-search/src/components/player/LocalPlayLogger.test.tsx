// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";

const hook = vi.fn();
const player = { currentTrack: null as unknown, isPlaying: true, isAirPlayActive: true };
let target: { target: string } | null = null;

vi.mock("@/providers/PlaylistPlayerProvider", () => ({
  usePlaylistPlayer: () => player,
  usePlaylistPlayerTime: () => ({ currentTime: 12, duration: 200 }),
}));
vi.mock("@/providers/PlaybackTargetProvider", () => ({
  useOptionalPlaybackTarget: () => target,
}));
vi.mock("@/providers/playlist-player/useLocalPlayLogger", () => ({
  useLocalPlayLogger: (args: unknown) => hook(args),
}));
vi.mock("@/services/internalApi/spins", () => ({ createSpin: vi.fn() }));

import { LocalPlayLogger } from "./LocalPlayLogger";
import { createSpin } from "@/services/internalApi/spins";

beforeEach(() => hook.mockClear());

describe("LocalPlayLogger", () => {
  it("feeds the local player's state to the logger and renders nothing", () => {
    player.currentTrack = { track_id: "t1", friend_id: 3, release_id: "r1" };
    target = null;
    const { container } = render(<LocalPlayLogger />);
    expect(container.innerHTML).toBe("");
    expect(hook).toHaveBeenCalledWith({
      track: player.currentTrack,
      position: 12,
      duration: 200,
      playing: true,
      airPlayActive: true,
      serverTarget: false,
      post: createSpin,
    });
  });

  it("reports a server target, and none for the local target", () => {
    target = { target: "lounge" };
    render(<LocalPlayLogger />);
    expect(hook.mock.lastCall?.[0].serverTarget).toBe(true);
    target = { target: "" };
    render(<LocalPlayLogger />);
    expect(hook.mock.lastCall?.[0].serverTarget).toBe(false);
  });
});
