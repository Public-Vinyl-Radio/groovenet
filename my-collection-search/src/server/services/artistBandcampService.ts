/**
 * An artist's Bandcamp discography as a dig tool (#1430, epic #584): MCP
 * `bandcamp_discography`, `groovenet bandcamp discography`, and
 * `GET /api/artists/{slug}/bandcamp` behind them.
 *
 * - **The URL is never guessed.** It comes only from the artist's Discogs
 *   profile links: the stored profile for a library artist, Discogs' own
 *   profile (`getArtistProfile`, cached by #1418) for a Discogs artist id.
 *   No link is a plain `no_link` answer, never a Bandcamp search.
 * - **Opt-in and paced.** The owner library's `bandcamp_lookup` must be on;
 *   the one `/music` page request goes through `BandcampHttp` (host
 *   allowlist, 4s pacing). The list is cached per page address and read again
 *   only after `BANDCAMP_REFRESH_DAYS`, or on `refresh`. A failed read keeps
 *   the last good list. Nothing runs on a page view: only an explicit call.
 * - **Matching.** Each release is matched by normalised title against the
 *   artist's albums in the library (owned, wanted or passed), and against the
 *   Discogs discography #1418 already cached, never fetching it. A release
 *   with no Discogs match is Bandcamp-only, when a discography was cached.
 * - **Logging.** One `viewed` for the artist and one `shown` per release with
 *   a Discogs match go to the exploration log (#1437) in a single batch. A
 *   failure to log never fails the lookup.
 */
import type {
  AlbumOwnership,
  BandcampDiscographyRelease,
  BandcampDiscographyResponse,
  BandcampRelease,
  ExplorationEventInput,
  ExplorationSource,
} from "@groovenet/contracts";
import { THRESHOLDS, titleScore } from "@/lib/bandcamp/matching";
import { parseDiscographyPage } from "@/lib/bandcamp/parse";
import { parseDiscogsLinks } from "@/lib/openData/matching";
import type { DiscographyItem } from "@/lib/discogs/explore";
import { artistProfileRepository } from "@/server/repositories/artistProfileRepository";
import { artistRepository } from "@/server/repositories/artistRepository";
import {
  artistBandcampRepository,
  type ArtistBandcampRow,
} from "@/server/repositories/artistBandcampRepository";
import { discogsExploreRepository } from "@/server/repositories/discogsExploreRepository";
import { librarySettingsRepository } from "@/server/repositories/librarySettingsRepository";
import { bandcampRefreshIntervalDays } from "@/server/services/albumBandcampService";
import { BandcampDisabledError, BandcampHttp } from "@/server/services/bandcampHttp";
import {
  ExploreError,
  defaultExploreDeps,
  getArtistProfile,
  libraryStatusFor,
} from "@/server/services/discogsExploreService";
import { logExplorations } from "@/server/services/explorationService";

export type ArtistBandcampDeps = {
  /** Replaces the guarded client; tests only. */
  client?: Pick<BandcampHttp, "musicPage">;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** The owner library's id (`DISCOGS_USERNAME`); null when there is none. */
  ownerFriendId?: () => Promise<number | null>;
  refreshDays?: () => number;
};

export type ArtistBandcampOptions = {
  refresh?: boolean;
  topic?: string;
  /** The household profile the lookup is logged for. */
  profileId: string;
  source: ExplorationSource;
};

const DAY_MS = 86_400_000;
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

type Identity = {
  slug: string | null;
  discogsId: number | null;
  name: string | null;
  urls: unknown;
};

/**
 * Who the ref names, with the Discogs profile links the Bandcamp address is
 * read from. `ref` is a library slug, or digits for a Discogs artist id (a
 * library artist when one has it, else read from Discogs' own profile).
 */
export async function resolveIdentity(ref: string): Promise<Identity> {
  const trimmed = ref.trim();
  const digits = /^\d+$/.test(trimmed);
  const artist = digits
    ? await artistRepository.findByDiscogsId(trimmed)
    : await artistRepository.findBySlug(trimmed.toLowerCase());
  if (!artist && !digits) {
    throw new ExploreError(
      "not_found",
      `No library artist "${trimmed}"; pass the Discogs artist id for an artist outside the library`,
    );
  }
  if (artist) {
    const discogsId = artist.discogs_artist_id ? Number(artist.discogs_artist_id) : null;
    const stored = await artistProfileRepository.get(artist.id);
    if (stored?.discogs_payload || discogsId === null) {
      return {
        slug: artist.slug,
        discogsId,
        name: artist.name,
        urls: stored?.discogs_payload?.urls ?? [],
      };
    }
    // A library artist whose Discogs profile was never stored: ask Discogs (cached).
    const profile = await getArtistProfile(discogsId);
    return { slug: artist.slug, discogsId, name: artist.name, urls: profile?.urls ?? [] };
  }
  const discogsId = Number(trimmed);
  const profile = await getArtistProfile(discogsId);
  if (!profile) throw new ExploreError("not_found", `Discogs has no artist ${discogsId}`);
  return { slug: null, discogsId, name: profile.name, urls: profile.urls };
}

