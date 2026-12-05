/**
 * The Discogs wantlist in an import (#1384, epic #1383). Off unless the
 * library's "Import wantlist" setting is on. The runner lists it after the
 * collection, fetches and ingests new wants through the same release pipeline,
 * then calls `syncWantlistOwnership` at the end to set every album's ownership.
 */
import { withDbTransaction } from "@/lib/serverDb";
import {
  albumOwnershipRepository,
  type OwnershipSyncCounts,
  type WantlistEntry,
} from "@/server/repositories/albumOwnershipRepository";
import { friendRepository } from "@/server/repositories/friendRepository";
import { librarySettingsRepository } from "@/server/repositories/librarySettingsRepository";
import { getWantlistPage, type DiscogsWant } from "@/server/services/discogsApiClient";

export type { WantlistEntry, OwnershipSyncCounts };

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A want as the sync stores it: notes '' and rating 0 when Discogs has none. */
export function toWantlistEntry(want: DiscogsWant): WantlistEntry {
  const rating = Number(want.rating);
  return {
    release_id: String(want.basic_information?.id ?? want.id),
    date_added:
      want.date_added && !Number.isNaN(Date.parse(want.date_added)) ? want.date_added : null,
    notes: typeof want.notes === "string" ? want.notes : "",
    rating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : 0,
  };
}

export type WantlistReporter = {
  send(text: string): void;
  /** Throws when the import must stop; called between pages, outside the catch. */
  ensureActive(): void;
};

/**
 * The library's whole wantlist, keyed by release ID, or null when the setting
 * is off (nothing is requested) or the listing failed part way. Null is the
 * safe answer: the import then leaves ownership alone, where a partial list
 * would pass every want it missed.
 */
export async function readWantlist(
  username: string,
  { send, ensureActive }: WantlistReporter,
  deps: {
    isEnabled?: (username: string) => Promise<boolean>;
    getPage?: typeof getWantlistPage;
  } = {},
): Promise<Map<string, WantlistEntry> | null> {
  const isEnabled =
    deps.isEnabled ?? ((u: string) => librarySettingsRepository.isWantlistImportEnabled(u));
  const getPage = deps.getPage ?? getWantlistPage;
  if (!(await isEnabled(username))) return null;

  const wants = new Map<string, WantlistEntry>();
  for (let page = 1; ; page += 1) {
    ensureActive();
    send(`Fetching wantlist page ${page} for user ${username}:\n\n`);
    let result: Awaited<ReturnType<typeof getWantlistPage>>;
    try {
      result = await getPage(username, page, 100);
    } catch (error) {
      send(`⚠️  Could not read the wantlist, so ownership is unchanged: ${message(error)}\n\n`);
      return null;
    }
    for (const want of result.wants ?? []) {
      const entry = toWantlistEntry(want);
      wants.set(entry.release_id, entry);
    }
    const { page: current, pages } = result.pagination ?? { page, pages: page };
    if ((result.wants ?? []).length === 0 || current >= pages) break;
  }
  send(`Wantlist: ${wants.size} releases\n\n`);
  return wants;
}

/** Apply the sync rules for this library; null when it has no `friends` row yet. */
export async function syncWantlistOwnership(
  username: string,
  collectionIds: string[],
  wants: Map<string, WantlistEntry>,
): Promise<OwnershipSyncCounts | null> {
  const friendId = await friendRepository.findIdByUsername(username);
  if (!friendId) return null;
  return withDbTransaction((client) =>
    albumOwnershipRepository.syncOwnership(client, friendId, collectionIds, [...wants.values()]),
  );
}
