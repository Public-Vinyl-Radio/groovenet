"use client";

import { usePaletteScope } from "@/providers/CommandPaletteProvider";

import React from "react";
import { Box, Flex, Grid, Spinner } from "@chakra-ui/react";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { LuListChecks } from "react-icons/lu";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { analytics } from "@/lib/analytics/client";
import TrackSelectionBar from "@/components/TrackSelectionBar";
import { useEnrichmentStore } from "@/stores/enrichmentStore";
import { useTrackStore } from "@/stores/trackStore";
import { analyzeTrackAsync } from "@/services/internalApi/tracks";
import { toaster } from "@/components/ui/toaster";

import { useTrackViewMode } from "@/hooks/useTrackViewMode";
import TrackResultStore from "@/components/TrackResultStore";
import { TrackListHeader, TRACK_ROW_HEIGHT } from "@/components/TrackResult";
import { SEARCH_MODE_PLACEHOLDERS, isTrackSearchMode } from "@/components/search/searchModes";
import SearchModeMenu from "@/components/search/SearchModeMenu";
import type { TrackSearchMode } from "@/api-contract/schemas";
import { useSearchResults } from "@/hooks/useSearchResults";
import TrackActionsMenu from "@/components/TrackActionsMenu";
import { useInfiniteScrollSentinel } from "@/hooks/useInfiniteScrollSentinel";
import { useTrack } from "@/hooks/useTrack";
import FilterChips from "@/components/FilterChips";
import {
  addedGenreChips,
  genreFilterChips,
  genreSlugFromChipKey,
  includeSimilarChips,
  INCLUDE_SIMILAR_CHIP_KEY,
  similarGenreIdFromChipKey,
} from "@/components/GenreFilter";
import {
  artistFilterChips,
  artistSlugFromChipKey,
  useArtistNames,
  type ArtistName,
} from "@/components/ArtistFilter";
import PageHeader from "@/components/layout/PageHeader";
import {
  HeaderButton,
  ListSearchRow,
  SearchField,
  ViewModeSwitch,
} from "@/components/layout/ListHeader";
import FiltersPanel from "@/components/FiltersPanel";
import TrackSearchMenu from "@/components/TrackSearchMenu";
import TrackSearchOptionsModal, {
  TrackFilterSections,
  showResultsLabel,
  type TrackFilterControls,
} from "@/components/TrackSearchOptionsModal";
import { useGenreTaxonomyQuery } from "@/hooks/useGenreTaxonomyQuery";
import { useTrackGenreFacets } from "@/hooks/useTrackGenreFacets";
import {
  TRACK_MISSING_OPTIONS,
  type TrackAttributeFilters,
  type TracksFilter,
  attributeFilterChips,
  attributeFiltersFromParams,
  buildSearchFilters,
  createEmptyFilters,
  getActiveFilterCount,
  removeAttributeChip,
  toggleTracksFilter,
  tracksFilterFromParams,
  writeTrackFiltersToParams,
} from "@/lib/trackFilters";
import { useUsername } from "@/providers/UsernameProvider";
import EmptyLibrary from "@/components/onboarding/EmptyLibrary";
import { useLibraryEmpty } from "@/hooks/useLibraryEmpty";

const TrackResultItem: React.FC<{
  trackId: string;
  friendId: number;
  playlistCount?: number;
  layout?: "row" | "card";
  showUsername?: boolean;
  isSelected?: boolean;
  onToggleSelect?: () => void;
}> = ({ trackId, friendId, playlistCount, layout, showUsername, isSelected, onToggleSelect }) => {
  const track = useTrack(trackId, friendId);

  if (!track) {
    return null; // Track not yet loaded in store
  }

  return (
    <TrackResultStore
      trackId={trackId}
      friendId={friendId}
      fallbackTrack={track}
      playlistCount={playlistCount}
      buttons={[<TrackActionsMenu key="menu" track={track} />]}
      layout={layout}
      showUsername={showUsername}
      isSelected={isSelected}
      onToggleSelect={onToggleSelect}
    />
  );
};

