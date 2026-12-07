/**
 * Ingest saved Discogs release files into Postgres: tracks, albums, master
 * years and embedding jobs. The import runner calls it a batch at a time; so
 * does adding a release to the wantlist from Groovenet (#1416), which is why
 * there is one ingest and not two.
 */
import { dbPool } from "@/lib/serverDb";
import { hasDiscogsToken } from "@/server/services/discogsApiClient";
import { albumFactsRepository } from "@/server/repositories/albumFactsRepository";
import { fillMasterYears } from "@/server/services/albumFactsService";
import { getTracksFromManifestReleases } from "@/server/services/discogsManifestService";
import type { TrackUpsertFailure } from "@/server/services/trackUpsertService";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export type IngestReleaseBatchOptions = {
  /** Progress text, as the import streams it. */
  send(text: string): void;
  /** Throws when the caller must stop now; passed to the master-year fetch. */
  ensureActive?: () => void;
  /** The wait between master-year fetches, for Discogs' rate limit. */
  releaseDelayMs: number;
  /** Releases that come in as `wanted`, never briefly as owned (#1384). */
  wantOnlyIds?: ReadonlySet<string>;
};

export type IngestReleaseBatchResult = {
  trackErrors: TrackUpsertFailure[];
  /** Set when the batch threw: what it said. */
  ingestError: string | null;
  /** Albums written. The album step never throws into `ingestError`; read this and `albumError`. */
  albumsUpserted: number;
  /** Set when the album step threw, which the import carries on past. */
  albumError: string | null;
};

/** Upsert one batch's tracks and albums, then queue its embeddings. Never throws. */
export async function ingestReleaseBatch(
  username: string,
  releaseIds: string[],
  { send, ensureActive, releaseDelayMs, wantOnlyIds }: IngestReleaseBatchOptions,
): Promise<IngestReleaseBatchResult> {
  const trackErrors: TrackUpsertFailure[] = [];
  let ingestError: string | null = null;
  let albumsUpserted = 0;
  let albumError: string | null = null;
  try {
    const { upsertTracks } = await import("@/server/services/trackUpsertService");

    send(`Loading tracks from new releases...\n\n`);
    const batchTracks = getTracksFromManifestReleases(username, releaseIds);
    send(`Loaded ${batchTracks.length} tracks\n\n`);

    send(`Upserting tracks to Postgres...\n\n`);
    const { upserted, errors: upsertErrors } = await upsertTracks(batchTracks);
    trackErrors.push(...upsertErrors);
    console.log(`[Discogs Sync] Upserted ${upserted.length} tracks`);
    send(`Upserted ${upserted.length} tracks to Postgres\n\n`);

    const failuresByRelease = new Map<string, TrackUpsertFailure[]>();
    for (const failure of upsertErrors) {
      const releaseId = failure.releaseId ?? "unknown";
      const failures = failuresByRelease.get(releaseId) ?? [];
      failures.push(failure);
      failuresByRelease.set(releaseId, failures);
    }
    for (const [releaseId, failures] of failuresByRelease) {
      send(`Release ${releaseId} fetched with track upsert failures (${failures.length}):\n`);
      for (const failure of failures) {
        send(`  - Track ${failure.trackId}@${failure.username}: ${failure.error}\n`);
      }
      send("\n");
    }

    // Ingest albums
    send(`\n--- Ingesting Albums ---\n\n`);

    try {
      const { getAlbumsFromManifestReleases, upsertAlbums } =
        await import("@/server/services/albumUpsertService");

      send(`Loading albums from new releases...\n`);
      const batchAlbums = await getAlbumsFromManifestReleases(username, releaseIds);
      send(`Loaded ${batchAlbums.length} albums\n\n`);

      send(`Upserting albums to Postgres...\n`);
      // A new want comes in as `wanted`, never briefly as owned (#1384).
      const upsertedAlbums = await upsertAlbums(
        dbPool,
        batchAlbums.map((album) =>
          wantOnlyIds?.has(album.release_id) ? { ...album, ownership: "wanted" as const } : album,
        ),
        { preserveManualFields: true },
      );
      albumsUpserted = upsertedAlbums.length;
      console.log(`[Discogs Sync] Upserted ${upsertedAlbums.length} albums`);
      send(`Upserted ${upsertedAlbums.length} albums to Postgres\n\n`);

      send(`✅ Album ingest complete!\n\n`);

      // Master years for "About this record" (#1331): the one fact the
      // release file lacks. Fetched here, once per master and rate
      // limited, never on a page view; a failure never fails the import.
      try {
        const masterIds = batchAlbums.flatMap((a) =>
          a.release_facts?.master_id ? [a.release_facts.master_id] : [],
        );
        const missing = masterIds.length
          ? await albumFactsRepository.listMissingMasters({ masterIds })
          : [];
        if (missing.length > 0 && hasDiscogsToken()) {
          send(`Fetching ${missing.length} master release year(s)...\n\n`);
          const counts = await fillMasterYears(missing, {
            delayMs: releaseDelayMs,
            ensureActive,
          });
          send(
            `Master years: ${counts.fetched} fetched, ${counts.not_found} not found, ${counts.failed} failed\n\n`,
          );
        }
      } catch (masterError) {
        // A lost lease stops the fetch here; the import's next
        // `ensureActive` between releases ends the run.
        send(`⚠️  Master year fetch error: ${message(masterError)}\n\n`);
      }
    } catch (error) {
      albumError = message(error);
      send(`⚠️  Album ingest error: ${albumError}\n\n`);
      console.error("[Album Ingest Error]", error);
      // Continue even if album ingest fails
    }

    // Embeddings. Identity embeddings read album metadata, so they
    // run after the album upsert, never at track upsert. Enqueued,
    // not generated here (#385) — a provider outage no longer makes a
    // sync wait on OpenAI; check About → status for embedding health
    // instead of a per-sync error line.
    try {
      const { syncIdentityEmbeddings } =
        await import("@/server/services/trackEmbeddingSyncService");
      const embedded = await syncIdentityEmbeddings(upserted);
      send(`Embeddings: ${embedded.queued} queued for background generation\n\n`);
    } catch (embeddingError) {
      console.error("[Embedding Sync Error]", embeddingError);
      send(`⚠️  Failed to queue embeddings: ${message(embeddingError)}\n\n`);
    }
  } catch (e) {
    ingestError = message(e);
    send(`\n❌ Auto-ingest error: ${ingestError}\n\n`);
    console.error("[Auto-ingest Error]", e);
  }
  return { trackErrors, ingestError, albumsUpserted, albumError };
}
