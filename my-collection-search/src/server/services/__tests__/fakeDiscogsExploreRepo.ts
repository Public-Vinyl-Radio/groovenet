import { vi } from "vitest";
import type {
  ArtistCacheRow,
  CachedListing,
  LibraryMatchRow,
  MasterRow,
  SearchCacheRow,
} from "@/server/repositories/discogsExploreRepository";
import type { LabelReleaseItem } from "@/lib/discogs/explore";

/** An in-memory stand-in for `discogsExploreRepository`. */
export function fakeDiscogsExploreRepo(NOW: Date) {
  const state = {
    artists: new Map<number, ArtistCacheRow>(),
    labels: new Map<number, CachedListing<LabelReleaseItem>>(),
    searches: new Map<string, SearchCacheRow>(),
    masters: new Map<number, MasterRow>(),
    library: [] as LibraryMatchRow[],
    knownMasters: new Map<number, number>(),
    artistCounts: new Map<number, { owned: number; wanted: number; passed: number }>(),
    slugs: new Map<string, number>(),
    labelsInLibrary: [] as { label: string; release_ids: string[] }[],
  };
  const emptyMaster = (master_id: number): MasterRow => ({
    master_id,
    status: "listed",
    year: null,
    title: null,
    artist: null,
    artists: null,
    styles: null,
    genres: null,
    thumb: null,
    main_release_id: null,
    tracklist: null,
    num_for_sale: null,
    lowest_price: null,
    community_have: null,
    community_want: null,
    community_at: null,
    detail_fetched_at: null,
    versions: null,
    versions_fetched_at: null,
  });
  const repo = {
    getArtist: vi.fn(async (id: number) => state.artists.get(id) ?? null),
    saveArtistDiscography: vi.fn(async (id: number, listing, profile) => {
      const prev = state.artists.get(id);
      state.artists.set(id, {
        ...listing,
        fetched_at: NOW,
        profile: profile ?? prev?.profile ?? null,
        profile_fetched_at: profile ? NOW : (prev?.profile_fetched_at ?? null),
      });
    }),
    saveArtistProfile: vi.fn(async () => {}),
    getLabel: vi.fn(async (id: number) => state.labels.get(id) ?? null),
    saveLabel: vi.fn(async (id: number, listing) => {
      state.labels.set(id, { ...listing, fetched_at: NOW });
    }),
    getSearch: vi.fn(async (key: string) => state.searches.get(key) ?? null),
    saveSearch: vi.fn(async (key: string, _query, listing) => {
      state.searches.set(key, { query_key: key, ...listing, fetched_at: NOW });
    }),
    getMaster: vi.fn(async (id: number) => state.masters.get(id) ?? null),
    saveMasterDetail: vi.fn(async (d) => {
      state.masters.set(d.master_id, {
        ...(state.masters.get(d.master_id) ?? emptyMaster(d.master_id)),
        ...d,
        status: "found",
        detail_fetched_at: NOW,
      });
    }),
    saveMasterNotFound: vi.fn(async (id: number) => {
      state.masters.set(id, { ...emptyMaster(id), status: "not_found", detail_fetched_at: NOW });
    }),
    saveMasterVersions: vi.fn(async (id: number, versions) => {
      state.masters.set(id, { ...state.masters.get(id)!, versions, versions_fetched_at: NOW });
    }),
    upsertListedMasters: vi.fn(async () => {}),
    masterPressings: vi.fn(async (ids: number[]) => {
      return new Map(
        ids.flatMap((id) => {
          const m = state.masters.get(id);
          return m?.versions
            ? [[id, { main_release_id: m.main_release_id, versions: m.versions }]]
            : [];
        }),
      );
    }),
    libraryMatches: vi.fn(async (friendId: number, masterIds: number[], releaseIds: number[]) =>
      state.library.filter(
        (r) =>
          r.friend_id === friendId &&
          ((r.master_id !== null && masterIds.includes(r.master_id)) ||
            releaseIds.map(String).includes(r.release_id)),
      ),
    ),
    mastersForReleases: vi.fn(async (ids: number[]) => {
      return new Map(
        ids.flatMap((id) =>
          state.knownMasters.has(id) ? [[id, state.knownMasters.get(id)!]] : [],
        ),
      );
    }),
    artistLibraryCounts: vi.fn(async (_f: number, ids: number[]) => {
      return new Map(
        ids.flatMap((id) =>
          state.artistCounts.has(id) ? [[id, state.artistCounts.get(id)!]] : [],
        ),
      );
    }),
    findArtistDiscogsIdBySlug: vi.fn(async (slug: string) => state.slugs.get(slug) ?? null),
    listLibraryLabels: vi.fn(async () => state.labelsInLibrary),
  };
  return { state, repo, emptyMaster };
}
