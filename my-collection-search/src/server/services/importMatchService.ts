import type { ImportCandidate, ImportMatchMethod, ImportOfferFile } from "@groovenet/contracts";
import {
  importOfferRepository,
  type MatchTrack,
} from "@/server/repositories/importOfferRepository";

/**
 * Matching an offered file to a track (#1679, design §5.1). The core decides, never the
 * provider, and only a confident match is accepted without the owner:
 *
 * 1. a Discogs release id tag, then the track within that owned release;
 * 2. ISRC;
 * 3. album artist + album + track number (or title) within an owned release;
 * 4. artist + title, with durations within 3 s.
 *
 * Anything else goes to review with the candidates found. A match to a track that already
 * has audio also goes to review (fill never touches it; the owner may choose replace).
 */

/** Durations may differ by this much and still be the same recording. */
export const DURATION_TOLERANCE_SECONDS = 3;

export type MatchOutcome = {
  status: "accepted" | "review";
  method: ImportMatchMethod | null;
  track_id: string | null;
  reason: "no_match" | "ambiguous" | "has_audio" | null;
  candidates: ImportCandidate[];
};

/** Lower case, accents and punctuation gone: "Café (Remix)" and "cafe remix" compare equal. */
export function normalise(value: string | undefined | null): string {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

/** "3/12" is track 3; a vinyl position such as "A2" is kept; nothing parseable is null. */
export function parseTrackNumber(value: string | undefined): string | null {
  const first = value?.split("/")[0].trim();
  if (!first) return null;
  return /^\d+$/.test(first) ? String(Number(first)) : first.toUpperCase();
}

const durationClose = (file: ImportOfferFile, track: MatchTrack): boolean =>
  file.duration_seconds != null &&
  track.duration_seconds != null &&
  Math.abs(file.duration_seconds - track.duration_seconds) <= DURATION_TOLERANCE_SECONDS;

const durationConflicts = (file: ImportOfferFile, track: MatchTrack): boolean =>
  file.duration_seconds != null &&
  track.duration_seconds != null &&
  Math.abs(file.duration_seconds - track.duration_seconds) > DURATION_TOLERANCE_SECONDS;

const candidateOf = (track: MatchTrack, method: ImportMatchMethod): ImportCandidate => ({
  track_id: track.track_id,
  title: track.title,
  artist: track.artist,
  album: track.album,
  position: track.position,
  has_audio: track.has_audio,
  method,
});

/** The track of one release this file is: by title, else by position or order, with duration. */
function pickInRelease(file: ImportOfferFile, tracks: MatchTrack[]): MatchTrack[] {
  const title = normalise(file.tags.title);
  const byTitle = title ? tracks.filter((t) => normalise(t.title) === title) : [];
  if (byTitle.length === 1 && !durationConflicts(file, byTitle[0])) return byTitle;
  if (byTitle.length > 1) return byTitle;

  const number = parseTrackNumber(file.tags.track_number);
  if (!number) return byTitle;
  const byPosition = tracks.filter((t) => t.position?.trim().toUpperCase() === number);
  const ordinal = /^\d+$/.test(number) ? tracks[Number(number) - 1] : undefined;
  const numbered = byPosition.length > 0 ? byPosition : ordinal ? [ordinal] : [];
  // A position alone is a guess for an untitled file: the length has to agree too.
  if (numbered.length === 1 && durationClose(file, numbered[0])) return numbered;
  return numbered.length > 0 ? numbered : byTitle;
}

/** The one confident track: accepted, or review when it already has audio. */
function confidentOutcome(track: MatchTrack, method: ImportMatchMethod): MatchOutcome {
  const candidates = [candidateOf(track, method)];
  return track.has_audio
    ? { status: "review", method, track_id: track.track_id, reason: "has_audio", candidates }
    : { status: "accepted", method, track_id: track.track_id, reason: null, candidates };
}

function isConfident(file: ImportOfferFile, found: MatchTrack[]): boolean {
  if (found.length !== 1) return false;
  const [track] = found;
  // A conflicting length means a different edit, whatever the tags say.
  return !durationConflicts(file, track);
}

export const importMatchService = {
  async match(friendId: number, file: ImportOfferFile): Promise<MatchOutcome> {
    const { tags } = file;
    const seen = new Map<string, ImportCandidate>();
    const remember = (found: MatchTrack[], method: ImportMatchMethod) => {
      for (const t of found)
        if (!seen.has(t.track_id)) seen.set(t.track_id, candidateOf(t, method));
    };

    const releaseId = tags.discogs_release_id?.trim();
    if (releaseId) {
      const found = pickInRelease(
        file,
        await importOfferRepository.tracksOfRelease(friendId, releaseId),
      );
      remember(found, "discogs_release");
      if (isConfident(file, found)) return confidentOutcome(found[0], "discogs_release");
    }

    const isrc = tags.isrc?.trim();
    if (isrc) {
      const found = await importOfferRepository.tracksByIsrc(friendId, isrc);
      remember(found, "isrc");
      if (isConfident(file, found)) return confidentOutcome(found[0], "isrc");
    }

    const album = normalise(tags.album);
    const albumArtist = normalise(tags.album_artist ?? tags.artist);
    if (album && albumArtist) {
      const inAlbum = await importOfferRepository.tracksOfAlbum(friendId, album);
      // Only the releases by this artist: the title alone ("Greatest Hits") says little.
      const byArtist = inAlbum.filter(
        (t) => normalise(t.artist) === albumArtist || albumArtist === "variousartists",
      );
      const releases = new Map<string, MatchTrack[]>();
      for (const t of byArtist.length > 0 ? byArtist : inAlbum) {
        releases.set(t.release_id ?? "", [...(releases.get(t.release_id ?? "") ?? []), t]);
      }
      // Two owned copies of one album are ambiguous, never a guess between them.
      const picks = [...releases.values()].flatMap((tracks) => pickInRelease(file, tracks));
      remember(picks, "album_track");
      if (releases.size === 1 && byArtist.length > 0 && isConfident(file, picks)) {
        return confidentOutcome(picks[0], "album_track");
      }
    }

    const title = normalise(tags.title);
    const artist = normalise(tags.artist);
    if (title && artist) {
      const byTitle = (await importOfferRepository.tracksByTitle(friendId, title)).filter(
        (t) => normalise(t.artist) === artist,
      );
      remember(byTitle, "artist_title");
      // Without both durations a title match alone is a coincidence waiting to happen.
      const close = byTitle.filter((t) => durationClose(file, t));
      if (close.length === 1) return confidentOutcome(close[0], "artist_title");
    }

    return {
      status: "review",
      method: null,
      track_id: null,
      reason: seen.size > 0 ? "ambiguous" : "no_match",
      candidates: [...seen.values()].slice(0, 5),
    };
  },
};
