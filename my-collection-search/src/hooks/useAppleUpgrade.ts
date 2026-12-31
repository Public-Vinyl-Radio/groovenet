"use client";

import { useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Track } from "@/types/track";
import { queryKeys } from "@/lib/queryKeys";
import { useJobsQuery } from "@/hooks/useJobsQuery";
import { useUpgradeSupported } from "@/hooks/useDownloadProviders";
import { queueAppleUpgrade } from "@/services/internalApi/appleUpgrade";
import { fetchTrackById } from "@/services/internalApi/tracks";
import { useTrackStore } from "@/stores/trackStore";

/** A file from YouTube or SoundCloud on a track that also has an Apple Music link (#1053). */
export function canUpgradeToApple(track: Track): boolean {
  return (
    (track.audio_source === "youtube" || track.audio_source === "soundcloud") &&
    !!track.local_audio_url &&
    !!track.apple_music_url?.trim()
  );
}

const POLL_MS = 3000;

/**
 * The track's latest Apple upgrade job, polled while the prompt is on screen.
 * When one finishes the track is re-read, so the page shows the new file.
 */
export function useAppleUpgrade(track: Track) {
  const queryClient = useQueryClient();
  // Only while a registered provider says it can replace files (#1724).
  const supported = useUpgradeSupported();
  const eligible = supported && canUpgradeToApple(track);
  const jobs = useJobsQuery({ enabled: eligible, refetchInterval: POLL_MS, limit: 100 });
  const job = jobs.data?.jobs.find(
    (j) =>
      j.name === "apple-upgrade" &&
      j.data.track_id === track.track_id &&
      j.data.friend_id === track.friend_id,
  );
  const running = job?.state === "waiting" || job?.state === "active";

  const start = useMutation({
    mutationFn: () => queueAppleUpgrade(track),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["jobs"] }),
  });

  const wasRunning = useRef(false);
  const done = job?.state === "completed";
  useEffect(() => {
    if (running) wasRunning.current = true;
    if (!done || !wasRunning.current) return;
    wasRunning.current = false;
    void fetchTrackById({ track_id: track.track_id, friend_id: track.friend_id }).then((fresh) => {
      useTrackStore.getState().setTrack(fresh);
      void queryClient.invalidateQueries({
        queryKey: queryKeys.trackById(track.track_id, track.friend_id),
      });
    });
  }, [running, done, track.track_id, track.friend_id, queryClient]);

  return {
    eligible,
    running,
    progress: Math.round(job?.progress ?? 0),
    failure: job?.state === "failed" ? (job.failedReason ?? "The download failed") : null,
    start: () => start.mutate(),
    starting: start.isPending,
    startError: start.error instanceof Error ? start.error.message : null,
  };
}
