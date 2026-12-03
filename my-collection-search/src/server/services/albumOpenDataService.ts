import type { AlbumContext } from "@groovenet/contracts";
import { parseDiscogsLinks } from "@/lib/openData/matching";
import {
  albumOpenDataRepository,
  type AlbumOpenDataRow,
} from "@/server/repositories/albumOpenDataRepository";

export class AlbumContextError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type Repo = Pick<typeof albumOpenDataRepository, "get" | "keyFor" | "setWikipediaHidden">;

function toContext(releaseId: string, friendId: number, row: AlbumOpenDataRow): AlbumContext {
  const bandcamp: AlbumContext["bandcamp"] = [];
  for (const source of row.bandcamp_sources) {
    const url = parseDiscogsLinks(source.urls).bandcamp;
    if (url && !bandcamp.some((b) => b.url === url))
      bandcamp.push({ name: source.name, slug: source.slug, url });
  }
  return {
    release_id: releaseId,
    friend_id: friendId,
    key: row.key,
    status: row.status,
    fetched_at: row.fetched_at?.toISOString() ?? null,
    wikipedia: row.wikipedia
      ? { ...row.wikipedia, fetched_at: row.wikipedia.fetched_at?.toISOString() ?? null }
      : null,
    external_ids: row.external_ids,
    bandcamp,
  };
}

/**
 * Album context for one library's album (#1371), from stored data only: no
 * page view contacts an outside site. Bandcamp links come from the album
 * artists' stored Discogs links and are never fetched.
 */
export async function getAlbumContext(
  releaseId: string,
  friendId: number,
  repo: Repo = albumOpenDataRepository,
): Promise<AlbumContext> {
  const row = await repo.get(releaseId, friendId);
  if (!row) throw new AlbumContextError("Album not found", 404);
  return toContext(releaseId, friendId, row);
}

/**
 * Hide or show the album's Wikipedia summary. It is shared by every pressing in
 * every library, so the route lets only the owner change it; a re-fetch keeps it.
 */
export async function setAlbumWikipediaHidden(
  releaseId: string,
  friendId: number,
  hidden: boolean,
  repo: Repo = albumOpenDataRepository,
): Promise<AlbumContext> {
  const key = await repo.keyFor(releaseId, friendId);
  if (key === undefined) throw new AlbumContextError("Album not found", 404);
  if (!key || !(await repo.setWikipediaHidden(key, hidden)))
    throw new AlbumContextError("This album has no Wikipedia summary", 404);
  return getAlbumContext(releaseId, friendId, repo);
}
