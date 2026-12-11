import {
  advanceProgress,
  initialProgress,
  isPlay,
  type ListenProgress,
} from "@groovenet/contracts";

/** The slice of a track the tracker needs to log a play. */
export type TrackedTrack = {
  track_id: string;
  friend_id: number;
  release_id?: string | null;
};

/** A play that passed the shared rule, ready to post as a digital spin. */
export type LocalPlay = {
  track_id: string;
  friend_id: number;
  release_id: string;
  /** When this queue entry started playing, as an ISO string. */
  played_at: string;
};

export type PlayerSample = {
  track: TrackedTrack | null;
  position: number;
  /** Seconds, or null (or 0 / NaN) while unknown. */
  duration: number | null;
  playing: boolean;
};

type Entry = {
  trackId: string;
  startedAt: Date | null;
  progress: ListenProgress;
  logged: boolean;
  /** Set when a server player took over mid-track: this entry never counts. */
  abandoned: boolean;
};

/** Seconds from the start below which a jump back is a restart of the track. */
const RESTART_SECONDS = 1.5;

/**
 * Counts listening in the browser's own player with the shared rule
 * (`@groovenet/contracts` playThreshold, the daemon's), one queue entry at a
 * time. A new entry starts when the track changes, or when a track already
 * logged is restarted from the top, so a replay is a second play. Pure, so
 * the provider stays thin and the rules are unit tested.
 */
export class LocalPlayTracker {
  private entry: Entry | null = null;

  constructor(private readonly now: () => Date = () => new Date()) {}

  /** Fold one position update in; returns the play the first time it counts. */
  update(sample: PlayerSample): LocalPlay | null {
    const { track } = sample;
    if (!track) {
      this.entry = null;
      return null;
    }
    const entry = this.entryFor(track.track_id, sample.position);
    if (entry.abandoned) {
      entry.progress = { ...entry.progress, lastPosition: sample.position };
      return null;
    }
    if (sample.playing && entry.startedAt === null) entry.startedAt = this.now();
    entry.progress = advanceProgress(entry.progress, sample.position, sample.playing);
    if (entry.logged || !track.release_id) return null;
    const duration =
      sample.duration !== null && Number.isFinite(sample.duration) && sample.duration > 0
        ? sample.duration
        : null;
    if (!isPlay(entry.progress.listened, duration)) return null;
    entry.logged = true;
    return {
      track_id: track.track_id,
      friend_id: track.friend_id,
      release_id: track.release_id,
      // Listening only counts while playing, which is when startedAt is set.
      played_at: (entry.startedAt as Date).toISOString(),
    };
  }

  /**
   * A server player took over: the daemon logs from here, so the entry playing
   * now stops counting in the browser for good.
   */
  abandon(): void {
    if (this.entry) this.entry.abandoned = true;
  }

  private entryFor(trackId: string, position: number): Entry {
    const current = this.entry;
    const restarted =
      current !== null &&
      current.logged &&
      position < RESTART_SECONDS &&
      // An entry always starts from a position, so lastPosition is never null here.
      (current.progress.lastPosition as number) > position + RESTART_SECONDS;
    if (current && current.trackId === trackId && !restarted) return current;
    this.entry = {
      trackId,
      startedAt: null,
      progress: { ...initialProgress, lastPosition: position },
      logged: false,
      abandoned: false,
    };
    return this.entry;
  }
}
