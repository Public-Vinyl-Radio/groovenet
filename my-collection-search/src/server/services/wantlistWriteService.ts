/**
 * Add to and remove from the Discogs wantlist from Groovenet (#1416, epic
 * #1383, the first step of Weekly Dig #584).
 *
 * Only the library whose Discogs token the server holds is written: the one
 * named by `DISCOGS_USERNAME`. There is no library argument, so a friend's
 * library cannot be reached from here. The two functions are plain on purpose:
 * Weekly Dig calls `addToWantlist(releaseId, { notes })` for a pick.
 *
 * Discogs is the source of truth, so the PUT or DELETE comes first and nothing
 * local changes unless it worked. Then Groovenet catches up at once instead of
 * waiting for the next import, with the same ingest (`ingestReleaseBatch`) and
 * the same ownership values the import's sync writes, so that sync agrees.
 */
import fs from "fs";
import type { WantlistAddResponse, WantlistRemoveResponse } from "@groovenet/contracts";
import { albumOwnershipRepository } from "@/server/repositories/albumOwnershipRepository";
import { friendRepository } from "@/server/repositories/friendRepository";
import {
  deleteWant,
  getReleaseDetails,
  hasDiscogsToken,
  putWant,
} from "@/server/services/discogsApiClient";
import {
  createExportsDir,
  getWantlistManifestPath,
  getWantlistManifestReleaseIds,
  hasDownloadedRelease,
  getReleaseWritePath,
  saveManifest,
} from "@/server/services/discogsManifestService";
import { RELEASE_DELAY_MS } from "@/server/services/discogsImportRunner";
import { ingestReleaseBatch } from "@/server/services/discogsReleaseIngest";

/** A Discogs failure: its HTTP status when it had one. */
export type DiscogsWriteFailure = { kind: "discogs_error"; status: number | null; message: string };

export type AddToWantlistOutcome =
  | { kind: "ok"; response: WantlistAddResponse }
  /** In the collection already: nothing was sent to Discogs. */
  | { kind: "owned" }
  /** The server has no Discogs token or `DISCOGS_USERNAME`. */
  | { kind: "not_configured" }
  | DiscogsWriteFailure;

export type RemoveFromWantlistOutcome =
  | { kind: "ok"; response: WantlistRemoveResponse }
  | { kind: "not_configured" }
  | DiscogsWriteFailure;