const SearchResults: React.FC = () => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsString = React.useMemo(() => searchParams?.toString() ?? "", [searchParams]);
  const { friend: currentUserFriend, isHydrated } = useUsername();
  const emptiness = useLibraryEmpty();

  // Filter state - applied immediately (no modal)
  const [activeFilters, setActiveFilters] = React.useState<TracksFilter>(createEmptyFilters());
  // BPM range, key and minimum rating (#412), linkable as `?bpm_min=120&key=A+minor`.
  const [attributes, setAttributes] = React.useState<TrackAttributeFilters>(() =>
    attributeFiltersFromParams(searchParams),
  );
  // Genre slugs (#375), linkable as `?genre=cumbia&genre=salsa`.
  const [genres, setGenres] = React.useState<string[]>(() => searchParams?.getAll("genre") ?? []);
  // "Include similar" (#485), linkable as `?genre=cumbia&similar=1`.
  const [includeSimilar, setIncludeSimilar] = React.useState<boolean>(
    () => searchParams?.get("similar") === "1",
  );
  // Related-genre ids removed from the widened set; kept out on reload too.
  const [similarExclude, setSimilarExclude] = React.useState<string[]>(
    () => searchParams?.getAll("similar_exclude") ?? [],
  );
  // Artist slugs (#709), linkable as `?artist=meridian-brothers`.
  const [artists, setArtists] = React.useState<string[]>(
    () => searchParams?.getAll("artist") ?? [],
  );
  const [searchMode, setSearchMode] = React.useState<TrackSearchMode>(() => {
    const fromUrl = searchParams?.get("mode");
    return isTrackSearchMode(fromUrl) ? fromUrl : "lexical";
  });

  // Build filter strings, combining with friend_id filter
  const searchFilters = React.useMemo(() => {
    const customFilters = buildSearchFilters(activeFilters);

    // Add friend_id filter if a friend is selected
    if (currentUserFriend?.id) {
      return [...customFilters, `friend_id = ${currentUserFriend.id}`];
    }

    return customFilters;
  }, [activeFilters, currentUserFriend]);

  const {
    query,
    setQuery,
    onQueryChange,
    estimatedResults,
    trackInfo,
    playlistCounts,
    hasMore,
    loadMore,
    initialLoading,
    loadingMore,
    addedGenres,
    filterArtists,
  } = useSearchResults({
    enabled: isHydrated && !!currentUserFriend,
    mode: "infinite",
    limit: 20,
    friend: currentUserFriend,
    filter: searchFilters.length > 0 ? searchFilters : undefined,
    searchMode,
    genres,
    attributes,
    includeSimilar,
    similarExclude,
    artists,
  });
  const { known: knownArtists, remember: rememberArtist } = useArtistNames(filterArtists);
  const addArtist = React.useCallback(
    (artist: ArtistName) => {
      rememberArtist(artist);
      // The picker never offers an artist already chosen, so a pick is always new.
      setArtists((prev) => [...prev, artist.slug]);
    },
    [rememberArtist],
  );
  const removeArtist = React.useCallback((slug: string) => {
    setArtists((prev) => prev.filter((s) => s !== slug));
  }, []);

  // Counts only for keyword search: semantic and hybrid return one ranked page.
  const { genres: taxonomy } = useGenreTaxonomyQuery();
  const { counts: genreCounts } = useTrackGenreFacets({
    q: query,
    filter: searchFilters.join(" AND "),
    attributes,
    artists,
    enabled: isHydrated && !!currentUserFriend && searchMode === "lexical",
  });
  // The picker never offers a genre already chosen, so a pick is always new.
  const addGenre = React.useCallback((slug: string) => {
    setGenres((prev) => [...prev, slug]);
  }, []);
  const removeGenre = React.useCallback((slug: string) => {
    setGenres((prev) => prev.filter((s) => s !== slug));
  }, []);

  // Selection state
  const [selectedTracks, setSelectedTracks] = React.useState<Set<string>>(new Set());
  const setQueue = useEnrichmentStore((s) => s.setQueue);

  const toggleTrack = React.useCallback((trackId: string, friendId: number) => {
    const key = `${trackId}:${friendId}`;
    setSelectedTracks((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const selectAll = React.useCallback(() => {
    setSelectedTracks(new Set(trackInfo.map((t) => `${t.trackId}:${t.friendId}`)));
  }, [trackInfo]);

  const clearSelection = React.useCallback(() => setSelectedTracks(new Set()), []);

  const handleEnrich = React.useCallback(() => {
    const queue = trackInfo
      .filter((t) => selectedTracks.has(`${t.trackId}:${t.friendId}`))
      .map((t) => ({
        trackId: t.trackId,
        friendId: t.friendId,
        // A selection that is all one album opens album mode (#1390).
        releaseId: useTrackStore.getState().getTrack(t.trackId, t.friendId)?.release_id ?? null,
      }));
    setQueue(queue);
    router.push("/enrich");
  }, [trackInfo, selectedTracks, setQueue, router]);

  const trackStoreMap = useTrackStore((s) => s.tracks);

  // A track deleted (or otherwise evicted from the store) can't stay selected.
  React.useEffect(() => {
    setSelectedTracks((prev) => {
      const kept = Array.from(prev).filter((key) => trackStoreMap.has(key));
      return kept.length === prev.size ? prev : new Set(kept);
    });
  }, [trackStoreMap]);

  const downloadableTracks = React.useMemo(() => {
    return Array.from(selectedTracks)
      .map((key) => trackStoreMap.get(key))
      .filter(
        (t): t is NonNullable<typeof t> =>
          !!t && !t.local_audio_url && !!(t.apple_music_url || t.youtube_url || t.soundcloud_url),
      );
  }, [selectedTracks, trackStoreMap]);

  const handleDownloadAudio = React.useCallback(async () => {
    if (downloadableTracks.length === 0) return;
    let queued = 0;
    for (const track of downloadableTracks) {
      try {
        await analyzeTrackAsync({
          track_id: track.track_id,
          friend_id: track.friend_id,
          apple_music_url: track.apple_music_url ?? null,
          youtube_url: track.youtube_url ?? null,
          soundcloud_url: track.soundcloud_url ?? null,
        });
        queued++;
      } catch {
        // continue on individual failures
      }
    }
    toaster.create({
      title: `${queued} track${queued !== 1 ? "s" : ""} queued for download`,
      type: "success",
    });
    clearSelection();
  }, [downloadableTracks, clearSelection]);

  const [selectMode, setSelectMode] = React.useState(false);
  const [optionsOpen, setOptionsOpen] = React.useState(false);
  const [panelOpen, setPanelOpen] = React.useState(false);

  const toggleSelectMode = React.useCallback(() => {
    setSelectMode((prev) => {
      if (prev) clearSelection();
      return !prev;
    });
  }, [clearSelection]);

  // Rows/Cards view mode, persisted to localStorage; phones always get cards.
  const {
    viewMode,
    setViewMode: handleViewModeChange,
    layout: effectiveLayout,
  } = useTrackViewMode();

  const rowListRef = React.useRef<HTMLDivElement>(null);
  const [rowListOffset, setRowListOffset] = React.useState(0);
  React.useLayoutEffect(() => {
    setRowListOffset(rowListRef.current?.offsetTop ?? 0);
  }, [effectiveLayout]);

  const rowVirtualizer = useWindowVirtualizer({
    count: trackInfo.length,
    estimateSize: () => TRACK_ROW_HEIGHT,
    overscan: 8,
    scrollMargin: rowListOffset,
  });

  const handleFilterToggle = React.useCallback(
    (key: string) => {
      if (key === INCLUDE_SIMILAR_CHIP_KEY) {
        setIncludeSimilar(false);
        return;
      }
      const genreSlug = genreSlugFromChipKey(key);
      if (genreSlug !== null) {
        removeGenre(genreSlug);
        return;
      }
      const similarGenreId = similarGenreIdFromChipKey(key);
      if (similarGenreId !== null) {
        setSimilarExclude((prev) => [...prev, similarGenreId]);
        return;
      }
      const artistSlug = artistSlugFromChipKey(key);
      if (artistSlug !== null) {
        removeArtist(artistSlug);
        return;
      }
      const withoutAttribute = removeAttributeChip(attributes, key);
      if (withoutAttribute !== null) {
        setAttributes(withoutAttribute);
        return;
      }
      setActiveFilters((prev) => toggleTracksFilter(prev, key as keyof TracksFilter));
    },
    [attributes, removeGenre, removeArtist],
  );

  const handleClearAllFilters = React.useCallback(() => {
    setActiveFilters(createEmptyFilters());
    setGenres([]);
    setIncludeSimilar(false);
    setSimilarExclude([]);
    setArtists([]);
    setAttributes({});
  }, []);
  const attributeChips = attributeFilterChips(attributes);
  const activeFilterCount =
    getActiveFilterCount(activeFilters) + genres.length + artists.length + attributeChips.length;

  // One filter state for the phone modal and the desktop panel (#794).
  const filterControls: TrackFilterControls = {
    genres,
    onAddGenre: addGenre,
    onRemoveGenre: removeGenre,
    genreCounts,
    includeSimilar,
    onIncludeSimilarChange: setIncludeSimilar,
    artistFilter: {
      selected: artists,
      known: knownArtists,
      onAdd: addArtist,
      onRemove: removeArtist,
      friendId: currentUserFriend?.id,
    },
    attributes,
    onAttributesChange: setAttributes,
    missing: activeFilters,
    onToggleMissing: handleFilterToggle,
    activeCount: activeFilterCount,
    resultCount: estimatedResults,
    onReset: handleClearAllFilters,
  };

  const bottomSentinelRef = useInfiniteScrollSentinel({
    hasMore: Boolean(hasMore),
    loading: Boolean(loadingMore),
    onLoadMore: loadMore,
  });

  // Debounced input state
  const [debouncedValue, setDebouncedValue] = React.useState(query);
  usePaletteScope({
    id: "tracks",
    label: "Tracks",
    onSearch: (q) => {
      setQuery(q);
      setDebouncedValue(q);
      const params = new URLSearchParams(searchParamsString);
      params.set("q", q);
      router.push(`/tracks?${params.toString()}`);
    },
  });
  React.useEffect(() => {
    setDebouncedValue(query);
  }, [query]);

  React.useEffect(() => {
    const handler = setTimeout(() => {
      if (debouncedValue !== query) {
        // Only call if changed
        onQueryChange({
          target: { value: debouncedValue },
        } as React.ChangeEvent<HTMLInputElement>);

        if (debouncedValue.length > 0) {
          analytics.track("search_query_executed", {
            query_length: debouncedValue.length,
            has_filters: activeFilterCount > 0,
            filter_count: activeFilterCount,
            search_mode: searchMode,
          });
        }
      }
    }, 300);
    return () => clearTimeout(handler);
  }, [debouncedValue, onQueryChange, query, activeFilterCount, searchMode]);

  // Hydrate query and filters from URL on first mount
  React.useEffect(() => {
    const urlQ = searchParams?.get("q") ?? "";
    if (urlQ && urlQ !== debouncedValue) {
      setDebouncedValue(urlQ);
    }
    const fromUrl = tracksFilterFromParams(searchParams);
    if (Object.values(fromUrl).some(Boolean)) {
      setActiveFilters(fromUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A URL change this page didn't write arrived by navigation — a genre badge
  // in the results (#376) — and replaces the search. `replace` lands later, so
  // the page's own writes are remembered until they show up.
  const seenUrlRef = React.useRef(searchParamsString);
  const pendingUrlsRef = React.useRef(new Set<string>());

  // Keep URL in sync when query or filters change
  React.useEffect(() => {
    if (!pathname) return;
    const urlChanged = searchParamsString !== seenUrlRef.current;
    seenUrlRef.current = searchParamsString;
    if (urlChanged && !pendingUrlsRef.current.delete(searchParamsString)) {
      const fromUrl = new URLSearchParams(searchParamsString);
      const urlQ = fromUrl.get("q") ?? "";
      const urlMode = fromUrl.get("mode");
      setQuery(urlQ);
      setDebouncedValue(urlQ);
      setGenres(fromUrl.getAll("genre"));
      setIncludeSimilar(fromUrl.get("similar") === "1");
      setSimilarExclude(fromUrl.getAll("similar_exclude"));
      setArtists(fromUrl.getAll("artist"));
      setSearchMode(isTrackSearchMode(urlMode) ? urlMode : "lexical");
      setActiveFilters(tracksFilterFromParams(fromUrl));
      setAttributes(attributeFiltersFromParams(fromUrl));
      return;
    }
    const params = new URLSearchParams(searchParamsString);
    if (query && query.length > 0) {
      params.set("q", query);
    } else {
      params.delete("q");
    }
    if (searchMode !== "lexical") params.set("mode", searchMode);
    else params.delete("mode");
    writeTrackFiltersToParams(params, activeFilters, attributes);
    params.delete("genre");
    genres.forEach((slug) => params.append("genre", slug));
    if (includeSimilar) params.set("similar", "1");
    else params.delete("similar");
    params.delete("similar_exclude");
    similarExclude.forEach((id) => params.append("similar_exclude", id));
    params.delete("artist");
    artists.forEach((slug) => params.append("artist", slug));
    const nextQueryString = params.toString();
    if (nextQueryString === searchParamsString) return;
    const newUrl = nextQueryString ? `${pathname}?${nextQueryString}` : pathname;
    pendingUrlsRef.current.add(nextQueryString);
    router.replace(newUrl);
  }, [
    query,
    setQuery,
    activeFilters,
    attributes,
    genres,
    includeSimilar,
    similarExclude,
    artists,
    searchMode,
    pathname,
    router,
    searchParamsString,
  ]);

  return (
    <Box mb={"100px"}>
      <PageHeader>
        <PageHeader.Title
          meta={
            initialLoading
              ? undefined
              : `${estimatedResults.toLocaleString()} ${estimatedResults === 1 ? "result" : "results"}`
          }
        >
          Tracks
        </PageHeader.Title>
        <PageHeader.Actions
          desktop={
            <>
              <HeaderButton
                quiet
                variant={selectMode ? "solid" : "outline"}
                aria-pressed={selectMode}
                onClick={toggleSelectMode}
              >
                <LuListChecks aria-hidden="true" />
                Select
              </HeaderButton>
              <ViewModeSwitch value={viewMode} onChange={handleViewModeChange} />
            </>
          }
          phone={
            <TrackSearchMenu
              activeCount={activeFilterCount}
              selectMode={selectMode}
              onOpenOptions={() => setOptionsOpen(true)}
              onToggleSelect={toggleSelectMode}
            />
          }
        />
      </PageHeader>
      {emptiness === "loading" ? (
        <Flex justify="center" py={8}>
          <Spinner />
        </Flex>
      ) : emptiness === "empty" || !currentUserFriend ? (
        // No library yet, or one with no tracks (#1246): say so, not a spinner.
        <EmptyLibrary />
      ) : (
        <>
          <PageHeader.Toolbar>
            <ListSearchRow
              field={
                <SearchField
                  value={debouncedValue}
                  onChange={setDebouncedValue}
                  label="Search tracks"
                  placeholder={SEARCH_MODE_PLACEHOLDERS[searchMode]}
                  endElement={<SearchModeMenu value={searchMode} onChange={setSearchMode} />}
                />
              }
              controls={
                <FiltersPanel
                  open={panelOpen}
                  onOpenChange={setPanelOpen}
                  scope="Tracks"
                  activeCount={activeFilterCount}
                  onReset={handleClearAllFilters}
                  showLabel={showResultsLabel(estimatedResults)}
                >
                  <TrackFilterSections {...filterControls} first />
                </FiltersPanel>
              }
            />
          </PageHeader.Toolbar>

          <TrackSearchOptionsModal
            open={optionsOpen}
            onOpenChange={setOptionsOpen}
            mode={searchMode}
            onModeChange={setSearchMode}
            {...filterControls}
          />

          <FilterChips
            chips={[
              ...genreFilterChips(genres, taxonomy, genreCounts),
              ...includeSimilarChips(
                includeSimilar,
                genres,
                initialLoading ? undefined : addedGenres,
              ),
              ...addedGenreChips(addedGenres),
              ...artistFilterChips(artists, knownArtists),
              ...TRACK_MISSING_OPTIONS.filter(({ key }) => activeFilters[key]).map(
                ({ key, chipLabel }) => ({ key, label: chipLabel, active: true }),
              ),
              ...attributeChips,
            ]}
            onToggle={handleFilterToggle}
            onClearAll={activeFilterCount > 0 ? handleClearAllFilters : undefined}
          />

          {initialLoading ? (
            <Box mt={8}>
              {[...Array(8)].map((_, i) => (
                <Box key={i} mb={4}>
                  <Box height="255px" borderRadius="md" bg="bg.muted" />
                </Box>
              ))}
            </Box>
          ) : (
            <>
              {effectiveLayout === "row" ? (
                // Rows view: dense, grid-aligned, virtualised (fixed row height).
                // One outlined block with one shadow for the whole stack; rows only rule.
                <Box
                  mt={3}
                  borderWidth="outline"
                  borderRadius="md"
                  borderColor="border.ink"
                  boxShadow="md"
                  overflow="hidden"
                  css={{ containerType: "inline-size" }}
                >
                  <TrackListHeader />
                  <Box
                    ref={rowListRef}
                    position="relative"
                    height={`${rowVirtualizer.getTotalSize()}px`}
                  >
                    {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                      const info = trackInfo[virtualRow.index];
                      const key = `${info.trackId}:${info.friendId}`;
                      return (
                        <Box
                          // Keyed by track identity, not the virtualizer's slot index: TrackResult
                          // carries open-menu/popover state internally, and reusing a slot's DOM node
                          // for a different track on scroll left that state stuck on the wrong row.
                          key={key}
                          data-index={virtualRow.index}
                          position="absolute"
                          top={0}
                          left={0}
                          width="100%"
                          height={`${virtualRow.size}px`}
                          transform={`translateY(${virtualRow.start - rowVirtualizer.options.scrollMargin}px)`}
                        >
                          <TrackResultItem
                            trackId={info.trackId}
                            friendId={info.friendId}
                            playlistCount={playlistCounts[key]}
                            layout="row"
                            showUsername={false}
                            isSelected={selectMode ? selectedTracks.has(key) : undefined}
                            onToggleSelect={
                              selectMode
                                ? () => toggleTrack(info.trackId, info.friendId)
                                : undefined
                            }
                          />
                        </Box>
                      );
                    })}
                  </Box>
                </Box>
              ) : (
                // Cards view (and every phone, regardless of the toggle). Each card carries a
                // 14px mb; the 6px rowGap tops it up to the 20px column gap on desktop. The
                // padding leaves room for the cards' 6px hard shadow; the shell's bottom padding
                // is what clears the fixed bottom nav on a phone.
                <Grid
                  mt={3}
                  templateColumns={{ base: "minmax(0, 1fr)", md: "repeat(2, minmax(0, 1fr))" }}
                  columnGap={5}
                  rowGap={{ base: 0, md: "6px" }}
                  pr="6px"
                  pb="6px"
                >
                  {trackInfo.map((info) => {
                    const key = `${info.trackId}:${info.friendId}`;
                    return (
                      <TrackResultItem
                        key={`search-${info.trackId}-${info.friendId}`}
                        trackId={info.trackId}
                        friendId={info.friendId}
                        playlistCount={playlistCounts[key]}
                        layout="card"
                        showUsername={false}
                        isSelected={selectMode ? selectedTracks.has(key) : undefined}
                        onToggleSelect={
                          selectMode ? () => toggleTrack(info.trackId, info.friendId) : undefined
                        }
                      />
                    );
                  })}
                </Grid>
              )}
              {hasMore && <Box ref={bottomSentinelRef} height="1px" />}
              {loadingMore && (
                <Flex justify="center" py={4}>
                  <Spinner size="md" />
                </Flex>
              )}
            </>
          )}
          {/* End of results/infinite scroll */}

          <TrackSelectionBar
            selectedCount={selectedTracks.size}
            loadedCount={trackInfo.length}
            downloadableCount={downloadableTracks.length}
            onSelectAll={selectAll}
            onClear={() => {
              clearSelection();
              setSelectMode(false);
            }}
            onEnrich={handleEnrich}
            onDownloadAudio={handleDownloadAudio}
          />
        </>
      )}
    </Box>
  );
};

export default SearchResults;
