"use client";

import { usePaletteScope } from "@/providers/CommandPaletteProvider";

import React, { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Box, EmptyState, Flex, IconButton, VStack, Skeleton, Text } from "@chakra-ui/react";
import { CategoryTag, StatusTag } from "@/components/ui/RoleTags";
import PlaylistUnsavedBar from "@/components/PlaylistUnsavedBar";
import { useUnsavedChangesGuard } from "@/hooks/useUnsavedChangesGuard";
import { useQueryClient } from "@tanstack/react-query";
import { FiHeadphones, FiSave, FiZap } from "react-icons/fi";

import { useTrackViewMode } from "@/hooks/useTrackViewMode";
import DraggableTrackList from "@/components/DraggableTrackList";
import PlaylistStatsPanel from "@/components/PlaylistStatsPanel";
import { useSearchResults } from "@/hooks/useSearchResults";
import PlaylistItemMenu from "@/components/PlaylistItemMenu";
import { usePlaylistTrackIdsQuery } from "@/hooks/usePlaylistTrackIdsQuery";
import { usePlaylistTracksQuery } from "@/hooks/usePlaylistTracksQuery";
import PlaylistActionsMenu from "./PlaylistActionsMenu";
import { usePlaylistSaveDialog } from "@/hooks/usePlaylistSaveDialog";
import { usePlaylistMutations } from "@/hooks/usePlaylistMutations";
import { usePlaylistActions } from "@/hooks/usePlaylistActions";
import SuggestionsPanel, { type SuggestionSeedRef } from "@/components/SuggestionsPanel";
import { Track } from "@/types/track";
import { usePlaybackPlayer } from "@/providers/PlaybackTargetProvider";
import FriendSelectDialog from "@/components/FriendSelectDialog";
import { toaster } from "@/components/ui/toaster";
import {
  importPlaylist,
  updatePlaylist,
  type PlaylistTrackPayload,
} from "@/services/internalApi/playlists";
import NamePlaylistDialog from "@/components/NamePlaylistDialog";
import { queryKeys } from "@/lib/queryKeys";
import SetDetailsPanel from "@/components/SetDetailsPanel";
import { useLiveSet } from "@/hooks/useLiveSet";
import PageHeader from "@/components/layout/PageHeader";
import { SUGGESTIONS_DOCK_GAP } from "@/hooks/useSuggestionsForm";
import { useRankingProfile } from "@/hooks/useRankingProfiles";
import { useTrackStore } from "@/stores/trackStore";
import { useHousehold } from "@/providers/HouseholdProvider";
import { playlistOwnerLabel } from "@/lib/playlistOwners";