/** The address of an artist's `/music` page, from the Bandcamp link on their Discogs profile. */
export function musicPageUrl(bandcampUrl: string): string {
  const url = new URL(bandcampUrl);
  return `${url.origin}/music`;
}

const RANK: Record<AlbumOwnership, number> = { owned: 0, wanted: 1, passed: 2 };

type LibraryAlbum = { release_id: string; title: string; ownership: AlbumOwnership };

/** The best library album of the artist with this title: owned beats wanted beats passed. */
export function matchLibrary(title: string, albums: LibraryAlbum[]): LibraryAlbum | null {
  let best: LibraryAlbum | null = null;
  for (const album of albums) {
    if (titleScore(title, album.title) < THRESHOLDS.matchedTitle) continue;
    if (!best || RANK[album.ownership] < RANK[best.ownership]) best = album;
  }
  return best;
}

/** The closest Discogs listing entry, when its title is close enough. */
export function matchDiscogs(title: string, items: DiscographyItem[]): DiscographyItem | null {
  let best: DiscographyItem | null = null;
  let bestScore = 0;
  for (const item of items) {
    const score = titleScore(title, item.title);
    if (score >= THRESHOLDS.matchedTitle && score > bestScore) {
      best = item;
      bestScore = score;
    }
  }
  return best;
}

/** Match releases against what is already known; no request is made. */
export async function annotateReleases(
  releases: BandcampRelease[],
  context: { friendId: number | null; discogsId: number | null },
): Promise<{ releases: BandcampDiscographyRelease[]; discogsChecked: boolean }> {
  const { friendId, discogsId } = context;
  const albums =
    friendId !== null && discogsId !== null
      ? await artistBandcampRepository.libraryAlbums(friendId, discogsId)
      : [];
  const cached = discogsId !== null ? await discogsExploreRepository.getArtist(discogsId) : null;
  const items = cached?.items ?? null;
  const discogsChecked = items !== null;

  const matched = releases.map((release) => ({
    release,
    album: matchLibrary(release.title, albums),
    discogs: items ? matchDiscogs(release.title, items) : null,
  }));
  // A release the library has under another title may still be a master the library holds.
  const toResolve = matched.filter((m) => !m.album && m.discogs);
  const statuses = await libraryStatusFor(
    toResolve.map(({ discogs }) => ({
      master_id: discogs!.master_id,
      release_ids: discogs!.release_id ? [discogs!.release_id] : [],
    })),
    friendId,
  );
  const byMatch = new Map(toResolve.map((m, i) => [m, statuses[i]]));

  return {
    discogsChecked,
    releases: matched.map((m) => {
      const viaMaster = byMatch.get(m);
      return {
        ...m.release,
        library: m.album
          ? { status: m.album.ownership, release_id: m.album.release_id }
          : { status: viaMaster?.status ?? null, release_id: viaMaster?.release_id ?? null },
        discogs: m.discogs
          ? {
              kind: m.discogs.kind,
              id: m.discogs.id,
              master_id: m.discogs.master_id,
              title: m.discogs.title,
              year: m.discogs.year,
            }
          : null,
        bandcamp_only: discogsChecked ? m.discogs === null : null,
      };
    }),
  };
}

/** The exploration events of one lookup: the artist viewed, each Discogs-matched release shown. */
export function explorationEvents(
  response: BandcampDiscographyResponse,
  topic: string | undefined,
): ExplorationEventInput[] {
  const { discogs_id: artistId } = response.artist;
  if (artistId === null) return [];
  const events: ExplorationEventInput[] = [
    {
      kind: "viewed",
      discogs_artist_id: artistId,
      ...(topic ? { topic } : {}),
      evidence: { via: "bandcamp_discography", state: response.state },
    },
  ];
  for (const release of response.releases) {
    if (!release.discogs) continue;
    events.push({
      kind: "shown",
      ...(release.discogs.kind === "master"
        ? { discogs_master_id: release.discogs.id }
        : { discogs_release_id: release.discogs.id }),
      ...(topic ? { topic } : {}),
      evidence: { via: "bandcamp_discography", bandcamp_url: release.url, title: release.title },
    });
  }
  return events;
}

