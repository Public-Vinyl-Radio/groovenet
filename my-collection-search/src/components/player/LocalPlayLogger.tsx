"use client";

import { usePlaylistPlayer, usePlaylistPlayerTime } from "@/providers/PlaylistPlayerProvider";
import { useOptionalPlaybackTarget } from "@/providers/PlaybackTargetProvider";
import { useLocalPlayLogger } from "@/providers/playlist-player/useLocalPlayLogger";
import { createSpin } from "@/services/internalApi/spins";

/**
 * Logs local plays as digital spins. Its own component so the player's
 * position updates re-render nothing else.
 */
export function LocalPlayLogger() {
  const { currentTrack, isPlaying, isAirPlayActive } = usePlaylistPlayer();
  const { currentTime, duration } = usePlaylistPlayerTime();
  const target = useOptionalPlaybackTarget();
  useLocalPlayLogger({
    track: currentTrack,
    position: currentTime,
    duration,
    playing: isPlaying,
    airPlayActive: isAirPlayActive,
    serverTarget: Boolean(target && target.target !== ""),
    post: createSpin,
  });
  return null;
}