export type WantlistWriteDeps = {
  /** The account the server's token belongs to, or null. */
  accountUsername: () => string | null;
  ensureFriendId: (username: string) => Promise<number>;
  ownership: Pick<typeof albumOwnershipRepository, "getOwnership" | "markWanted" | "markPassed">;
  putWant: typeof putWant;
  deleteWant: typeof deleteWant;
  /** Fetch the release, save its file and ingest it; throws with the reason it could not. */
  importRelease: (username: string, releaseId: string) => Promise<{ trackFailures: number }>;
  /** Remember a fetched want so the next import does not fetch it again. */
  rememberWant: (username: string, releaseId: string) => void;
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Fetch, save and ingest one release as a want: the import's own ingest, for one release. */
export async function importWantedRelease(
  username: string,
  releaseId: string,
): Promise<{ trackFailures: number }> {
  createExportsDir();
  if (!hasDownloadedRelease(username, releaseId)) {
    const details = await getReleaseDetails(releaseId);
    fs.writeFileSync(getReleaseWritePath(username, releaseId), JSON.stringify(details, null, 2));
  }
  const result = await ingestReleaseBatch(username, [releaseId], {
    send: () => {},
    releaseDelayMs: RELEASE_DELAY_MS,
    wantOnlyIds: new Set([releaseId]),
  });
  if (result.ingestError) throw new Error(result.ingestError);
  if (result.albumError || result.albumsUpserted < 1) {
    throw new Error(result.albumError ?? "The album was not saved");
  }
  return { trackFailures: result.trackErrors.length };
}

export function rememberWant(username: string, releaseId: string): void {
  saveManifest(getWantlistManifestPath(username), [
    ...getWantlistManifestReleaseIds(username),
    releaseId,
  ]);
}

const defaultDeps: WantlistWriteDeps = {
  accountUsername: () => (hasDiscogsToken() ? process.env.DISCOGS_USERNAME?.trim() || null : null),
  ensureFriendId: (username) => friendRepository.ensureIdByUsername(username),
  ownership: albumOwnershipRepository,
  putWant,
  deleteWant,
  importRelease: importWantedRelease,
  rememberWant,
};

const failure = (error: unknown): DiscogsWriteFailure => ({
  kind: "discogs_error",
  status: (error as { status?: number }).status ?? null,
  message: message(error),
});

const validDate = (value: string | undefined) =>
  value && !Number.isNaN(Date.parse(value)) ? value : null;

/**
 * Put a release on the owner's Discogs wantlist and make it `wanted` here.
 *
 * - In the collection (`owned`): rejected before anything is sent.
 * - The PUT first. If it fails, nothing changes locally.
 * - A new release is fetched and ingested through the import's pipeline. If
 *   that fails after a good PUT, the answer is `not_imported` with the reason:
 *   Discogs has the want, and the next import picks it up. Never a success.
 * - A passed album goes back to `wanted`; one already wanted changes
 *   nothing here. Adding twice is safe.
 */
export async function addToWantlist(
  releaseId: string,
  { notes }: { notes?: string } = {},
  deps: WantlistWriteDeps = defaultDeps,
): Promise<AddToWantlistOutcome> {
  const username = deps.accountUsername();
  if (!username) return { kind: "not_configured" };
  const friendId = await deps.ensureFriendId(username);

  const before = await deps.ownership.getOwnership(friendId, releaseId);
  if (before === "owned") return { kind: "owned" };

  let written;
  try {
    written = await deps.putWant(username, releaseId, { notes });
  } catch (error) {
    return failure(error);
  }

  let importError: string | null = null;
  if (before === null) {
    try {
      const { trackFailures } = await deps.importRelease(username, releaseId);
      if (trackFailures > 0) {
        importError = `${trackFailures} track(s) could not be saved`;
      } else {
        deps.rememberWant(username, releaseId);
      }
    } catch (error) {
      importError = message(error);
    }
  }

  // An album already wanted is left exactly as it is. Otherwise it is wanted
  // now, unless the ingest failed outright and there is no row to change.
  if (before !== "wanted") {
    await deps.ownership.markWanted(friendId, releaseId, {
      wantedAt: validDate(written.date_added),
      notes: notes ?? "",
    });
  }
  const ownership = await deps.ownership.getOwnership(friendId, releaseId);
  return {
    kind: "ok",
    response: {
      release_id: releaseId,
      outcome: importError
        ? "not_imported"
        : before === null
          ? "added"
          : before === "passed"
            ? "restored"
            : "unchanged",
      ownership,
      error: importError,
    },
  };
}

/**
 * Take a release off the owner's Discogs wantlist and mark the album `passed`
 * at once: the state the import's sync gives a want that left the list. Notes,
 * ratings and audio stay. A release that was not on the list is not an error,
 * and neither is one that is not here; an owned album is never changed.
 */
export async function removeFromWantlist(
  releaseId: string,
  deps: WantlistWriteDeps = defaultDeps,
): Promise<RemoveFromWantlistOutcome> {
  const username = deps.accountUsername();
  if (!username) return { kind: "not_configured" };
  const friendId = await deps.ensureFriendId(username);

  try {
    await deps.deleteWant(username, releaseId);
  } catch (error) {
    return failure(error);
  }

  const changed = await deps.ownership.markPassed(friendId, releaseId);
  const ownership = await deps.ownership.getOwnership(friendId, releaseId);
  return {
    kind: "ok",
    response: { release_id: releaseId, outcome: changed ? "removed" : "unchanged", ownership },
  };
}
