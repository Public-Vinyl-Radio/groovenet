import type { SpinDerived, SpinMedium, SpinProvenance, SpinTrackRef } from "@groovenet/contracts";
import { compareTrackPositions, normalizeAlbumTrackSides } from "@/lib/albumTrackPosition";
import { encodeSpinCursor, type SpinCursor } from "@/lib/spinCursor";
import { withDbTransaction } from "@/lib/serverDb";
import { withArtistCredits } from "@/server/services/artistCreditService";
import { DIGITAL_PLAY_ALREADY_LOGGED } from "@/server/services/spinErrors";
import { albumRepository } from "@/server/repositories/albumRepository";
import { trackRepository } from "@/server/repositories/trackRepository";
import {
  spinSessionRepository,
  type CreateSpinSessionSelectionInput,
  type ListedSpinSessionRow,
  type ListSpinSessionsFilters,
  type SpinSessionRow,
  type SpinSessionSelectionRow,
} from "@/server/repositories/spinSessionRepository";
import {
  trackSpinEventRepository,
  type TrackSpinEventRow,
  type TopTrackSpinEventRow,
} from "@/server/repositories/trackSpinEventRepository";
import type { ArtistCreditRef } from "@/api-contract/schemas";
import type { Album, Track } from "@/types/track";

type SpinListItem = SpinSessionDetail & {
  derived: SpinSessionDetail["derived"];
  album: {
    title: string | null;
    artist: string | null;
    thumbnail: string | null;
    artists: ArtistCreditRef[];
  } | null;
};

const UNIQUE_VIOLATION = "23505";

export type CreateSpinSessionInput = {
  friend_id: number;
  release_id: string;
  medium?: SpinMedium;
  output_name?: string | null;
  played_at: string | Date;
  note?: string | null;
  context_type?: string | null;
  provenance?: Exclude<SpinProvenance, "playlist">;
  source_id?: string | null;
  detection_id?: string | null;
  confidence?: number | null;
} & (
  | {
      side_keys: string[];
      track_refs?: never;
    }
  | {
      side_keys?: never;
      track_refs: SpinTrackRef[];
    }
);

export type UpdateSpinSessionInput = {
  played_at?: string | Date;
  note?: string | null;
  context_type?: string | null;
  /** A new selection replaces the old one; at most one of these. */
  side_keys?: string[];
  track_refs?: SpinTrackRef[];
};

export type SpinSessionDetail = {
  session: SpinSessionRow;
  selections: SpinSessionSelectionRow[];
  track_events: TrackSpinEventRow[];
  derived: SpinDerived;
};

export type SpinTopTrackSummary = Omit<TopTrackSpinEventRow, "last_played_at"> & {
  last_played_at: string;
};

type ExpandedTrack = {
  track: Track;
  side_key: string | null;
};

