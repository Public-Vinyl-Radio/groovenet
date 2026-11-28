import type { AlbumAbout } from "@groovenet/contracts";
import {
  groupCredits,
  referencedArtistIds,
  referencedReleaseIds,
  renderNoteSegments,
  type ArtistLinkInfo,
  type CreditInput,
} from "@/lib/discogs/albumAbout";
import { groupCompanies, resolvePressing } from "@/lib/discogs/releaseFacts";
import { albumFactsRepository } from "@/server/repositories/albumFactsRepository";

const toId = (value: string | number | null): number | null => {
  const n = value === null ? NaN : Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

/**
 * "About this record" for one album in one library (#1331). Reads stored
 * facts only: no file and no Discogs call on a page view. Null when the
 * library has no such album; `parsed: false` when its release was never read.
 */
export async function getAlbumAbout(
  releaseId: string,
  friendId: number,
): Promise<AlbumAbout | null> {
  const found = await albumFactsRepository.getFacts(releaseId, friendId);
  if (!found) return null;
  const empty = {
    release_id: releaseId,
    friend_id: friendId,
    credits: [],
    companies: [],
    notes: null,
  };
  if (!found.facts) return { ...empty, parsed: false, pressing: null };

  const facts = found.facts;
  const [creditRows, companyRows] = await Promise.all([
    albumFactsRepository.listCredits(found.albumId),
    albumFactsRepository.listCompanies(found.albumId),
  ]);
  const credits: CreditInput[] = creditRows.map((c) => ({
    ...c,
    discogs_artist_id: toId(c.discogs_artist_id),
  }));
  const segments = facts.notes_segments ?? [];

  const [linked, releases] = await Promise.all([
    albumFactsRepository.linkedArtists(referencedArtistIds(credits, segments), friendId),
    albumFactsRepository.libraryReleases(referencedReleaseIds(segments), friendId),
  ]);
  const artists = new Map<number, ArtistLinkInfo>(
    linked.map((a) => [Number(a.discogs_artist_id), { slug: a.slug, name: a.name }]),
  );
  const releaseTitles = new Map(releases.map((r) => [Number(r.release_id), r.title]));

  const masterId = toId(facts.master_id);
  const pressing = resolvePressing({
    release_year: facts.release_year,
    master_id: masterId,
    master_year: facts.master_year,
    reissue_format: facts.reissue_format ?? [],
  });
  const rendered = renderNoteSegments(segments, { friendId, artists, releases: releaseTitles });
  const notesText = rendered
    .map((s) => s.text)
    .join("")
    .trim();

  return {
    ...empty,
    parsed: true,
    pressing: {
      ...pressing,
      master_id: masterId,
      master_year: facts.master_year,
      reissue_format: facts.reissue_format ?? [],
    },
    credits: groupCredits(credits, artists),
    companies: groupCompanies(companyRows.map((c) => ({ ...c, discogs_id: toId(c.discogs_id) }))),
    notes: notesText ? { text: notesText, segments: rendered } : null,
  };
}
