"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import type { Track } from "@/types/track";

type UseAudioEngineArgs = {
  audioRef: RefObject<HTMLAudioElement | null>;
  playlistRef: RefObject<Track[]>;
  currentTrackIndex: number | null;
  isPlaying: boolean;
  plVersion: number;
  volume: number;
  onEnded: () => void;
  onPlaybackError: () => void;
};

const MAX_STREAM_RETRIES = 2;
const STREAM_RETRY_BASE_MS = 1000;

function toAudioFilename(localAudioUrl: string | null | undefined): string {
  const raw = (localAudioUrl ?? "").trim();
  if (!raw) return "";
  const withoutQuery = raw.split("?")[0];
  const segments = withoutQuery.split("/").filter(Boolean);
  return segments.length ? segments[segments.length - 1] : "";
}

export function useAudioEngine({
  audioRef,
  playlistRef,
  currentTrackIndex,
  isPlaying,
  plVersion,
  volume,
  onEnded,
  onPlaybackError,
}: UseAudioEngineArgs) {
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const pendingSeekRef = useRef<number | null>(null);
  const lastTrackIdRef = useRef<string | null>(null);
  const playRequestedRef = useRef(false);
  const streamRetriesRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearStreamRetry = useCallback(() => {
    if (retryTimerRef.current !== null) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
    streamRetriesRef.current = 0;
  }, []);

  useEffect(() => clearStreamRetry, [clearStreamRetry]);

  const failPlayback = useCallback(
    (decodeError: boolean) => {
      const audio = audioRef.current;
      if (!audio) return;
      const track = currentTrackIndex === null ? null : playlistRef.current[currentTrackIndex];
      setPlaybackError(
        decodeError && track?.audio_codec?.toLowerCase() === "alac"
          ? "This browser can't play ALAC. Choose another track or download it as FLAC."
          : "This browser couldn't play this audio file. Try another track or download it again.",
      );
      playRequestedRef.current = false;
      pendingSeekRef.current = null;
      clearStreamRetry();
      audio.pause();
      onPlaybackError();
    },
    [audioRef, currentTrackIndex, playlistRef, onPlaybackError, clearStreamRetry],
  );

  const tryPlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const source = audio.src;
    audio.play().catch((err: unknown) => {
      const name =
        typeof err === "object" &&
        err !== null &&
        "name" in err &&
        typeof (err as { name?: unknown }).name === "string"
          ? (err as { name: string }).name
          : "Error";
      if (audio.src === source && (name === "NotSupportedError" || name === "EncodingError")) {
        failPlayback(true);
      }
      console.warn("[Player] audio.play() failed:", name);
    });
  }, [audioRef, failPlayback]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const pl = playlistRef.current;
    if (isPlaying && currentTrackIndex !== null && pl[currentTrackIndex]) {
      setPlaybackError(null);
      playRequestedRef.current = true;
      tryPlay();
    } else {
      playRequestedRef.current = false;
      audio.pause();
    }
  }, [audioRef, currentTrackIndex, isPlaying, plVersion, playlistRef, tryPlay]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const pl = playlistRef.current;
    const track = currentTrackIndex !== null ? pl[currentTrackIndex] : null;

    if (!track) {
      clearStreamRetry();
      setPlaybackError(null);
      playRequestedRef.current = false;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      setDuration(audio.duration || 0);
      return;
    }

    if (lastTrackIdRef.current !== track.track_id) {
      clearStreamRetry();
      setPlaybackError(null);
      const filename = toAudioFilename(track.local_audio_url);
      audio.src = `/api/audio?filename=${encodeURIComponent(filename)}`;
      audio.load();
      lastTrackIdRef.current = track.track_id;
      setCurrentTime(0);
      setDuration(0);
    }

    if (isPlaying) {
      playRequestedRef.current = true;
      tryPlay();
    } else {
      playRequestedRef.current = false;
      audio.pause();
    }
  }, [audioRef, clearStreamRetry, currentTrackIndex, isPlaying, plVersion, playlistRef, tryPlay]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume;
    }
  }, [audioRef, plVersion, volume]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onTimeUpdate = () => setCurrentTime(audio.currentTime || 0);
    const onLoadedMetadata = () => {
      setDuration(audio.duration || 0);
      if (pendingSeekRef.current != null && Number.isFinite(pendingSeekRef.current)) {
        const dur = audio.duration || 0;
        const clamped = Math.max(0, Math.min(dur || 0, pendingSeekRef.current));
        try {
          audio.currentTime = clamped;
          setCurrentTime(clamped);
        } catch {}
        pendingSeekRef.current = null;
      }
    };
    const onDurationChange = () => setDuration(audio.duration || 0);
    const onCanPlay = () => {
      if (playRequestedRef.current) {
        tryPlay();
      }
    };
    const onPlaying = () => {
      streamRetriesRef.current = 0;
    };
    const onError = () => {
      const code = audio.error?.code ?? "unknown";
      const msg = audio.error?.message ?? "Unknown media error";
      console.error(`[Player] media error code=${code}: ${msg}`);
      // MEDIA_ERR_NETWORK: the connection dropped mid-stream (deploy, proxy
      // restart, network loss). Reload the same URL and seek back; the
      // element issues a Range request. Decode errors fail immediately.
      if (code === 2 && audio.src && streamRetriesRef.current < MAX_STREAM_RETRIES) {
        const attempt = streamRetriesRef.current++;
        const position = pendingSeekRef.current ?? (audio.currentTime || 0);
        const source = audio.src;
        if (retryTimerRef.current !== null) clearTimeout(retryTimerRef.current);
        retryTimerRef.current = setTimeout(
          () => {
            retryTimerRef.current = null;
            if (audio.src !== source) return;
            pendingSeekRef.current = position;
            audio.load();
            if (playRequestedRef.current) tryPlay();
          },
          STREAM_RETRY_BASE_MS * 2 ** attempt,
        );
        return;
      }
      failPlayback(code === 3 || code === 4);
    };
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("loadedmetadata", onLoadedMetadata);
    audio.addEventListener("durationchange", onDurationChange);
    audio.addEventListener("canplay", onCanPlay);
    audio.addEventListener("error", onError);
    audio.addEventListener("playing", onPlaying);
    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("loadedmetadata", onLoadedMetadata);
      audio.removeEventListener("durationchange", onDurationChange);
      audio.removeEventListener("canplay", onCanPlay);
      audio.removeEventListener("error", onError);
      audio.removeEventListener("playing", onPlaying);
    };
  }, [audioRef, currentTrackIndex, plVersion, tryPlay, failPlayback]);

  const seek = useCallback(
    (time: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const dur = Number.isFinite(duration) && duration > 0 ? duration : audio.duration || 0;
      const clamped = Math.max(0, Math.min(dur || 0, time));
      try {
        audio.currentTime = clamped;
        setCurrentTime(clamped);
      } catch {}
    },
    [audioRef, duration],
  );

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const handleEnded = () => onEnded();
    audio.addEventListener("ended", handleEnded);
    return () => audio.removeEventListener("ended", handleEnded);
  }, [audioRef, onEnded]);

  const audioElement = useMemo(
    () => (
      <audio
        id="playlist-audio"
        ref={audioRef}
        preload="auto"
        playsInline
        crossOrigin="anonymous"
        controls
        style={{ display: "none" }}
      />
    ),
    [audioRef],
  );

  return {
    playbackError,
    currentTime,
    duration,
    pendingSeekRef,
    seek,
    audioElement,
  };
}
