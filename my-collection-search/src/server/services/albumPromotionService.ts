/**
 * Wanted-album promotions (#1387, epic #1383). An import records a pending
 * promotion when an owned release shares a Discogs master with a wanted album;
 * the owner previews the track mapping, then promotes (one transaction moves the
 * wanted album's data to the owned one) or keeps both (never offered again).
 */
import type {
  AlbumPromotion,
  AlbumPromotionAlbum,
  AlbumPromotionDetail,
  AlbumPromotionMapping,
  AlbumPromotionPairOverride,
  AlbumPromotionPromoteResponse,
  AlbumPromotionStatus,
} from "@groovenet/contracts";
import { dbPool, withDbTransaction } from "@/lib/serverDb";
import { InvalidPairOverrideError, mapTracksWithAudio } from "@/lib/albumPromotion/trackMapping";
import {
  albumPromotionRepository,
  type AlbumPromotionRow,
  type PromotionAlbumJson,
  type PromotionTrackRow,
} from "@/server/repositories/albumPromotionRepository";
import { friendRepository } from "@/server/repositories/friendRepository";

const iso = (value: Date | string | null) =>
  value === null ? null : new Date(value).toISOString();

function toAlbum(album: PromotionAlbumJson): AlbumPromotionAlbum {
  return {
    release_id: album.release_id,
    title: album.title ?? "",
    artist: album.artist ?? "",
    year: album.year ?? null,
    label: album.label ?? null,
    country: album.country ?? null,
    format: album.format ?? null,
    cover_url: album.cover_url ?? null,
    ownership: album.ownership ?? null,
  };
}

export function toPromotion(row: AlbumPromotionRow): AlbumPromotion {
  // A promotion that removed the wanted album shows it as it was, with no ownership.
  const wanted =
    row.wanted.ownership === null && row.wanted_album
      ? { ...row.wanted_album, ownership: null }
      : row.wanted;
  return {
    id: row.id,
    friend_id: row.friend_id,
    master_id: Number(row.master_id),
    status: row.status,
    created_at: iso(row.created_at)!,
    decided_at: iso(row.decided_at),
    wanted: toAlbum(wanted),
    owned: toAlbum(row.owned),
  };
}

/** The mapping with what happens to each pair's audio. Throws `InvalidPairOverrideError`. */
export function buildMapping(
  wanted: PromotionTrackRow[],
  owned: PromotionTrackRow[],
  overrides: AlbumPromotionPairOverride[] = [],
): AlbumPromotionMapping {
  return mapTracksWithAudio(wanted, owned, overrides);
}

export type PromoteOutcome =
  | { kind: "ok"; response: AlbumPromotionPromoteResponse }
  | { kind: "not_found" }
  | { kind: "kept" }
  /** The wanted album is no longer wanted, or the owned one no longer owned. */
  | { kind: "stale" }
  | { kind: "invalid_pairs"; message: string };

export type KeepOutcome =
  { kind: "ok"; promotion: AlbumPromotion } | { kind: "not_found" } | { kind: "promoted" };

type Deps = {
  repo: typeof albumPromotionRepository;
  transaction: typeof withDbTransaction;
  findFriendId: (username: string) => Promise<number | null>;
  /** Re-embed the owned tracks once their notes and tags changed. */
  queueEmbeddings: (tracks: Array<{ track_id: string; friend_id: number }>) => Promise<unknown>;
};

export class AlbumPromotionService {
  constructor(private deps: Deps) {}

  /** After an import: record new pending promotions for that library. */
  async detectAfterImport(username: string): Promise<number> {
    const friendId = await this.deps.findFriendId(username);
    if (!friendId) return 0;
    return this.deps.repo.detectPending(dbPool, friendId);
  }

  async list(filter: {
    friend_id?: number;
    release_id?: string;
    status: AlbumPromotionStatus;
  }): Promise<AlbumPromotion[]> {
    const rows = await this.deps.repo.list({
      friendId: filter.friend_id,
      releaseId: filter.release_id,
      status: filter.status,
    });
    return rows.map(toPromotion);
  }

