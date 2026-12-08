"use client";

import { usePaletteScope } from "@/providers/CommandPaletteProvider";

import React, { useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import ConfirmDialog from "@/components/records/ConfirmDialog";
import { useDeletePlaylistMutation } from "@/hooks/useDeletePlaylistMutation";
import PlaylistMonthDivider, { TimelineRow } from "@/components/PlaylistMonthDivider";
import { groupPlaylistsByMonth, playlistDayParts } from "@/lib/playlistGroups";
import PlaylistMonthGrid, { PLAYLIST_GRID_COLUMNS } from "@/components/PlaylistMonthGrid";
import PlaylistListItem, {
  formatDuration,
  type PlaylistActionHandlers,
} from "@/components/PlaylistListItem";
import PlaylistTable from "@/components/PlaylistTable";
import FriendSelectDialog from "@/components/FriendSelectDialog";
import PageHeader from "@/components/layout/PageHeader";
import PlaylistPhoneList from "@/components/PlaylistPhoneList";
import HeaderMenu, { viewModeEntry, type HeaderMenuEntry } from "@/components/layout/HeaderMenu";
import FilterChips, { QUERY_CHIP_KEY, queryChips } from "@/components/FilterChips";
import { usePlaylistsViewMode } from "@/hooks/usePlaylistsViewMode";
import {
  Box,
  Text,
  Button,
  SimpleGrid,
  EmptyState,
  Skeleton,
  VStack,
  HStack,
  useBreakpointValue,
} from "@chakra-ui/react";

import { Toaster, toaster } from "@/components/ui/toaster"; // See below
import { FiHeadphones } from "react-icons/fi";
import { TbFileImport } from "react-icons/tb";
import { usePlaylists } from "@/providers/PlaylistsProvider";
import {
  createSetForPlaylist,
  importPlaylist,
  PlaylistTrackPayload,
} from "@/services/internalApi/playlists";
import { usePlaybackPlayer } from "@/providers/PlaybackTargetProvider";
import { fetchTracksByIds } from "@/services/internalApi/tracks";
import { useFriendsQuery } from "@/hooks/useFriendsQuery";
import { analytics } from "@/lib/analytics/client";
import type { Playlist } from "@/types/track";
import { exportPlaylistToPDF } from "@/lib/exportPlaylistPdf";
import { useHousehold } from "@/providers/HouseholdProvider";
import {
  filterPlaylistsByOwner,
  ownerFilterOptions,
  type PlaylistOwnerFilter,
} from "@/lib/playlistOwners";

const OWNER_CHIP_KEY = "owner";

export default function PlaylistManager() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { playlists, playlistsLoading, loadingPlaylists, fetchPlaylists } = usePlaylists();
  const { friends } = useFriendsQuery({
    showCurrentUser: true,
  });

  const { replacePlaylist, appendToQueue } = usePlaybackPlayer();

  const notify = (opts: Parameters<typeof toaster.create>[0]) => toaster.create(opts);

  const { mutateAsync: deletePlaylist, isPending: deletePending } = useDeletePlaylistMutation();
  const [deleteDialogState, setDeleteDialogState] = useState<{
    open: boolean;
    playlistId: number | null;
  }>({ open: false, playlistId: null });

  // State for friend selection dialog
  const [friendSelectDialogOpen, setFriendSelectDialogOpen] = useState(false);
  const [selectedFriendId, setSelectedFriendId] = useState<number | null>(null);
  const [pendingImport, setPendingImport] = useState<{
    name: string;
    tracks: Array<PlaylistTrackPayload>;
  } | null>(null);

  const { viewMode, setViewMode } = usePlaylistsViewMode();
  const openImport = () => fileInputRef.current?.click();

  // The name filter: the palette is the page's search (#1419); `?q=` deep-links it.
  const searchParams = useSearchParams();
  const [filter, setFilter] = useState(() => searchParams?.get("q") ?? "");
  usePaletteScope({ id: "playlists", label: "Playlists", query: filter, onSearch: setFilter });

  // Owner filter (#1284): only offered when the household has several profiles.
  const { data: household } = useHousehold();
  const currentId = household?.current?.id;
  const ownerOptions = ownerFilterOptions(household?.users ?? [], currentId);
  const [ownerChoice, setOwnerChoice] = useState<PlaylistOwnerFilter>("all");
  // A stale choice (a profile switch, a renamed household) falls back to All.
  const ownerFilter = ownerOptions.some((o) => o.value === ownerChoice) ? ownerChoice : "all";
  const ownerLabel = ownerOptions.find((o) => o.value === ownerFilter)?.label;
  const chips = [
    ...queryChips(filter),
    ...(ownerFilter !== "all" && ownerLabel
      ? [{ key: OWNER_CHIP_KEY, label: `Owner: ${ownerLabel}`, active: true }]
      : []),
  ];
  const removeChip = (key: string) => {
    if (key === QUERY_CHIP_KEY) setFilter("");
    if (key === OWNER_CHIP_KEY) setOwnerChoice("all");
  };

  const filtered = React.useMemo(() => {
    const q = filter.toLowerCase();
    return filterPlaylistsByOwner(playlists, ownerFilter, currentId).filter(
      (pl) => !q || pl.name.toLowerCase().includes(q),
    );
  }, [playlists, filter, ownerFilter, currentId]);

  const groups = React.useMemo(() => groupPlaylistsByMonth(filtered), [filtered]);
  // LIST is a table on desktop and compact ruled rows on a phone.
  const isMobile = useBreakpointValue({ base: true, md: false }) ?? true;
  const showList = viewMode === "list";
  const showTable = showList && !isMobile;
  const loadingId =
    typeof loadingPlaylists === "object" && loadingPlaylists !== null ? loadingPlaylists.id : null;

  /** The handlers a playlist's card and its table row share. */
  const playlistActions = (pl: Playlist): PlaylistActionHandlers => ({
    onClick: () => router.push(`/playlists/${pl.id}`),
    onPlay: async () => {
      const tracks = await fetchTracksByIds(pl.tracks);
      replacePlaylist(tracks, { autoplay: true, startIndex: 0 });
      analytics.track("playback_started", {
        playlist_id: pl.id,
        track_count: pl.tracks.length,
        source: "playlist_manager",
      });
    },
    onEnqueue: async () => {
      appendToQueue(await fetchTracksByIds(pl.tracks));
    },
    onExportPdf: async () => {
      const tracks = await fetchTracksByIds(pl.tracks);
      const stamp = new Date()
        .toISOString()
        .replace(/[:]/g, "-")
        .replace(/\..+/, "")
        .replace("T", "_");
      const slug = pl.name
        .trim()
        .replace(/[^a-zA-Z0-9-_]+/g, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase();
      await exportPlaylistToPDF({
        playlist: tracks,
        totalPlaytimeFormatted: formatDuration(pl.total_duration_seconds) ?? "0m",
        playlistName: pl.name,
        exportedAt: new Date().toLocaleString(),
        filename: `${slug || "playlist"}-${stamp}.pdf`,
      });
    },
    onDelete: () => setDeleteDialogState({ open: true, playlistId: pl.id }),
    onCreateSet: async () => {
      try {
        await createSetForPlaylist(pl.id);
        await fetchPlaylists();
        notify({ title: `Created a set for '${pl.name}'`, type: "success" });
      } catch {
        notify({ title: "Could not create set", type: "error" });
      }
    },
  });

  // One ⋯ menu on both widths (#1419): View, Show (by owner), Import playlist.
  const menuEntries: HeaderMenuEntry[] = [
    viewModeEntry(viewMode, setViewMode, { list: "list", grid: "cards" }),
    ...(ownerOptions.length > 0
      ? [
          {
            type: "radio" as const,
            label: "Show",
            value: ownerFilter,
            options: ownerOptions,
            onChange: setOwnerChoice,
          },
        ]
      : []),
    {
      type: "action",
      value: "import",
      label: "Import playlist…",
      icon: <TbFileImport aria-hidden="true" />,
      onSelect: openImport,
    },
  ];

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const data = JSON.parse(await file.text());
      let name = "Imported Playlist";
      let tracksData: Array<PlaylistTrackPayload> = [];

      // Parse different JSON formats
      if (Array.isArray(data)) {
        tracksData = data.filter((t) => t.track_id);
      } else if (data.tracks && Array.isArray(data.tracks)) {
        if (data.name) name = data.name;
        tracksData = data.tracks.filter((t: PlaylistTrackPayload) => t.track_id);
      } else {
        throw new Error("Invalid playlist format");
      }

      if (!tracksData.length) throw new Error("No valid tracks found");

      // Resolve usernames using already-loaded friends list.
      const availableFriends = friends || [];

      // Check if we can resolve all usernames to friend_ids
      const hasUsernames = tracksData.some((t) => t.username);
      const canResolveAll =
        hasUsernames &&
        tracksData.every(
          (t) => !t.username || availableFriends.some((f) => f.username === t.username),
        );

      if (!hasUsernames || !canResolveAll) {
        // Need user to select a friend - show friend selection dialog
        setPendingImport({ name, tracks: tracksData });
        setFriendSelectDialogOpen(true);
        return;
      }

      // Resolve usernames to friend_ids
      const friendMap = new Map(availableFriends.map((f) => [f.username, f.id]));
      const tracks: PlaylistTrackPayload[] = tracksData
        .map((t) => {
          const friendId = t.username ? friendMap.get(t.username) : undefined;
          if (!friendId) return null;
          return {
            ...t,
            friend_id: friendId,
          } as PlaylistTrackPayload;
        })
        .filter((t): t is PlaylistTrackPayload => t !== null);

      if (!tracks.length) {
        notify({ title: "Could not resolve any tracks to friends", type: "error" });
        return;
      }

      // Import directly
      await importPlaylist(name, tracks);
      notify({ title: `Imported '${name}'`, type: "success" });
      fetchPlaylists();

      analytics.track("playlist_imported", {
        track_count: tracks.length,
        import_format: "json",
      });
    } catch (err) {
      console.error("Import error:", err);
      notify({ title: "Error importing playlist", type: "error" });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  // Handler for friend selection confirmation
  const handleFriendSelectConfirm = async () => {
    if (!pendingImport || !selectedFriendId) return;

    try {
      const tracks = pendingImport.tracks.map((t) => ({
        ...t,
        friend_id: selectedFriendId,
      }));

      await importPlaylist(pendingImport.name, tracks);
      notify({ title: `Imported '${pendingImport.name}'`, type: "success" });
      fetchPlaylists();

      analytics.track("playlist_imported", {
        track_count: tracks.length,
        import_format: "json",
      });
    } catch {
      notify({ title: "Error importing playlist", type: "error" });
    } finally {
      setFriendSelectDialogOpen(false);
      setPendingImport(null);
      setSelectedFriendId(null);
    }
  };

  return (
    <Box minW="240px">
      <PageHeader list>
        <PageHeader.Title
          meta={
            playlistsLoading || loadingPlaylists
              ? undefined
              : `${filtered.length.toLocaleString()} ${filtered.length === 1 ? "playlist" : "playlists"}`
          }
        >
          Playlists
        </PageHeader.Title>
        <PageHeader.Actions
          search
          desktop={<HeaderMenu label="Playlists actions" entries={menuEntries} />}
          phone={<HeaderMenu label="Playlists actions" entries={menuEntries} placement="phone" />}
        />
      </PageHeader>
      <FilterChips
        chips={chips}
        onToggle={removeChip}
        onClearAll={
          chips.length > 0
            ? () => {
                setFilter("");
                setOwnerChoice("all");
              }
            : undefined
        }
      />

      {playlistsLoading ? (
        <SimpleGrid columns={showList ? 1 : PLAYLIST_GRID_COLUMNS} gap={3}>
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} height="72px" borderRadius="md" />
          ))}
        </SimpleGrid>
      ) : playlists.length === 0 && !loadingPlaylists ? (
        <EmptyState.Root size={"sm"}>
          <EmptyState.Content>
            <EmptyState.Indicator>
              <FiHeadphones />
            </EmptyState.Indicator>
            <VStack textAlign="center">
              <EmptyState.Title>No saved playlists</EmptyState.Title>
              <EmptyState.Description>
                Save your playlists to access them here.
              </EmptyState.Description>
              <HStack>
                <Button size="xs" onClick={openImport}>
                  Import JSON
                </Button>
              </HStack>
            </VStack>
          </EmptyState.Content>
        </EmptyState.Root>
      ) : filtered.length === 0 ? (
        <Text fontSize="sm" color="fg.muted" px={2} py={1}>
          {/* With no playlists at all the empty state shows instead, so only the
              owner filter can empty the list without a query. */}
          {filter.trim() ? `No playlists match "${filter}"` : "No playlists here yet"}
        </Text>
      ) : showTable ? (
        <PlaylistTable groups={groups} loadingId={loadingId} getActions={playlistActions} />
      ) : showList ? (
        <PlaylistPhoneList groups={groups} loadingId={loadingId} getActions={playlistActions} />
      ) : (
        groups.map((group) => (
          <Box as="section" key={group.key} aria-label={group.label} mb={5}>
            <PlaylistMonthDivider group={group} />
            <PlaylistMonthGrid>
              {group.playlists.map((pl, index) => {
                const day = playlistDayParts(pl);
                return (
                  <TimelineRow
                    key={pl.id}
                    day={day}
                    isFirst={index === 0}
                    isLast={index === group.playlists.length - 1}
                  >
                    <PlaylistListItem
                      playlist={pl}
                      dayLabel={day ? `${day.weekday} ${day.day}` : undefined}
                      isLoading={pl.id === loadingId}
                      {...playlistActions(pl)}
                    />
                  </TimelineRow>
                );
              })}
            </PlaylistMonthGrid>
          </Box>
        ))
      )}
      <ConfirmDialog
        open={deleteDialogState.open}
        onOpenChange={(open) => {
          if (!open) setDeleteDialogState({ open: false, playlistId: null });
        }}
        title="Delete playlist"
        body="Delete this playlist? This can't be undone."
        confirmLabel="Delete playlist"
        pending={deletePending}
        onConfirm={async () => {
          if (deleteDialogState.playlistId == null) return;
          try {
            await deletePlaylist(deleteDialogState.playlistId);
          } catch (err) {
            notify({ title: "Failed to delete playlist.", type: "error" });
            throw err;
          }
          notify({ title: "Playlist deleted.", type: "success" });
          fetchPlaylists();
        }}
      />
      <input
        type="file"
        accept="application/json"
        ref={fileInputRef}
        style={{ display: "none" }}
        onChange={handleImportJson}
      />
      <Toaster />
      <FriendSelectDialog
        open={friendSelectDialogOpen}
        selectedFriendId={selectedFriendId}
        setSelectedFriendId={setSelectedFriendId}
        trackCount={pendingImport?.tracks.length}
        onConfirm={handleFriendSelectConfirm}
        onCancel={() => {
          setFriendSelectDialogOpen(false);
          setPendingImport(null);
          setSelectedFriendId(null);
        }}
      />
    </Box>
  );
}