function normalizeTimestamp(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function normalizeSessionRow<
  T extends {
    played_at: Date | string;
    created_at: Date | string;
    updated_at: Date | string;
    playlist_played_at?: Date | string | null;
  },
>(row: T): T & { played_at: string; created_at: string; updated_at: string } {
  return {
    ...row,
    played_at: normalizeTimestamp(row.played_at),
    created_at: normalizeTimestamp(row.created_at),
    updated_at: normalizeTimestamp(row.updated_at),
    ...(row.playlist_played_at != null
      ? { playlist_played_at: normalizeTimestamp(row.playlist_played_at) }
      : {}),
  };
}

function normalizeSelectionRow<T extends { created_at: Date | string }>(
  row: T,
): T & { created_at: string } {
  return {
    ...row,
    created_at: normalizeTimestamp(row.created_at),
  };
}

function normalizeTrackEventRow<T extends { played_at: Date | string; created_at: Date | string }>(
  row: T,
): T & { played_at: string; created_at: string } {
  return {
    ...row,
    played_at: normalizeTimestamp(row.played_at),
    created_at: normalizeTimestamp(row.created_at),
  };
}

function toTrackEvents(
  expandedTracks: ExpandedTrack[],
  friendId: number,
  releaseId: string,
  playedAt: string | Date,
) {
  return expandedTracks.map((expanded, ordinal) => ({
    friend_id: friendId,
    release_id: releaseId,
    track_id: expanded.track.track_id,
    played_at: playedAt,
    ordinal,
    side_key: expanded.side_key,
    position_snapshot: expanded.track.position == null ? null : String(expanded.track.position),
    title_snapshot: expanded.track.title,
    artist_snapshot: expanded.track.artist,
    album_snapshot: expanded.track.album,
  }));
}

function normalizeTopTrackRow<T extends { last_played_at: Date | string }>(
  row: T,
): T & { last_played_at: string } {
  return {
    ...row,
    last_played_at: normalizeTimestamp(row.last_played_at),
  };
}

function toIsoStringIfDate(value: unknown): string | undefined {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : undefined;
}

function normalizeAlbumRow(album: Album): Album {
  return {
    ...album,
    date_added: toIsoStringIfDate(album.date_added),
    date_changed: toIsoStringIfDate(album.date_changed),
    created_at: toIsoStringIfDate(album.created_at),
    updated_at: toIsoStringIfDate(album.updated_at),
  };
}

export class SpinLoggingService {
  async getAlbumPlayableStructure(
    releaseId: string,
    friendId: number,
  ): Promise<null | {
    album: Album;
    sides: Array<{
      side_key: string;
      side_label: string;
      ordinal: number;
      track_count: number;
      tracks: Array<{
        track_id: string;
        friend_id: number;
        position: string | number | null | undefined;
        title: string;
        artist: string;
      }>;
    }>;
  }> {
    const album = await albumRepository.getAlbumByReleaseAndFriend(releaseId, friendId);
    if (!album) return null;

    const tracks = await albumRepository.getTracksByReleaseAndFriend(releaseId, friendId);
    const sides = normalizeAlbumTrackSides(tracks).map((side) => ({
      side_key: side.side_key,
      side_label: side.side_label,
      ordinal: side.ordinal,
      track_count: side.track_count,
      tracks: side.tracks.map((track) => ({
        track_id: track.track_id,
        friend_id: track.friend_id,
        position: track.position,
        title: track.title,
        artist: track.artist,
      })),
    }));

    return {
      album: normalizeAlbumRow(album),
      sides,
    };
  }

  async createSpinSession(input: CreateSpinSessionInput): Promise<SpinSessionDetail> {
    const {
      selectionMode,
      selections,
      expandedTracks,
      selectedSideCount,
      albumSideCount,
      isFullAlbumSpin,
    } = await this.expandSelection(input.release_id, input.friend_id, input, input.medium);

    const result = await withDbTransaction(async (client) => {
      const session = await spinSessionRepository
        .createSession(client, {
          friend_id: input.friend_id,
          release_id: input.release_id,
          medium: input.medium,
          output_name: input.medium === "digital" ? (input.output_name ?? null) : null,
          selection_mode: input.provenance === "automatic" ? "automatic" : selectionMode,
          played_at: input.played_at,
          note: input.note ?? null,
          context_type: input.context_type ?? null,
          provenance: input.provenance,
          source_id: input.source_id,
          detection_id: input.detection_id,
          confidence: input.confidence,
        })
        .catch((error: unknown) => {
          if (
            (error as { code?: string }).code === UNIQUE_VIOLATION &&
            input.medium === "digital"
          ) {
            throw new Error(DIGITAL_PLAY_ALREADY_LOGGED);
          }
          throw error;
        });

      const insertedSelections = await spinSessionRepository.insertSelections(
        client,
        session.id,
        selections,
      );

      const insertedTrackEvents = await trackSpinEventRepository.insertEvents(
        client,
        session.id,
        toTrackEvents(expandedTracks, input.friend_id, input.release_id, input.played_at),
      );

      return {
        session,
        selections: insertedSelections,
        track_events: insertedTrackEvents,
        derived: {
          is_full_album_spin: isFullAlbumSpin,
          selected_side_count: selectedSideCount,
          album_side_count: albumSideCount,
          track_count: insertedTrackEvents.length,
        },
      };
    });

    return {
      session: normalizeSessionRow(result.session),
      selections: result.selections.map(normalizeSelectionRow),
      track_events: result.track_events.map(normalizeTrackEventRow),
      derived: result.derived,
    };
  }

  async findAutomaticSessionByDetectionId(detectionId: string): Promise<SpinSessionRow | null> {
    return spinSessionRepository.findAutomaticSessionByDetectionId(detectionId);
  }

  /** Create one provenance-stamped, single-track session from a confirmed window. */
  async createAutomaticSpinSession(input: {
    detection_id: string;
    source_id: string;
    track_id: string;
    friend_id: number;
    played_at: string | Date;
    confidence: number;
  }): Promise<SpinSessionDetail> {
    const track = await trackRepository.findTrackByTrackIdAndFriendId(
      input.track_id,
      input.friend_id,
    );
    if (!track?.release_id) throw new Error("Detected track has no release");
    return this.createSpinSession({
      friend_id: input.friend_id,
      release_id: track.release_id,
      played_at: input.played_at,
      track_refs: [{ track_id: input.track_id, friend_id: input.friend_id }],
      provenance: "automatic",
      source_id: input.source_id,
      detection_id: input.detection_id,
      confidence: input.confidence,
    });
  }

  /**
   * One page of the list, newest first. Fetches one row past `limit` to know
   * whether another page exists; `next_cursor` is then the sort key of the
   * last returned item. `cursor` has already been decoded by the caller.
   */
  async listSpinSessionsPage(
    filters: Omit<ListSpinSessionsFilters, "after"> & { cursor?: SpinCursor },
  ): Promise<{ items: SpinListItem[]; next_cursor: string | null }> {
    const { cursor, ...rest } = filters;
    const limit = rest.limit ?? 50;
    const rows = await spinSessionRepository.listSessions({
      ...rest,
      limit: limit + 1,
      after: cursor,
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const items = await this.hydrateSessions(page);
    const last = page[page.length - 1];
    return {
      items,
      next_cursor:
        hasMore && last
          ? encodeSpinCursor({ played_at: last.played_at_cursor, id: last.id })
          : null,
    };
  }

  async listSpinSessions(filters: Omit<ListSpinSessionsFilters, "after">): Promise<SpinListItem[]> {
    return this.hydrateSessions(await spinSessionRepository.listSessions(filters));
  }

  private async hydrateSessions(sessions: ListedSpinSessionRow[]): Promise<SpinListItem[]> {
    const sessionIds = sessions.map((session) => session.id);
    const selections = await spinSessionRepository.listSelectionsBySessionIds(sessionIds);
    const trackEvents = await trackSpinEventRepository.listEventsBySessionIds(sessionIds);

    const selectionsBySessionId = new Map<number, SpinSessionSelectionRow[]>();
    const trackEventsBySessionId = new Map<number, TrackSpinEventRow[]>();

    for (const selection of selections) {
      const group = selectionsBySessionId.get(selection.session_id) ?? [];
      group.push(normalizeSelectionRow(selection));
      selectionsBySessionId.set(selection.session_id, group);
    }
    for (const event of trackEvents) {
      const group = trackEventsBySessionId.get(event.session_id) ?? [];
      group.push(normalizeTrackEventRow(event));
      trackEventsBySessionId.set(event.session_id, group);
    }

    // One batched credits read for every listed album (#1422), not one per spin.
    const { albums: creditedAlbums } = await withArtistCredits(
      sessions
        .filter((session) => session.album_title != null)
        .map((session) => ({ release_id: session.release_id, friend_id: session.friend_id })),
      [],
    );
    const creditsByAlbum = new Map(
      creditedAlbums.map((a) => [`${a.friend_id}:${a.release_id}`, a.artists]),
    );

    return sessions.map(
      ({ album_title, album_artist, album_thumbnail, played_at_cursor: _cursor, ...session }) => {
        const sessionSelections = selectionsBySessionId.get(session.id) ?? [];
        const sessionTrackEvents = trackEventsBySessionId.get(session.id) ?? [];
        const selectedSideCount = new Set(
          sessionSelections
            .filter((selection) => selection.selection_type === "side")
            .map((selection) => selection.side_key)
            .filter((sideKey): sideKey is string => Boolean(sideKey)),
        ).size;

        return {
          session: normalizeSessionRow(session),
          selections: sessionSelections,
          track_events: sessionTrackEvents,
          derived: {
            is_full_album_spin: false,
            selected_side_count: selectedSideCount,
            album_side_count: 0,
            track_count: sessionTrackEvents.length,
          },
          // albums.title is NOT NULL, so a null one means no albums row: the spin
          // outlived its album, and the event snapshots still name it.
          album:
            album_title == null
              ? null
              : {
                  title: album_title,
                  artist: album_artist,
                  thumbnail: album_thumbnail,
                  artists: creditsByAlbum.get(`${session.friend_id}:${session.release_id}`) ?? [],
                },
        };
      },
    );
  }

  /**
   * Edit a spin. A new selection replaces the old selections and track events
   * in the same transaction, since play counts are read from those events.
   * A time-only change moves the events with it. Editing a spin the listener
   * detected keeps its provenance and records the correction in corrected_at.
   * Null when the spin is not the friend's.
   */
  async updateSpinSession(
    sessionId: number,
    friendId: number,
    input: UpdateSpinSessionInput,
  ): Promise<SpinSessionDetail | null> {
    const hasSelection = Array.isArray(input.side_keys) || Array.isArray(input.track_refs);

    const result = await withDbTransaction(async (client) => {
      const existing = await spinSessionRepository.findSessionForUpdate(
        client,
        sessionId,
        friendId,
      );
      if (!existing) return null;

      const expansion = hasSelection
        ? await this.expandSelection(existing.release_id, friendId, input, existing.medium)
        : null;
      const playedAt = input.played_at ?? existing.played_at;

      const session = await spinSessionRepository.updateSession(client, sessionId, {
        selection_mode: expansion?.selectionMode,
        played_at: input.played_at,
        note: input.note,
        context_type: input.context_type,
        mark_corrected: existing.provenance === "automatic",
      });

      if (expansion) {
        await spinSessionRepository.deleteSelections(client, sessionId);
        await trackSpinEventRepository.deleteEventsBySessionId(client, sessionId);
        const selections = await spinSessionRepository.insertSelections(
          client,
          sessionId,
          expansion.selections,
        );
        const trackEvents = await trackSpinEventRepository.insertEvents(
          client,
          sessionId,
          toTrackEvents(expansion.expandedTracks, friendId, existing.release_id, playedAt),
        );
        return {
          session,
          selections,
          track_events: trackEvents,
          derived: {
            is_full_album_spin: expansion.isFullAlbumSpin,
            selected_side_count: expansion.selectedSideCount,
            album_side_count: expansion.albumSideCount,
            track_count: trackEvents.length,
          },
        };
      }

      const selections = await spinSessionRepository.listSelectionsBySessionIds([sessionId]);
      const trackEvents =
        input.played_at !== undefined
          ? await trackSpinEventRepository.setPlayedAtForSession(client, sessionId, playedAt)
          : await trackSpinEventRepository.listEventsBySessionIds([sessionId]);
      return {
        session,
        selections,
        track_events: trackEvents,
        derived: {
          is_full_album_spin: false,
          selected_side_count: selections.filter((s) => s.selection_type === "side").length,
          album_side_count: 0,
          track_count: trackEvents.length,
        },
      };
    });

    if (!result) return null;
    return {
      session: normalizeSessionRow(result.session),
      selections: result.selections.map(normalizeSelectionRow),
      track_events: result.track_events.map(normalizeTrackEventRow),
      derived: result.derived,
    };
  }

  async deleteSpinSession(sessionId: number, friendId: number): Promise<SpinSessionRow | null> {
    const deleted = await withDbTransaction(async (client) => {
      return await spinSessionRepository.deleteSession(client, sessionId, friendId);
    });

    return deleted ? normalizeSessionRow(deleted) : null;
  }

  async listTopTracks(filters: {
    friend_id: number;
    release_id?: string;
    limit?: number;
    offset?: number;
  }): Promise<SpinTopTrackSummary[]> {
    const rows = await trackSpinEventRepository.listTopTracks(filters);
    return rows.map(normalizeTopTrackRow);
  }

  async getTrackStats(query: {
    friend_id: number;
    track_id: string;
  }): Promise<{ play_count: number; last_played_at: string | null }> {
    const row = await trackSpinEventRepository.getTrackStats(query.friend_id, query.track_id);
    return {
      play_count: row.play_count,
      last_played_at: row.last_played_at ? normalizeTimestamp(row.last_played_at) : null,
    };
  }

  /** Resolve a side or track selection against the album's tracks. */
  private async expandSelection(
    releaseId: string,
    friendId: number,
    selection: { side_keys?: string[]; track_refs?: SpinTrackRef[] },
    medium: SpinMedium = "vinyl",
  ) {
    const album = await albumRepository.getAlbumByReleaseAndFriend(releaseId, friendId);
    if (!album || (medium === "vinyl" && (album.ownership ?? "owned") !== "owned")) {
      throw new Error("Album not found");
    }

    const albumTracks = await albumRepository.getTracksByReleaseAndFriend(releaseId, friendId);
    if (albumTracks.length === 0) {
      throw new Error("Album has no tracks to log");
    }

    const orderedTracks = [...albumTracks].sort((a, b) =>
      compareTrackPositions(a.position, b.position),
    );
    const normalizedSides = normalizeAlbumTrackSides(orderedTracks);

    if (Array.isArray(selection.side_keys)) {
      return this.expandSideSelections(selection.side_keys, normalizedSides);
    }
    if (Array.isArray(selection.track_refs)) {
      return this.expandTrackSelections(selection.track_refs, orderedTracks, normalizedSides);
    }
    throw new Error("Provide exactly one of side_keys or track_refs");
  }

  private expandSideSelections(
    sideKeys: string[],
    normalizedSides: Array<{ side_key: string; tracks: Track[] }>,
  ): {
    selectionMode: "sides";
    selections: CreateSpinSessionSelectionInput[];
    expandedTracks: ExpandedTrack[];
    selectedSideCount: number;
    albumSideCount: number;
    isFullAlbumSpin: boolean;
  } {
    const normalizedRequestedSides = sideKeys.map((sideKey) => sideKey.trim().toUpperCase());
    if (normalizedRequestedSides.length === 0) {
      throw new Error("At least one side must be selected");
    }
    if (new Set(normalizedRequestedSides).size !== normalizedRequestedSides.length) {
      throw new Error("Duplicate side keys are not allowed");
    }

    const expandedTracks: ExpandedTrack[] = [];
    const selectedSideSet = new Set(normalizedRequestedSides);

    for (const requestedSide of normalizedRequestedSides) {
      const tracksForSide = normalizedSides.find(
        (normalizedSide) => normalizedSide.side_key === requestedSide,
      )?.tracks;
      if (!tracksForSide) {
        throw new Error(`Invalid side key: ${requestedSide}`);
      }
      for (const track of tracksForSide) {
        expandedTracks.push({
          track,
          side_key: requestedSide,
        });
      }
    }

    const selections = normalizedRequestedSides.map((sideKey, ordinal) => ({
      ordinal,
      selection_type: "side" as const,
      side_key: sideKey,
    }));

    return {
      selectionMode: "sides",
      selections,
      expandedTracks,
      selectedSideCount: selectedSideSet.size,
      albumSideCount: normalizedSides.length,
      isFullAlbumSpin: selectedSideSet.size > 0 && selectedSideSet.size === normalizedSides.length,
    };
  }

  private expandTrackSelections(
    trackRefs: SpinTrackRef[],
    orderedTracks: Track[],
    normalizedSides: Array<{ side_key: string; tracks: Track[] }>,
  ): {
    selectionMode: "tracks";
    selections: CreateSpinSessionSelectionInput[];
    expandedTracks: ExpandedTrack[];
    selectedSideCount: number;
    albumSideCount: number;
    isFullAlbumSpin: boolean;
  } {
    if (trackRefs.length === 0) {
      throw new Error("At least one track must be selected");
    }

    const trackByCompositeKey = new Map<string, Track>();
    const sideByTrackCompositeKey = new Map<string, string | null>();

    for (const track of orderedTracks) {
      const key = `${track.track_id}:${track.friend_id}`;
      trackByCompositeKey.set(key, track);
    }
    for (const normalizedSide of normalizedSides) {
      for (const track of normalizedSide.tracks) {
        sideByTrackCompositeKey.set(
          `${track.track_id}:${track.friend_id}`,
          normalizedSide.side_key,
        );
      }
    }

    const seenKeys = new Set<string>();
    const selections: CreateSpinSessionSelectionInput[] = [];
    const expandedTracks: ExpandedTrack[] = [];
    const selectedSides = new Set<string>();

    trackRefs.forEach((trackRef, ordinal) => {
      if (trackRef.friend_id !== orderedTracks[0]?.friend_id) {
        throw new Error("Track friend_id must match the owning album friend_id");
      }
      const compositeKey = `${trackRef.track_id}:${trackRef.friend_id}`;
      if (seenKeys.has(compositeKey)) {
        throw new Error(`Duplicate track selection: ${trackRef.track_id}`);
      }
      seenKeys.add(compositeKey);

      const track = trackByCompositeKey.get(compositeKey);
      if (!track) {
        throw new Error(`Track does not belong to album: ${trackRef.track_id}`);
      }
      const sideKey = sideByTrackCompositeKey.get(compositeKey) ?? null;
      if (sideKey) selectedSides.add(sideKey);

      selections.push({
        ordinal,
        selection_type: "track",
        track_id: track.track_id,
        friend_id: track.friend_id,
        position_snapshot: track.position == null ? null : String(track.position),
      });
      expandedTracks.push({
        track,
        side_key: sideKey,
      });
    });

    return {
      selectionMode: "tracks",
      selections,
      expandedTracks,
      selectedSideCount: selectedSides.size,
      albumSideCount: normalizedSides.length,
      isFullAlbumSpin: false,
    };
  }
}

export const spinLoggingService = new SpinLoggingService();