  async get(id: number): Promise<AlbumPromotionDetail | null> {
    const row = await this.deps.repo.get(id);
    if (!row) return null;
    const [wantedTracks, ownedTracks] = await Promise.all([
      this.deps.repo.listTracks(row.friend_id, row.wanted_release_id),
      this.deps.repo.listTracks(row.friend_id, row.owned_release_id),
    ]);
    return {
      promotion: toPromotion(row),
      mapping: row.status === "pending" ? buildMapping(wantedTracks, ownedTracks) : null,
      wanted_tracks: wantedTracks,
      owned_tracks: ownedTracks,
    };
  }

  /**
   * Promote, or with `dry_run` only compute the mapping the fixes give. A
   * promotion already done returns its stored result and moves nothing.
   */
  async promote(
    id: number,
    options: { pairs: AlbumPromotionPairOverride[]; dry_run: boolean },
  ): Promise<PromoteOutcome> {
    const { repo } = this.deps;
    const outcome = await this.deps.transaction(async (client): Promise<PromoteOutcome> => {
      const status = await repo.lock(client, id);
      if (!status) return { kind: "not_found" };
      if (status === "kept") return { kind: "kept" };
      const row = (await repo.get(id, client))!;
      if (status === "promoted") {
        return {
          kind: "ok",
          response: {
            promotion: toPromotion(row),
            mapping: null,
            result: row.result,
            already_promoted: true,
          },
        };
      }
      if (row.wanted.ownership !== "wanted" || row.owned.ownership !== "owned") {
        return { kind: "stale" };
      }
      const wantedTracks = await repo.listTracks(row.friend_id, row.wanted_release_id, client);
      const ownedTracks = await repo.listTracks(row.friend_id, row.owned_release_id, client);
      let mapping: AlbumPromotionMapping;
      try {
        mapping = buildMapping(wantedTracks, ownedTracks, options.pairs);
      } catch (error) {
        if (error instanceof InvalidPairOverrideError) {
          return { kind: "invalid_pairs", message: error.message };
        }
        throw error;
      }
      if (options.dry_run) {
        return {
          kind: "ok",
          response: { promotion: toPromotion(row), mapping, result: null, already_promoted: false },
        };
      }
      const pairs = mapping.pairs.map((p) => ({ from: p.from.track_id, to: p.to.track_id }));
      const result = await repo.movePromotion(client, {
        friendId: row.friend_id,
        wantedReleaseId: row.wanted_release_id,
        ownedReleaseId: row.owned_release_id,
        pairs,
      });
      await repo.markPromoted(client, id, pairs, result, row.wanted);
      const after = (await repo.get(id, client))!;
      return {
        kind: "ok",
        response: { promotion: toPromotion(after), mapping, result, already_promoted: false },
      };
    });

    if (outcome.kind === "ok" && outcome.response.result && !outcome.response.already_promoted) {
      const friendId = outcome.response.promotion.friend_id;
      // A fresh promote always carries the mapping it used.
      const tracks = outcome.response.mapping!.pairs.map((p) => ({
        track_id: p.to.track_id,
        friend_id: friendId,
      }));
      try {
        await this.deps.queueEmbeddings(tracks);
      } catch (error) {
        // The move is committed; a missed re-embed is caught by the next sync.
        console.error("[Album Promotion] Could not queue embeddings:", error);
      }
    }
    return outcome;
  }

  /** Keep both: the wanted album stays wanted and this pair is never offered again. */
  async keep(id: number): Promise<KeepOutcome> {
    const kept = await this.deps.repo.keep(id);
    const row = await this.deps.repo.get(id);
    if (!row) return { kind: "not_found" };
    if (!kept && row.status === "promoted") return { kind: "promoted" };
    return { kind: "ok", promotion: toPromotion(row) };
  }
}

export const albumPromotionService = new AlbumPromotionService({
  repo: albumPromotionRepository,
  transaction: withDbTransaction,
  findFriendId: (username) => friendRepository.findIdByUsername(username),
  queueEmbeddings: async (tracks) => {
    const { syncIdentityEmbeddings } = await import("@/server/services/trackEmbeddingSyncService");
    return syncIdentityEmbeddings(tracks);
  },
});
