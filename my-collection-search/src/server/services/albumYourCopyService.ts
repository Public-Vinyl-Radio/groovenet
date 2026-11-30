import type { AlbumYourCopy, YourCopyEvent } from "@groovenet/contracts";
import { albumRepository } from "@/server/repositories/albumRepository";
import {
  playlistRepository,
  type AlbumPlaylistRow,
} from "@/server/repositories/playlistRepository";
import {
  recordActionRepository,
  type RecordActionSummaryRow,
} from "@/server/repositories/recordActionRepository";
import {
  recordCopyRepository,
  type RecordCopyRow,
} from "@/server/repositories/recordCopyRepository";
import {
  spinSessionRepository,
  type SpinSummaryRow,
} from "@/server/repositories/spinSessionRepository";

type Stamp = Date | string | null | undefined;

const iso = (value: Stamp): string | null => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const text = (value: string | null | undefined): string | null => value?.trim() || null;

export type YourCopyInput = {
  releaseId: string;
  friendId: number;
  /** The viewer's id: their own playlists are not labelled with an owner. */
  viewerId: string;
  album: {
    date_added?: Stamp;
    purchase_price?: string | number | null;
    condition?: string | null;
  };
  spins: SpinSummaryRow;
  copies: RecordCopyRow[];
  actions: RecordActionSummaryRow[];
  playlists: AlbumPlaylistRow[];
};

/** A copy's name when the record has several: its label, else its place. */
const copyLabel = (copy: Pick<RecordCopyRow, "label" | "is_default">, index: number) =>
  copy.label || (copy.is_default ? "Default copy" : `Copy ${index + 1}`);

/**
 * The record's history as a short, oldest-first list (#1332). Spins are
 * summarised, never listed: the first, the latest and how many. Care is one
 * entry per copy and action type. Only what exists is returned.
 */
export function buildYourCopy(input: YourCopyInput): AlbumYourCopy {
  const events: YourCopyEvent[] = [];

  const added = iso(input.album.date_added);
  if (added) {
    const price = input.album.purchase_price;
    events.push({
      kind: "acquired",
      at: added,
      purchase_price: price === null || price === undefined || price === "" ? null : String(price),
      condition: text(input.album.condition),
    });
  }

  const count = input.spins.count;
  const first = iso(input.spins.first_played_at);
  const last = iso(input.spins.last_played_at);
  if (count > 0 && first && last) {
    events.push({ kind: "first_spin", at: first });
    // A single spin is its own first and latest: say it once.
    if (count > 1) events.push({ kind: "latest_spin", at: last, count });
  }

  const several = input.copies.length > 1;
  const labels = new Map(input.copies.map((c, i) => [c.id, copyLabel(c, i)]));
  for (const action of input.actions) {
    const at = iso(action.last_at);
    const firstAt = iso(action.first_at);
    if (!at || !firstAt) continue;
    events.push({
      kind: "care",
      at,
      copy_id: action.copy_id,
      copy_label: several ? (labels.get(action.copy_id) ?? null) : null,
      action_type: action.action_type,
      count: action.count,
      first_at: firstAt,
      sleeve_type: action.sleeve_type,
    });
  }
  events.sort((a, b) => a.at.localeCompare(b.at));

  return {
    release_id: input.releaseId,
    friend_id: input.friendId,
    events,
    spin_count: count,
    copies: several
      ? input.copies.map((c, i) => ({
          id: c.id,
          label: copyLabel(c, i),
          is_default: c.is_default,
          notes: text(c.notes),
        }))
      : [],
    playlists: input.playlists.map((p) => ({
      id: p.id,
      name: p.name,
      owner_name: p.owner_id === input.viewerId ? null : p.owner_name,
      visibility: p.visibility,
      track_count: p.track_count,
      play_count: p.play_count,
    })),
  };
}

/**
 * "Your copy" for one album in one library, as `viewerId` may see it. Null
 * when the library has no such album. Five reads, run together: the album,
 * its spin summary, its copies, their care summary, and the visible playlists.
 */
export async function getAlbumYourCopy(
  releaseId: string,
  friendId: number,
  viewerId: string,
): Promise<AlbumYourCopy | null> {
  const [album, spins, copies, actions, playlists] = await Promise.all([
    albumRepository.getAlbumByReleaseAndFriend(releaseId, friendId),
    spinSessionRepository.summarizeForAlbum(friendId, releaseId),
    recordCopyRepository.listCopies(friendId, releaseId),
    recordActionRepository.summarizeByCopy(friendId, releaseId),
    playlistRepository.listPlaylistsForAlbum(friendId, releaseId, viewerId),
  ]);
  if (!album) return null;
  return buildYourCopy({ releaseId, friendId, viewerId, album, spins, copies, actions, playlists });
}
