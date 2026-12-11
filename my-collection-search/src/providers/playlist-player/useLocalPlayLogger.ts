"use client";

import { useCallback, useEffect, useRef } from "react";
import { LocalPlayTracker, type TrackedTrack } from "@/lib/localPlays/localPlayTracker";
import {
  addPendingPlay,
  browserOutputName,
  flushPendingPlays,
  readPendingPlays,
  type SpinPoster,
} from "@/lib/localPlays/pendingPlays";

/** How often a browser with plays still pending tries again. */
export const PENDING_RETRY_MS = 60_000;

type UseLocalPlayLoggerArgs = {
  track: TrackedTrack | null;
  position: number;
  duration: number;
  playing: boolean;
  airPlayActive: boolean;
  /** True while a server player is the target: the daemon logs, the browser must not. */
  serverTarget: boolean;
  post: SpinPoster;
  storage?: () => Storage | null;
  now?: () => Date;
};

// Only called from effects, so always in the browser.
const defaultStorage = () => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

/**
 * Logs plays in the web app's own player as digital spins (#1434), with the
 * daemon's rule. Pending plays live in localStorage until the API has them.
 */
export function useLocalPlayLogger({
  track,
  position,
  duration,
  playing,
  airPlayActive,
  serverTarget,
  post,
  storage = defaultStorage,
  now,
}: UseLocalPlayLoggerArgs) {
  const trackerRef = useRef<LocalPlayTracker | null>(null);
  trackerRef.current ??= new LocalPlayTracker(now);
  const flushing = useRef(false);
  const postRef = useRef(post);
  const storageRef = useRef(storage);
  useEffect(() => {
    postRef.current = post;
    storageRef.current = storage;
  });

  const flushAgain = useRef(false);
  const flush = useCallback(async () => {
    // One flush at a time; a play queued meanwhile is sent by a second pass.
    if (flushing.current) {
      flushAgain.current = true;
      return;
    }
    flushing.current = true;
    try {
      do {
        flushAgain.current = false;
        await flushPendingPlays(storageRef.current(), postRef.current);
      } while (flushAgain.current);
    } finally {
      flushing.current = false;
    }
  }, []);

  // Send what an earlier visit left, again when the browser is back online,
  // and every minute while anything is still waiting.
  useEffect(() => {
    void flush();
    const onOnline = () => void flush();
    window.addEventListener("online", onOnline);
    const timer = setInterval(() => {
      if (readPendingPlays(storageRef.current()).length) void flush();
    }, PENDING_RETRY_MS);
    return () => {
      window.removeEventListener("online", onOnline);
      clearInterval(timer);
    };
  }, [flush]);

  useEffect(() => {
    if (serverTarget) trackerRef.current?.abandon();
  }, [serverTarget]);

  useEffect(() => {
    if (serverTarget) return;
    const play = trackerRef.current?.update({ track, position, duration, playing });
    if (!play) return;
    addPendingPlay(storageRef.current(), {
      ...play,
      output_name: browserOutputName(airPlayActive),
    });
    void flush();
  }, [track, position, duration, playing, airPlayActive, serverTarget, flush]);
}