const empty = (
  state: BandcampDiscographyResponse["state"],
  message: string,
  identity: Identity,
  bandcampUrl: string | null,
): BandcampDiscographyResponse => ({
  state,
  message,
  artist: { slug: identity.slug, discogs_id: identity.discogsId, name: identity.name },
  bandcamp_url: bandcampUrl,
  releases: [],
  discogs_checked: false,
  checked_at: null,
  cached: false,
  stale: false,
});

/** The cache is current while a good read is younger than the refresh interval. */
const isFresh = (row: ArtistBandcampRow | null, now: number, days: number): boolean =>
  !!row?.checked_at && now - row.checked_at.getTime() < days * DAY_MS;

/**
 * The lookup itself. Reads Bandcamp only when the setting is on and the cache
 * is missing, stale or `refresh` was asked; otherwise answers from storage.
 */
export async function getArtistBandcamp(
  ref: string,
  options: ArtistBandcampOptions,
  deps: ArtistBandcampDeps = {},
): Promise<BandcampDiscographyResponse> {
  const identity = await resolveIdentity(ref);
  const response = await lookup(identity, options, deps);
  await logLookup(response, options);
  return response;
}

async function lookup(
  identity: Identity,
  options: ArtistBandcampOptions,
  deps: ArtistBandcampDeps,
): Promise<BandcampDiscographyResponse> {
  const link = parseDiscogsLinks(identity.urls).bandcamp;
  if (!link) {
    return empty(
      "no_link",
      "No Bandcamp link on this artist's Discogs profile, so nothing was looked up. A Bandcamp page is never guessed",
      identity,
      null,
    );
  }
  const musicUrl = musicPageUrl(link);
  const friendId = await (deps.ownerFriendId ?? defaultExploreDeps.ownerFriendId)();
  const enabled =
    friendId !== null && (await librarySettingsRepository.isBandcampLookupEnabled(friendId));
  if (!enabled) {
    return empty(
      "disabled",
      "Bandcamp lookup is off for this library (Settings → Open data), so Bandcamp was not read",
      identity,
      link,
    );
  }

  const now = deps.now ?? Date.now;
  const isEnabled = () => librarySettingsRepository.isBandcampLookupEnabled(friendId);
  let row = await artistBandcampRepository.get(musicUrl);
  let cached = true;
  let message: string | null = null;
  if (
    options.refresh ||
    !isFresh(row, now(), (deps.refreshDays ?? bandcampRefreshIntervalDays)())
  ) {
    cached = false;
    const client = deps.client ?? new BandcampHttp({ isEnabled, sleep: deps.sleep, now: deps.now });
    try {
      const html = await client.musicPage(musicUrl);
      const releases = parseDiscographyPage(html, musicUrl);
      await artistBandcampRepository.saveReleases(musicUrl, releases);
      row = await artistBandcampRepository.get(musicUrl);
    } catch (error) {
      if (error instanceof BandcampDisabledError) {
        return empty(
          "disabled",
          "Bandcamp lookup was turned off, so Bandcamp was not read",
          identity,
          link,
        );
      }
      await artistBandcampRepository.markFailed(musicUrl, errorMessage(error));
      if (!row?.checked_at) {
        return empty(
          "unavailable",
          `Bandcamp could not be read: ${errorMessage(error)}`,
          identity,
          link,
        );
      }
      message = `Bandcamp could not be read now (${errorMessage(error)}); showing the last good list`;
    }
  }

  const { releases, discogsChecked } = await annotateReleases(row?.releases ?? [], {
    friendId,
    discogsId: identity.discogsId,
  });
  return {
    state: "ok",
    message,
    artist: { slug: identity.slug, discogs_id: identity.discogsId, name: identity.name },
    bandcamp_url: link,
    releases,
    discogs_checked: discogsChecked,
    checked_at: row?.checked_at?.toISOString() ?? null,
    cached,
    stale: message !== null,
  };
}

/** One batch to the exploration log; never throws. */
async function logLookup(response: BandcampDiscographyResponse, options: ArtistBandcampOptions) {
  const events = explorationEvents(response, options.topic);
  if (events.length === 0) return;
  try {
    await logExplorations(options.profileId, events, options.source);
  } catch (error) {
    console.error("[artist-bandcamp] could not log the lookup:", errorMessage(error));
  }
}