// Keyed by playlist (below), so moving to another playlist starts from the skeleton and a
// changed track list within one keeps the page, and the Suggestions panel, mounted (#1233).
const PlaylistViewerPage = ({ playlistId }: { playlistId?: number }) => {
  const { playlistCounts } = useSearchResults({});
  const fileInputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const liveSet = useLiveSet(playlistId);

  // State for friend selection dialog
  const [friendSelectDialogOpen, setFriendSelectDialogOpen] = useState(false);
  const [selectedFriendId, setSelectedFriendId] = useState<number | null>(null);
  const [pendingImport, setPendingImport] = useState<{
    tracks: PlaylistTrackPayload[];
  } | null>(null);

  // New query-based hooks
  const {
    tracks: tracksPlaylist,
    playlistName,
    ownership,
    notFound,
    isPending: trackIdsLoading,
    refetch: refetchTrackIds,
  } = usePlaylistTrackIdsQuery(playlistId);

  const { tracks, isPending: tracksLoading } = usePlaylistTracksQuery(
    tracksPlaylist,
    tracksPlaylist.length > 0,
  );

  // The ranking profile the optimisers order by (#1193).
  const ordering = useRankingProfile("playlists");
  // Whether the unsaved changes moved the order (a sort or a drag), for the bar's summary.
  const [reordered, setReordered] = useState(false);
  const [discarding, setDiscarding] = useState(false);

  // New mutation and action hooks
  const {
    moveTrack,
    insertTrack,
    removeFromPlaylist,
    sortGreedy,
    sortGenetic,
    sortCohesiveBlocks,
    isGeneticSorting,
    isCohesiveBlocksSorting,
    sortPositionChanges,
    orderedBy,
    sortMethod,
    resetLocalChanges,
  } = usePlaylistMutations(
    playlistId,
    (change) => {
      setHasUnsavedChanges(true);
      if (change === "order") setReordered(true);
    },
    {
      rankingProfileId: ordering.profile.id,
      friendId: ordering.friendId > 0 ? ordering.friendId : undefined,
      // A remove or add saves the whole list as it stands: nothing is left unsaved.
      onPersisted: () => markSaved(),
    },
  );

  const { replacePlaylist, playlist: queue, currentTrackIndex: queueIndex } = usePlaybackPlayer();
  const { viewMode, setViewMode, layout } = useTrackViewMode();

  const { exportPlaylist, exportToPDF, getTotalPlaytime } = usePlaylistActions(playlistId);

  const {
    Dialog: SaveDialog,
    open: openSaveDialog,
    saveExisting,
  } = usePlaylistSaveDialog(playlistId, () => markSaved());
  const [duplicateDialogOpen, setDuplicateDialogOpen] = useState(false);
  const [duplicateName, setDuplicateName] = useState("");
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [renameName, setRenameName] = useState("");
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  // The block holding the list and the docked panel; its width decides the panel's form.
  const splitRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // The row just added, to bring into view once it is on the page.
  const revealKey = useRef<string | null>(null);
  // The track suggestions follow; null suggests for the whole playlist.
  const [suggestionSeed, setSuggestionSeed] = useState<SuggestionSeedRef | null>(null);
  // Suggestions added since the last save, marked "Just added" in the list.
  const [justAdded, setJustAdded] = useState<string[]>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  function markSaved() {
    setHasUnsavedChanges(false);
    setReordered(false);
    setJustAdded([]);
  }

  // Back to the saved playlist: the edits live only in the track-ids cache, so a
  // refetch restores it, and the sort's markers go with them.
  const discardChanges = async () => {
    setDiscarding(true);
    try {
      await refetchTrackIds();
      resetLocalChanges();
      markSaved();
    } finally {
      setDiscarding(false);
    }
  };

  // What the bar and the leave dialog say is unsaved: "Order changed · by Selector".
  const unsavedSummary =
    [
      reordered && "Order changed",
      reordered && orderedBy && `by ${orderedBy.name}`,
      reordered && !orderedBy && sortMethod === "greedy" && "Greedy order",
      justAdded.length > 0 &&
        `${justAdded.length} ${justAdded.length === 1 ? "track" : "tracks"} added`,
    ]
      .filter(Boolean)
      .join(" · ") || "Playlist changed";

  useEffect(() => {
    if (playlistName) {
      setRenameName(playlistName);
      setDuplicateName(`${playlistName} (Copy)`);
    } else if (playlistId) {
      setRenameName(`Playlist ${playlistId}`);
      setDuplicateName(`Playlist ${playlistId} (Copy)`);
    }
  }, [playlistId, playlistName]);

  // Leaving with unsaved changes asks first: links, the palette, back, and the
  // browser's own prompt on reload or close (#1231).
  const { dialog: leaveDialog } = useUnsavedChangesGuard({
    dirty: hasUnsavedChanges && Boolean(playlistId),
    onSave: saveExisting,
    summary: unsavedSummary,
  });

  // Get total playtime for display
  const { formatted: totalPlaytimeFormatted, missingCount: durationMissingCount } =
    getTotalPlaytime();

  // Append tracks to the current playlist
  const appendTracksToPlaylist = async (newTracks: PlaylistTrackPayload[]) => {
    if (!playlistId) return;

    try {
      // Combine existing tracks with new tracks
      const combinedTracks: PlaylistTrackPayload[] = [
        ...tracksPlaylist.map((t) => ({
          track_id: t.track_id,
          friend_id: t.friend_id,
        })),
        ...newTracks,
      ];

      await updatePlaylist(playlistId, { tracks: combinedTracks });
      toaster.create({
        title: `Appended ${newTracks.length} tracks to playlist`,
        type: "success",
      });
      refetchTrackIds();
    } catch (err) {
      console.error("Append error:", err);
      toaster.create({ title: "Error appending tracks", type: "error" });
    }
  };

  const handleFriendSelectConfirm = async () => {
    if (!pendingImport || !selectedFriendId) return;
    try {
      const resolved = pendingImport.tracks
        .map((t) => ({
          ...t,
          friend_id: t.friend_id ?? selectedFriendId,
        }))
        .filter(
          (t) =>
            typeof t.track_id === "string" &&
            t.track_id.length > 0 &&
            typeof t.friend_id === "number",
        ) as PlaylistTrackPayload[];

      if (resolved.length === 0) {
        toaster.create({ title: "No valid tracks to import", type: "error" });
        return;
      }

      await appendTracksToPlaylist(resolved);
    } finally {
      setFriendSelectDialogOpen(false);
      setPendingImport(null);
      setSelectedFriendId(null);
    }
  };

  const handleFriendSelectCancel = () => {
    setFriendSelectDialogOpen(false);
    setPendingImport(null);
    setSelectedFriendId(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleDuplicatePlaylist = async (name: string) => {
    const finalName = name.trim();
    if (!finalName) {
      toaster.create({ title: "Please enter a playlist name", type: "error" });
      return;
    }
    if (tracksPlaylist.length === 0) {
      toaster.create({ title: "Cannot duplicate an empty playlist", type: "error" });
      return;
    }
    try {
      await importPlaylist(
        finalName,
        tracksPlaylist.map(({ track_id, friend_id }) => ({
          track_id,
          friend_id,
        })),
      );
      toaster.create({
        title: `Duplicated playlist as "${finalName}"`,
        type: "success",
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.playlists() });
      setDuplicateDialogOpen(false);
    } catch (err) {
      console.error("Duplicate playlist error:", err);
      toaster.create({ title: "Failed to duplicate playlist", type: "error" });
    }
  };

  // Owner and visibility (#1284). Only the owner may change who sees it, and
  // only a household with several profiles has anyone to hide it from.
  const { data: household } = useHousehold();
  const currentProfileId = household?.current?.id;
  const profileCount = household?.users.length ?? 0;
  const ownerLabel = ownership
    ? playlistOwnerLabel(ownership, currentProfileId, profileCount)
    : null;
  const canChangeVisibility =
    !!playlistId && !!ownership && profileCount > 1 && ownership.owner_id === currentProfileId;
  const setVisibility = async (id: number, visibility: "household" | "private") => {
    try {
      await updatePlaylist(id, { visibility });
      queryClient.invalidateQueries({ queryKey: queryKeys.playlistTrackIds(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.playlists() });
      toaster.create({
        title:
          visibility === "private" ? "Only you can see this playlist" : "Shared with household",
        type: "success",
      });
    } catch (err) {
      console.error("Playlist visibility error:", err);
      toaster.create({ title: "Failed to change who can see this playlist", type: "error" });
    }
  };

  const handleRenamePlaylist = async (name: string) => {
    const finalName = name.trim();
    if (!finalName) {
      toaster.create({ title: "Please enter a playlist name", type: "error" });
      return;
    }
    if (!playlistId) {
      toaster.create({ title: "Cannot rename an unsaved playlist", type: "error" });
      return;
    }
    try {
      await updatePlaylist(playlistId, { name: finalName });
      toaster.create({
        title: "Playlist renamed",
        type: "success",
      });
      queryClient.setQueryData(queryKeys.playlistTrackIds(playlistId), (prev: unknown) => {
        if (
          prev &&
          typeof prev === "object" &&
          !Array.isArray(prev) &&
          "playlist_name" in (prev as Record<string, unknown>)
        ) {
          return { ...(prev as Record<string, unknown>), playlist_name: finalName };
        }
        return prev;
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.playlists() });
      setRenameDialogOpen(false);
    } catch (err) {
      console.error("Rename playlist error:", err);
      toaster.create({ title: "Failed to rename playlist", type: "error" });
    }
  };

  // The row the player is on, when the queue is this playlist (it is a copy, so match by track).
  const playingIndex = React.useMemo(() => {
    if (queueIndex === null) return null;
    const playing = queue[queueIndex];
    const here = tracksPlaylist[queueIndex];
    return playing &&
      here &&
      playing.track_id === here.track_id &&
      playing.friend_id === here.friend_id
      ? queueIndex
      : null;
  }, [queue, queueIndex, tracksPlaylist]);

  const suggestAfter = React.useCallback((track: Track) => {
    if (track.friend_id == null) return;
    setSuggestionSeed({ track_id: track.track_id, friend_id: track.friend_id });
    setSuggestionsOpen(true);
  }, []);

  // From the page menu the panel starts on the whole playlist, never on a silently chosen track.
  const openSuggestions = () => {
    setSuggestionSeed(null);
    setSuggestionsOpen(true);
  };

  // Render function for playlist item menu buttons
  const renderPlaylistButtons = React.useCallback(
    (track: Track | undefined, idx: number) => {
      if (!track) return null;
      const isSeed =
        suggestionsOpen &&
        suggestionSeed?.track_id === track.track_id &&
        suggestionSeed?.friend_id === track.friend_id;
      const isNew = justAdded.includes(`${track.track_id}:${track.friend_id}`);
      return (
        <React.Fragment key="menu">
          {isSeed && <CategoryTag size="sm">Suggesting after</CategoryTag>}
          {isNew && (
            <span data-just-added={`${track.track_id}:${track.friend_id}`}>
              <StatusTag size="sm" tone="success">
                Just added
              </StatusTag>
            </span>
          )}
          {/* Desktop rows offer it on hover or focus; everywhere else it is in the menu. */}
          {layout === "row" && !isSeed && track.friend_id != null && (
            <IconButton
              variant="ghost"
              color="fg.muted"
              boxSize="36px"
              minW="36px"
              className="track-result-quick-add"
              aria-label={`Suggest after ${track.title}`}
              title="Suggest after"
              display={{ base: "none", md: "inline-flex" }}
              opacity={0}
              transition="opacity 0.12s ease"
              _focusVisible={{ opacity: 1 }}
              onClick={(e) => {
                e.stopPropagation();
                suggestAfter(track);
              }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <FiZap />
            </IconButton>
          )}
          <PlaylistItemMenu
            idx={idx}
            total={tracksPlaylist.length}
            track={track}
            moveTrack={moveTrack}
            onSuggestAfter={suggestAfter}
            removeFromPlaylist={removeFromPlaylist}
            size="xs"
          />
        </React.Fragment>
      );
    },
    [
      tracksPlaylist.length,
      moveTrack,
      removeFromPlaylist,
      suggestAfter,
      suggestionsOpen,
      suggestionSeed,
      justAdded,
      layout,
    ],
  );

  const addSuggestion = (track: Track, index: number) => {
    // The row is drawn from the store while the longer list loads, so it needs the track now.
    useTrackStore.getState().setTracks([track]);
    insertTrack(track, index);
    revealKey.current = `${track.track_id}:${track.friend_id}`;
    setJustAdded((list) => [...list, `${track.track_id}:${track.friend_id}`]);
  };

  // Bring the added row into view only when it is off screen; the sticky panel stays put.
  useEffect(() => {
    const key = revealKey.current;
    if (!key) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-just-added="${key}"]`);
    if (!row) return;
    revealKey.current = null;
    const { top, bottom } = row.getBoundingClientRect();
    if (top < 0 || bottom > window.innerHeight) row.scrollIntoView?.({ block: "nearest" });
  }, [justAdded]);

  // Import JSON and append to this playlist
  const handleImportJson = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const data = JSON.parse(await file.text());
      const tracksData: PlaylistTrackPayload[] = Array.isArray(data)
        ? data
        : Array.isArray(data?.tracks)
          ? data.tracks
          : [];

      const cleanTracks = tracksData
        .map((t) => ({
          track_id: t.track_id,
          friend_id: t.friend_id,
          username: t.username,
          title: t.title,
          artist: t.artist,
          album: t.album,
          year: t.year,
          styles: t.styles,
          genres: t.genres,
          duration: t.duration,
          duration_seconds: t.duration_seconds,
          discogs_url: t.discogs_url,
          apple_music_url: t.apple_music_url,
          youtube_url: t.youtube_url,
          soundcloud_url: t.soundcloud_url,
          album_thumbnail: t.album_thumbnail,
          local_tags: t.local_tags,
          bpm: t.bpm as PlaylistTrackPayload["bpm"],
          key: t.key,
          danceability: t.danceability as PlaylistTrackPayload["danceability"],
          notes: t.notes,
          star_rating: t.star_rating,
          release_id: t.release_id,
          mood_happy: t.mood_happy,
          mood_sad: t.mood_sad,
          mood_relaxed: t.mood_relaxed,
          mood_aggressive: t.mood_aggressive,
        }))
        .filter(
          (t) =>
            typeof t.track_id === "string" &&
            t.track_id.length > 0 &&
            typeof t.friend_id === "number",
        ) as PlaylistTrackPayload[];

      if (cleanTracks.length === 0) {
        toaster.create({
          title: "No valid tracks found in JSON",
          type: "error",
        });
        return;
      }

      const missingFriend = cleanTracks.some((t) => typeof t.friend_id !== "number");
      if (missingFriend) {
        setPendingImport({
          tracks: cleanTracks as PlaylistTrackPayload[],
        });
        setFriendSelectDialogOpen(true);
        return;
      }

      await appendTracksToPlaylist(cleanTracks as PlaylistTrackPayload[]);
    } catch (err) {
      console.error("Import JSON error:", err);
      toaster.create({ title: "Error importing playlist JSON", type: "error" });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  usePaletteScope({
    id: "playlist",
    label: "Playlist",
    actions:
      tracksPlaylist.length > 0 && !trackIdsLoading && !tracksLoading
        ? [
            {
              id: "optimise_playlist",
              label: "Optimise order",
              onSelect: sortGenetic,
              disabled: isGeneticSorting,
            },
          ]
        : [],
  });

  // Order by and List/Grid live in the menu, not the header (#1231).
  const actionsMenu = (
    <PlaylistActionsMenu
      ordering={{
        value: ordering.profile.id,
        options: ordering.options,
        onChange: ordering.choose,
      }}
      view={{ value: viewMode, onChange: setViewMode }}
      disabled={tracksPlaylist.length === 0}
      onSortGreedy={sortGreedy}
      onSortGenetic={sortGenetic}
      onSortCohesiveBlocks={sortCohesiveBlocks}
      onExportJson={exportPlaylist}
      onImportJson={() => fileInputRef.current?.click()}
      onExportPdf={() => exportToPDF(playlistName || `Playlist ${playlistId ?? ""}`.trim())}
      onOpenSaveDialog={playlistId ? saveExisting : openSaveDialog}
      isGeneticSorting={isGeneticSorting}
      isCohesiveBlocksSorting={isCohesiveBlocksSorting}
      onDuplicate={playlistId ? () => setDuplicateDialogOpen(true) : undefined}
      onRename={playlistId ? () => setRenameDialogOpen(true) : undefined}
      onOpenRecommendations={openSuggestions}
      onCreateSet={playlistId && !liveSet.loading && !liveSet.set ? liveSet.create : undefined}
      visibility={
        canChangeVisibility && playlistId && ownership
          ? {
              value: ownership.visibility,
              onToggle: () =>
                setVisibility(
                  playlistId,
                  ownership.visibility === "private" ? "household" : "private",
                ),
            }
          : undefined
      }
      enqueuePlaylist={() =>
        replacePlaylist(tracks, {
          autoplay: true,
          startIndex: 0,
        })
      }
      playlistName={playlistName || undefined}
      summary={`${tracksPlaylist.length} tracks · ${totalPlaytimeFormatted}`}
    />
  );

  const displayName = playlistName || `Playlist ${playlistId ?? ""}`.trim();
  const outsideCollection = tracks.filter(
    (track) => track.album_ownership === "wanted" || track.album_ownership === "passed",
  ).length;
  const trackCount = tracksPlaylist.length;
  // Nothing to total while loading or empty.
  const meta =
    trackIdsLoading || tracksLoading || trackCount === 0
      ? undefined
      : [
          ownerLabel && (ownerLabel.kind === "private" ? "Private" : `By ${ownerLabel.label}`),
          `${trackCount} ${trackCount === 1 ? "track" : "tracks"}`,
          totalPlaytimeFormatted,
          durationMissingCount > 0 && `${durationMissingCount} missing timing`,
        ]
          .filter(Boolean)
          .join(" · ");
  const pageHeader = (
    <PageHeader>
      <PageHeader.Context
        crumbs={[{ label: "Playlists", href: "/playlists" }, { label: displayName }]}
      />
      <PageHeader.Title phoneTitle="Playlist" metaOnPhone={false} meta={meta}>
        {displayName}
      </PageHeader.Title>
      <PageHeader.Actions
        actions={[
          ...(hasUnsavedChanges && playlistId
            ? [
                {
                  label: "Save changes",
                  icon: <FiSave />,
                  onClick: saveExisting,
                  desktop: "hidden" as const,
                },
              ]
            : []),
        ]}
        phone={actionsMenu}
        desktop={actionsMenu}
      />
    </PageHeader>
  );
  // The phone bar reads "Playlist"; the full name wraps here instead (#1214).
  const header = (
    <>
      {pageHeader}
      <Box data-testid="playlist-phone-title" display={{ base: "block", md: "none" }} mb={3}>
        <Text
          fontFamily="body"
          fontWeight="semibold"
          fontSize="20px"
          lineHeight="26px"
          lineClamp={3}
          overflowWrap="anywhere"
          title={displayName}
        >
          {displayName}
        </Text>
        {meta && (
          <Text
            fontFamily="data"
            fontVariantNumeric="tabular-nums"
            fontSize="13px"
            lineHeight="20px"
            color="fg.muted"
          >
            {meta}
          </Text>
        )}
      </Box>
    </>
  );

  // Before the skeleton: with no refs, the tracks query never leaves "pending".
  if (notFound) {
    return (
      <Box overflowY="auto">
        {header}
        <EmptyState.Root size={"sm"}>
          <EmptyState.Content>
            <EmptyState.Indicator>
              <FiHeadphones />
            </EmptyState.Indicator>
            <VStack textAlign="center">
              <EmptyState.Title>Playlist not found</EmptyState.Title>
              <EmptyState.Description>
                It was deleted, or it is someone else&apos;s private playlist.
              </EmptyState.Description>
            </VStack>
          </EmptyState.Content>
        </EmptyState.Root>
      </Box>
    );
  }

  if (trackIdsLoading || tracksLoading) {
    return (
      <Box data-testid="playlist-skeleton">
        {header}
        {/* Header skeleton */}
        <Flex align="flex-start" w="100%" pt={3} mb={2} gap={3}>
          <Box flex="1">
            <Skeleton height="20px" width="220px" mb={2} />
            <Skeleton height="14px" width="180px" />
          </Box>
          <Box>
            <Skeleton height="32px" width="40px" borderRadius="md" />
          </Box>
        </Flex>

        {/* List skeleton */}
        <Box>
          {Array.from({ length: 6 }).map((_, i) => (
            <Flex key={i} align="center" gap={3} py={2}>
              <Skeleton height="36px" width="36px" borderRadius="md" />
              <Box flex="1">
                <Skeleton height="16px" width={i % 3 === 0 ? "60%" : "75%"} mb={1} />
                <Skeleton height="12px" width={i % 2 === 0 ? "35%" : "45%"} />
              </Box>
              <Skeleton height="28px" width="28px" borderRadius="full" />
            </Flex>
          ))}
        </Box>
      </Box>
    );
  }

  if (tracksPlaylist.length === 0) {
    return (
      <Box overflowY="auto">
        {header}
        <EmptyState.Root size={"sm"}>
          <EmptyState.Content>
            <EmptyState.Indicator>
              <FiHeadphones />
            </EmptyState.Indicator>
            <VStack textAlign="center">
              <EmptyState.Title>Your playlist is empty</EmptyState.Title>
              <EmptyState.Description>
                Add tracks to your playlist to get started.
              </EmptyState.Description>
            </VStack>
          </EmptyState.Content>
        </EmptyState.Root>
      </Box>
    );
  }

  return (
    <>
      {header}
      <Flex ref={splitRef} align="flex-start" gap={`${SUGGESTIONS_DOCK_GAP}px`} w="100%">
        <Box flex="1" minW={0} w="100%">
          {/* One bar while unsaved, holding the sort's result; once saved, the
              profile stays as a quiet note (#1231). */}
          {hasUnsavedChanges ? (
            <PlaylistUnsavedBar
              summary={`${unsavedSummary}${orderedBy?.fallback ? " (the chosen profile couldn't be read)" : ""}`}
              onSave={playlistId ? () => void saveExisting() : undefined}
              onDiscard={playlistId ? () => void discardChanges() : undefined}
              discarding={discarding}
            />
          ) : (
            orderedBy && (
              <Text
                role="status"
                fontSize="13px"
                lineHeight="20px"
                color="fg.muted"
                mb={{ base: 3, md: 4 }}
              >
                Ordered by {orderedBy.name}
                {orderedBy.fallback && " (the chosen profile couldn't be read)"}
              </Text>
            )
          )}
          {playlistId && <SetDetailsPanel playlistId={playlistId} liveSet={liveSet} />}
          {outsideCollection > 0 && (
            <Text role="status">
              {outsideCollection === 1 ? "1 track isn’t" : `${outsideCollection} tracks aren’t`} in
              your collection
            </Text>
          )}
          <PlaylistStatsPanel tracks={tracks} />
          <Box overflowY="auto" ref={listRef}>
            <DraggableTrackList
              tracksPlaylist={tracksPlaylist}
              tracks={tracks}
              moveTrack={moveTrack}
              droppableId="playlist-droppable"
              renderTrackButtons={renderPlaylistButtons}
              currentTrackIndex={layout === "row" ? playingIndex : undefined}
              trackResultProps={{
                playlistCount: playlistCounts,
                layout,
                onRowClick:
                  layout === "row"
                    ? (_track, idx) => replacePlaylist(tracks, { autoplay: true, startIndex: idx })
                    : undefined,
              }}
              sortPositionChanges={sortPositionChanges}
            />
            <SaveDialog />
            {leaveDialog}
            <NamePlaylistDialog
              open={duplicateDialogOpen}
              name={duplicateName}
              setName={setDuplicateName}
              trackCount={tracksPlaylist.length}
              confirmLabel="Duplicate Playlist"
              onConfirm={handleDuplicatePlaylist}
              onCancel={() => setDuplicateDialogOpen(false)}
            />
            <NamePlaylistDialog
              open={renameDialogOpen}
              name={renameName}
              setName={setRenameName}
              confirmLabel="Rename Playlist"
              onConfirm={handleRenamePlaylist}
              onCancel={() => setRenameDialogOpen(false)}
            />
            <input
              type="file"
              accept=".json,application/json"
              ref={fileInputRef}
              style={{ display: "none" }}
              onChange={handleImportJson}
            />
            <FriendSelectDialog
              open={friendSelectDialogOpen}
              selectedFriendId={selectedFriendId}
              setSelectedFriendId={(id) => setSelectedFriendId(id)}
              trackCount={pendingImport?.tracks.length}
              onConfirm={handleFriendSelectConfirm}
              onCancel={handleFriendSelectCancel}
            />
          </Box>
        </Box>
        {suggestionsOpen && (
          <SuggestionsPanel
            playlist={tracks}
            seed={suggestionSeed}
            onSeedChange={setSuggestionSeed}
            onAdd={addSuggestion}
            onClose={() => setSuggestionsOpen(false)}
            containerRef={splitRef}
          />
        )}
      </Flex>
    </>
  );
};

const PlaylistViewer = (props: { playlistId?: number }) => (
  <PlaylistViewerPage key={props.playlistId ?? "new"} {...props} />
);

export default PlaylistViewer;
