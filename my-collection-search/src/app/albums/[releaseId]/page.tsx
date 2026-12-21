"use client";

import { usePaletteScope } from "@/providers/CommandPaletteProvider";

import React, { Suspense } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Box, Flex, Spinner, Text, useBreakpointValue } from "@chakra-ui/react";

import { useAlbumDetailQuery, useUpdateAlbumMutation } from "@/hooks/useAlbumsQuery";
import { useAlbum, useAlbumHydrated } from "@/hooks/useAlbum";
import { useTracksByRelease, useTracksByReleaseHydrated } from "@/hooks/useTrack";
import { ALBUM_SPINS_PAGE, useAlbumSpins } from "@/hooks/useAlbumSpins";
import { useAddToPlaylistDialog } from "@/hooks/useAddToPlaylistDialog";
import PageHeader from "@/components/layout/PageHeader";
import AlbumHeader from "@/components/album-detail/AlbumHeader";
import AlbumTracklist from "@/components/album-detail/AlbumTracklist";
import AboutThisRecord from "@/components/album-detail/AboutThisRecord";
import AboutTheAlbum from "@/components/album-detail/AboutTheAlbum";
import AlbumExtractedFacts from "@/components/album-detail/AlbumExtractedFacts";
import YourCopy from "@/components/album-detail/YourCopy";
import WhereToBuy from "@/components/album-detail/WhereToBuy";
import WantlistActions, { useWantlistRemove } from "@/components/album-detail/WantlistActions";
import AlbumActionsMenu from "@/components/AlbumActionsMenu";
import { artistPageHref, soleArtistSlug } from "@/components/ArtistLink";
import AlbumPromotionNotice from "@/components/album-promotion/AlbumPromotionNotice";
import { useAlbumYourCopyQuery } from "@/hooks/useAlbumYourCopyQuery";
import AlbumSpinPanel from "@/components/spins/AlbumSpinPanel";
import AlbumRecordCarePanel from "@/components/records/AlbumRecordCarePanel";
import TrackActionsMenu from "@/components/TrackActionsMenu";
import { usePlaybackPlayer } from "@/providers/PlaybackTargetProvider";
import PageContainer from "@/components/layout/PageContainer";
import { compareTrackPositions } from "@/lib/albumTrackPosition";
import { summarizeSides, summarizeSpinStats } from "@/lib/albumStats";
import { albumMeta } from "@/lib/entityMeta";
import { useAlbumActions } from "@/hooks/useAlbumActions";
import type { Album } from "@/types/track";
import { displayYear } from "@/lib/albumYear";

function AlbumDetailContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();

  const releaseId = params.releaseId as string;
  const friendId = parseInt(searchParams.get("friend_id") || "0");

  const { error } = useAlbumDetailQuery(releaseId, friendId);
  const albumFromStore = useAlbum(releaseId, friendId);
  const albumHydrated = useAlbumHydrated(releaseId, friendId);
  const tracksHydrated = useTracksByReleaseHydrated(releaseId, friendId);
  const tracksFromStore = useTracksByRelease(releaseId, friendId);
  const updateMutation = useUpdateAlbumMutation();
  const { replacePlaylist } = usePlaybackPlayer();

  const [rating, setRating] = React.useState(0);

  const isMobile = useBreakpointValue({ base: true, md: false }) ?? true;
  const { openForTracks, playlistDialog, nameDialog } = useAddToPlaylistDialog();
  const spinsQuery = useAlbumSpins(releaseId, friendId);
  const album = React.useMemo(
    () =>
      albumFromStore ??
      ({
        release_id: releaseId,
        friend_id: friendId,
        title: "",
        artist: "",
        track_count: 0,
      } as Album),
    [albumFromStore, friendId, releaseId],
  );
  const tracks = React.useMemo(() => {
    return [...tracksFromStore].sort((a, b) => compareTrackPositions(a.position, b.position));
  }, [tracksFromStore]);
  const sides = React.useMemo(() => summarizeSides(tracks), [tracks]);
  const yourCopy = useAlbumYourCopyQuery(releaseId, friendId);
  // The header's count is the true total once "Your copy" has it, not a page of eight.
  const spinStats = React.useMemo(
    () =>
      yourCopy.data
        ? { count: yourCopy.data.spin_count, capped: false, lastPlayedAt: null }
        : spinsQuery.data
          ? summarizeSpinStats(spinsQuery.spins, ALBUM_SPINS_PAGE)
          : null,
    [yourCopy.data, spinsQuery.data, spinsQuery.spins],
  );

  React.useEffect(() => {
    if (album) {
      setRating(album.album_rating || 0);
    }
  }, [album]);

  const handleRate = (value: number) => {
    setRating(value);
    updateMutation.mutate({
      release_id: album.release_id,
      friend_id: album.friend_id,
      album_rating: value,
    });
  };

  const albumArtwork =
    album.audio_file_album_art_url ||
    tracks.find((t) => t.audio_file_album_art_url)?.audio_file_album_art_url ||
    album.album_thumbnail;

  const albumActions = useAlbumActions({
    album,
    tracks,
    tracksLoaded: true,
    prominent: isMobile,
    coverUrl: albumArtwork ?? undefined,
    catalogue: ["Album", album.library_identifier].filter(Boolean).join(" · "),
    subtitle: [album.artist, album.label, displayYear(album)].filter(Boolean).join(" · "),
    editAlbumHref: `/albums/${releaseId}/edit?friend_id=${friendId}`,
    onDeleted: () => router.push("/albums"),
  });
  const wantlistRemove = useWantlistRemove({
    releaseId,
    friendId,
    ownership: album.ownership,
  });
  const artistSlug = soleArtistSlug(album.artist, album.artists);
  const menu = (
    <AlbumActionsMenu
      {...albumActions.menuProps}
      onRemoveFromWantlist={wantlistRemove.onRemoveFromWantlist}
    />
  );
  usePaletteScope({
    id: "album",
    label: "Album",
    actions:
      albumFromStore && albumHydrated && tracksHydrated && !error
        ? [
            ...(albumActions.menuProps.onPlayAlbum
              ? [
                  {
                    id: "play_album" as const,
                    label: "Play album",
                    onSelect: albumActions.menuProps.onPlayAlbum,
                  },
                ]
              : []),
            ...(albumActions.menuProps.onAddToQueue
              ? [
                  {
                    id: "queue_album" as const,
                    label: "Queue album",
                    onSelect: albumActions.menuProps.onAddToQueue,
                  },
                ]
              : []),
          ]
        : [],
  });

  if (!friendId) {
    return (
      <PageContainer py={8}>
        <Text color="fg.error">Error: friend_id parameter is required</Text>
      </PageContainer>
    );
  }

  if ((!albumHydrated || !tracksHydrated) && !error) {
    return (
      <PageContainer py={8}>
        <Flex justify="center" align="center" minH="400px">
          <Spinner size="xl" />
        </Flex>
      </PageContainer>
    );
  }

  if (error || !albumFromStore) {
    return (
      <PageContainer py={8}>
        <Text color="fg.error">
          Error loading album: {error instanceof Error ? error.message : "Unknown error"}
        </Text>
      </PageContainer>
    );
  }

  return (
    <PageContainer mb="100px">
      <PageHeader>
        <PageHeader.Context
          // Phones go back to the list; the artist crumb is for the desktop trail.
          crumbs={[
            { label: "Albums", href: "/albums" },
            ...(isMobile
              ? []
              : [
                  {
                    label: album.artist,
                    // One linkable credit goes to the artist page; several, or only
                    // placeholders (Various), stay plain text rather than a search.
                    href: artistSlug ? artistPageHref(artistSlug) : undefined,
                  },
                ]),
            { label: album.title },
          ]}
        />
        <PageHeader.Title
          phoneTitle="Album"
          metaOnPhone={false}
          meta={albumMeta({
            identifier: album.library_identifier || album.catalog_number,
            trackCount: tracks.length || album.track_count || 0,
            totalSeconds: sides.reduce((sum, side) => sum + side.seconds, 0),
          })}
        >
          {album.title}
        </PageHeader.Title>
        {/* The menu sits in the header at both widths, not in the card. */}
        <PageHeader.Actions
          phone={isMobile ? menu : undefined}
          desktop={isMobile ? undefined : menu}
        />
      </PageHeader>

      {/* A pending promotion naming this album, as wanted or bought (#1387). */}
      <Box
        mb={{ base: 6, md: 8 }}
        pr="var(--gn-shadow-room)"
        pb="var(--gn-shadow-room)"
        _empty={{ display: "none" }}
      >
        <AlbumPromotionNotice friendId={friendId} releaseId={releaseId} />
      </Box>

      {/* Add to the Discogs wantlist (#1416); owner profile only. Remove is in the ⋮ menu. */}
      <Box
        mb={{ base: 6, md: 8 }}
        pr="var(--gn-shadow-room)"
        pb="var(--gn-shadow-room)"
        _empty={{ display: "none" }}
      >
        <WantlistActions releaseId={releaseId} friendId={friendId} ownership={album.ownership} />
      </Box>

      <Box mb={{ base: 8, md: 10 }} pr="var(--gn-shadow-room)" pb="var(--gn-shadow-room)">
        <AlbumHeader
          album={album}
          tracks={tracks}
          sides={sides}
          spins={spinStats}
          artworkSrc={albumArtwork}
          rating={rating}
          onRate={handleRate}
          onPlay={albumActions.menuProps.onPlayAlbum}
          onAddToPlaylist={() => openForTracks(tracks, album.title)}
          onChangeArtwork={() => albumActions.menuProps.onChangeArtwork?.()}
          isMobile={isMobile}
        />
      </Box>

      <Box mb={{ base: 8, md: 10 }} pr="var(--gn-shadow-room)" pb="var(--gn-shadow-room)">
        <AlbumTracklist
          sides={sides}
          albumArtist={album.artist}
          isMobile={isMobile}
          onPlayTrack={(track) => replacePlaylist([track], { autoplay: true, startIndex: 0 })}
          onPlaySide={(side) => replacePlaylist(side.tracks, { autoplay: true, startIndex: 0 })}
          renderActions={(track) => <TrackActionsMenu track={track} />}
        />
      </Box>

      {/* Open-data context (#1371); renders nothing until the album has some. */}
      <Box
        mb={{ base: 8, md: 10 }}
        pr="var(--gn-shadow-room)"
        pb="var(--gn-shadow-room)"
        _empty={{ display: "none" }}
      >
        <AboutTheAlbum releaseId={releaseId} friendId={friendId} />
      </Box>

      {/* Discogs prices for a wanted album (#1396); nothing for any other ownership. */}
      <Box
        mb={{ base: 8, md: 10 }}
        pr="var(--gn-shadow-room)"
        pb="var(--gn-shadow-room)"
        _empty={{ display: "none" }}
      >
        <WhereToBuy
          releaseId={releaseId}
          friendId={friendId}
          wanted={album.ownership === "wanted"}
        />
      </Box>

      {/* Local-model facts (#1334), each citing its passage; nothing until extracted. */}
      <Box
        mb={{ base: 8, md: 10 }}
        pr="var(--gn-shadow-room)"
        pb="var(--gn-shadow-room)"
        _empty={{ display: "none" }}
      >
        <AlbumExtractedFacts releaseId={releaseId} friendId={friendId} />
      </Box>

      {/* Renders nothing for a release with no credits, notes or companies. */}
      <Box
        mb={{ base: 8, md: 10 }}
        pr="var(--gn-shadow-room)"
        pb="var(--gn-shadow-room)"
        _empty={{ display: "none" }}
      >
        <AboutThisRecord releaseId={releaseId} friendId={friendId} />
      </Box>

      {/* Renders nothing for a record with no history. */}
      <Box
        mb={{ base: 8, md: 10 }}
        pr="var(--gn-shadow-room)"
        pb="var(--gn-shadow-room)"
        _empty={{ display: "none" }}
      >
        <YourCopy releaseId={releaseId} friendId={friendId} />
      </Box>

      <Box
        display="grid"
        gap={{ base: 8, md: 8 }}
        pr="var(--gn-shadow-room)"
        pb="var(--gn-shadow-room)"
        css={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 480px), 1fr))" }}
      >
        <AlbumSpinPanel releaseId={releaseId} friendId={friendId} />
        {(album.ownership ?? "owned") === "owned" && (
          <AlbumRecordCarePanel
            releaseId={releaseId}
            friendId={friendId}
            albumTitle={album.title}
          />
        )}
      </Box>

      {playlistDialog}
      {nameDialog}
      {albumActions.dialogs}
      {wantlistRemove.dialog}
    </PageContainer>
  );
}

export default function AlbumDetailPage() {
  return (
    <Suspense
      fallback={
        <PageContainer py={8}>
          <Flex justify="center" align="center" minH="400px">
            <Spinner size="xl" />
          </Flex>
        </PageContainer>
      }
    >
      <AlbumDetailContent />
    </Suspense>
  );
}
