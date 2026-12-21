"use client";

import { artworkOf } from "@/components/player/trackMeta";
import Cover from "@/components/Cover";
import React, { useState } from "react";
import NextLink from "next/link";
import { Box, Flex, Table, Text, Link, useBreakpointValue } from "@chakra-ui/react";
import { CategoryTag, MetaTag, StatusTag, type TagSize } from "@/components/ui/RoleTags";
import OverflowTags from "@/components/ui/OverflowTags";
import { OwnershipTag } from "@/components/OwnershipTag";
import { MarketTags, marketTagItems } from "@/components/MarketTags";
import { Album } from "@/types/track";
import { useUpdateAlbumMutation } from "@/hooks/useAlbumsQuery";
import { useAlbum } from "@/hooks/useAlbum";
import { useAlbumActions } from "@/hooks/useAlbumActions";
import { discogsGenreBadges } from "@/lib/genres/links";
import { useGenreLookup } from "@/hooks/useGenreTaxonomyQuery";
import GenreBadge, {
  FittedGenreList,
  FittedTagList,
  GENRE_NOUN,
  type FittedTag,
} from "@/components/GenreBadge";
import ArtistLink from "@/components/ArtistLink";
import {
  RatingStars,
  TRACK_CARD_COVER_SIZE,
  TRACK_CARD_META_LINE_H,
  TRACK_CARD_MIN_H,
  TRACK_CARD_TAG_LINE_H,
  TRACK_ROW_HEIGHT,
  LIST_ROW_COVER_SIZE,
} from "@/components/TrackResult";
import { displayYear as originalOrPressingYear, yearWithPressing } from "@/lib/albumYear";

/**
 * The Missing checks that show as a tag on a result while their filter is on:
 * what the list was narrowed to is visible on every row and card.
 */
export const ALBUM_MISSING_TAGS = {
  missing_library_identifier: { label: "No identifier", tone: "missing" },
  missing_local_cover_art_url: { label: "No local cover", tone: "missing" },
  missing_audio: { label: "No audio", tone: "analysis" },
} as const;
export type AlbumMissingKey = keyof typeof ALBUM_MISSING_TAGS;

function missingTag(key: AlbumMissingKey, size: TagSize) {
  return (
    <StatusTag tone={ALBUM_MISSING_TAGS[key].tone} size={size} whiteSpace="nowrap" flexShrink={0}>
      {ALBUM_MISSING_TAGS[key].label}
    </StatusTag>
  );
}

/**
 * What an album row's Release column and a card's tag line carry besides
 * genres (#1419): ownership first, then the market badges, then the active
 * Missing checks, each with a plain copy to measure.
 */
export function albumStatusTags(
  album: Album,
  missingTags: AlbumMissingKey[],
  size: TagSize,
): FittedTag[] {
  const tags: FittedTag[] = [];
  if (album.ownership === "wanted" || album.ownership === "passed") {
    tags.push({
      key: "ownership",
      node: <OwnershipTag ownership={album.ownership} size={size} />,
      measure: <OwnershipTag ownership={album.ownership} size={size} data-testid={null} />,
    });
  }
  const shown = marketTagItems(album.market, album.on_bandcamp, size);
  const measured = marketTagItems(album.market, album.on_bandcamp, size, false);
  shown.forEach((item, index) =>
    tags.push({ key: item.key, node: item.element, measure: measured[index].element }),
  );
  missingTags.forEach((key) =>
    tags.push({
      key: `missing:${key}`,
      node: missingTag(key, size),
      measure: missingTag(key, size),
    }),
  );
  return tags;
}

const TAG_NOUN = ["tag", "tags"] as const;
/** "2 more genres" when only genres are hidden, else "3 more tags". */
const tagNoun = (hidden: FittedTag[]) =>
  hidden.every(({ key }) => key.startsWith("discogs-")) ? GENRE_NOUN : TAG_NOUN;

const ellipsis = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
} as const;

// Every row is TRACK_ROW_HEIGHT (#1419), the content centred: the same padding as a track row.
const cell = {
  py: 0,
  px: 4,
  h: `${TRACK_ROW_HEIGHT}px`,
  borderColor: "border",
  borderBottomWidth: "rule",
  verticalAlign: "middle",
} as const;
const revealRating = { "& .track-result-rating": { opacity: 1 } };

export type AlbumResultProps = {
  album?: Album;
  albumRef?: { release_id: string; friend_id: number };
  showEditFields?: boolean;
  /** "card": the album card (grids, scrollers); "row": the album table's row (the LIST view). */
  layout?: "card" | "row";
  /**
   * The card's size: "full" (default) for grids at every width, "compact" (a
   * vertical tile, one link) for horizontal scrollers only. Takes a responsive
   * value, e.g. `{ base: "compact", md: "full" }`. Ignored by `row`.
   */
  size?: AlbumCardSize | Partial<Record<AlbumCardBreakpoint, AlbumCardSize>>;
  /**
   * The caller's meta. Compact: replaces the default `year · format` line.
   * Full: its own line under the card's meta line (an artist page's "Appears on").
   */
  meta?: React.ReactNode;
  /** Active Missing filters, shown as tags. */
  missingTags?: AlbumMissingKey[];
};

export type AlbumCardSize = "full" | "compact";
type AlbumCardBreakpoint = "base" | "sm" | "md" | "lg" | "xl" | "2xl";

export default function AlbumResult({
  album,
  albumRef,
  layout = "card",
  size = "full",
  meta,
  missingTags = [],
}: AlbumResultProps) {
  const releaseId = albumRef?.release_id ?? album?.release_id ?? "";
  const friendId = albumRef?.friend_id ?? album?.friend_id ?? -1;
  const albumFromStore = useAlbum(releaseId, friendId);
  const resolvedAlbum: Album = React.useMemo(
    () =>
      albumFromStore ??
      album ??
      ({
        release_id: releaseId,
        friend_id: friendId,
        title: "",
        artist: "",
        track_count: 0,
      } as Album),
    [album, albumFromStore, friendId, releaseId],
  );

  const sizeValues = typeof size === "string" ? { base: size } : size;
  // A responsive value with no base is the full card below its first breakpoint.
  const resolvedSize: AlbumCardSize =
    useBreakpointValue({ base: "full", ...sizeValues }) === "compact" ? "compact" : "full";

  if (!albumFromStore && !album) return null;
  if (layout === "card" && resolvedSize === "compact") {
    return <CompactAlbumCard album={resolvedAlbum} meta={meta} />;
  }
  return (
    <FullAlbumResult
      resolvedAlbum={resolvedAlbum}
      layout={layout}
      meta={meta}
      missingTags={missingTags}
    />
  );
}

function FullAlbumResult({
  resolvedAlbum,
  layout,
  meta,
  missingTags,
}: {
  resolvedAlbum: Album;
  layout: "card" | "row";
  meta?: React.ReactNode;
  missingTags: AlbumMissingKey[];
}) {
  const artworkSrc = artworkOf(resolvedAlbum);
  // Phones keep the card's scrolling tag line; md+ fits it (#1419).
  // Phone until the breakpoint is known, as the first paint on a phone must be.
  const isPhone = useBreakpointValue({ base: true, md: false }) !== false;
  const [rating, setRating] = useState(resolvedAlbum?.album_rating || 0);

  const updateMutation = useUpdateAlbumMutation();
  const genreLookup = useGenreLookup();
  const albumActions = useAlbumActions({
    album: resolvedAlbum,
    editAlbumHref: `/albums/${resolvedAlbum.release_id}/edit?friend_id=${resolvedAlbum.friend_id}`,
    coverUrl: artworkSrc ?? undefined,
    catalogue: ["Album", resolvedAlbum.library_identifier].filter(Boolean).join(" · "),
  });
  // The original year, with the pressing when it differs (#1338): a card has no About line.
  const displayYear = yearWithPressing(resolvedAlbum);

  React.useEffect(() => {
    setRating(resolvedAlbum.album_rating || 0);
  }, [resolvedAlbum, resolvedAlbum.album_rating]);

  const displayGenres = discogsGenreBadges(
    resolvedAlbum.effective_genres ?? resolvedAlbum.genres,
    genreLookup,
  );
  const displayStyles = discogsGenreBadges(
    resolvedAlbum.effective_styles ?? resolvedAlbum.styles,
    genreLookup,
  );
  // Genres first, then styles. A label in both (Reggae as genre and as style)
  // shows once, as the genre; FUNK / SOUL, FUNK and SOUL stay three terms.
  const cardGenres = (() => {
    const seen = new Set(displayGenres.map(({ label }) => label.toLowerCase()));
    return [
      ...displayGenres.map((item) => ({ item, kind: "discogs-genre" as const })),
      ...displayStyles
        .filter(({ label }) => {
          const key = label.toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .map((item) => ({ item, kind: "discogs-style" as const })),
    ];
  })();
  const hasGenres = cardGenres.length > 0;
  const albumHref = `/albums/${resolvedAlbum.release_id}?friend_id=${resolvedAlbum.friend_id}`;
  const trackCount = resolvedAlbum.track_count;
  const tracksText = `${trackCount} track${trackCount !== 1 ? "s" : ""}`;

  const handleRatingChange = (value: number) => {
    setRating(value);
    updateMutation.mutate({
      release_id: resolvedAlbum.release_id,
      friend_id: resolvedAlbum.friend_id,
      album_rating: value,
    });
  };

  // A phone card shows the first two genres on one scrolling line; "+N" opens
  // the rest. From `md` the card's tag line is fitted like a list row's.
  const MAX_PHONE_GENRES = 2;
  const hiddenGenres = cardGenres.slice(MAX_PHONE_GENRES);
  const phoneGenreBadges = (
    <>
      {cardGenres.slice(0, MAX_PHONE_GENRES).map(({ item, kind }) => (
        <GenreBadge key={`${kind}:${item.label}`} item={item} kind={kind} size="xs" />
      ))}
      <OverflowTags
        items={hiddenGenres}
        itemKey={({ item, kind }) => `${kind}:${item.label}`}
        renderItem={({ item, kind }) => <GenreBadge item={item} kind={kind} size="xs" />}
        noun={GENRE_NOUN}
        size="xs"
      />
    </>
  );
  const genreTags = (size: TagSize): FittedTag[] =>
    cardGenres.map(({ item, kind }) => ({
      key: `${kind}:${item.label}`,
      node: <GenreBadge item={item} kind={kind} size={size} />,
      measure: (
        <CategoryTag size={size} flexShrink={0} unreconciled={!item.slug}>
          {item.label}
        </CategoryTag>
      ),
    }));

  const menu = (
    // The menu's button is sized by its own component; the phone gets a 44px target.
    <Flex
      alignItems="center"
      css={{
        "@media (max-width: 47.99em)": { "& button": { minWidth: "44px", minHeight: "44px" } },
      }}
    >
      {albumActions.menu}
      {albumActions.dialogs}
    </Flex>
  );

  const cover = (coverSize: string | Record<string, string>) => (
    <Cover src={artworkSrc} alt="" size={coverSize} />
  );

  const libraryId = resolvedAlbum.library_identifier ? (
    <Text
      as="span"
      fontFamily="data"
      fontVariantNumeric="tabular-nums"
      fontWeight="bold"
      letterSpacing="0.05em"
      color="accent.fg"
      whiteSpace="nowrap"
    >
      {resolvedAlbum.library_identifier}
    </Text>
  ) : null;

  if (layout === "row") {
    return (
      <Table.Row
        data-testid="album-row"
        h={`${TRACK_ROW_HEIGHT}px`}
        bg="transparent"
        _hover={{ bg: "bg.muted", ...revealRating }}
        _focusWithin={revealRating}
      >
        {/* The table is fixed-layout, so a long title ellipsizes in its column. */}
        <Table.Cell {...cell} overflow="hidden">
          <Flex align="center" gap={4} minW={0}>
            {cover(LIST_ROW_COVER_SIZE)}
            <Flex direction="column" gap="2px" minW={0}>
              <Link
                as={NextLink}
                href={albumHref}
                title={resolvedAlbum.title}
                fontSize="16px"
                lineHeight="22px"
                fontWeight="600"
                {...ellipsis}
                _hover={{ textDecoration: "underline" }}
              >
                {resolvedAlbum.title}
              </Link>
              <Text
                fontSize="14px"
                lineHeight="20px"
                fontWeight="500"
                title={resolvedAlbum.artist}
                {...ellipsis}
              >
                <ArtistLink
                  artist={resolvedAlbum.artist}
                  credits={resolvedAlbum.artists}
                  friendId={resolvedAlbum.friend_id}
                />
              </Text>
              <Text fontSize="13px" lineHeight="18px" color="fg.muted" {...ellipsis}>
                {[resolvedAlbum.label, displayYear].filter(Boolean).join(" · ")}
              </Text>
            </Flex>
          </Flex>
        </Table.Cell>
        {/* One line whatever the album carries: the ID, then ownership, market and
            missing tags fitted to the width, the rest behind "+N" (#1419). */}
        <Table.Cell {...cell} overflow="hidden">
          <Flex gap={1.5} align="center" flexWrap="nowrap" minW={0}>
            {resolvedAlbum.library_identifier && (
              <MetaTag variant="id" size="sm" whiteSpace="nowrap" flexShrink={0}>
                {resolvedAlbum.library_identifier}
              </MetaTag>
            )}
            <Box flex="1" minW={0}>
              <FittedTagList
                data-testid="album-row-tags"
                items={albumStatusTags(resolvedAlbum, missingTags, "sm")}
                noun={TAG_NOUN}
              />
            </Box>
          </Flex>
        </Table.Cell>
        <Table.Cell
          {...cell}
          fontFamily="label"
          fontSize="15px"
          fontWeight="600"
          fontVariantNumeric="tabular-nums"
        >
          {trackCount > 0 ? trackCount : ""}
        </Table.Cell>
        <Table.Cell {...cell} minW={0} overflow="hidden">
          <FittedGenreList data-testid="album-genres" items={cardGenres} />
        </Table.Cell>
        <Table.Cell {...cell}>
          <RatingStars value={rating} onChange={handleRatingChange} />
        </Table.Cell>
        <Table.Cell {...cell} pl={0} pr={3.5} textAlign="right">
          {menu}
        </Table.Cell>
      </Table.Row>
    );
  }

  // Full card: the shape of a track card (outline, shadow-md, mb 14px for stacking).
  return (
    <Flex
      data-testid="album-card"
      data-size="full"
      position="relative"
      borderWidth="outline"
      borderRadius="md"
      borderColor="border.ink"
      boxShadow="md"
      p={3}
      gap={3}
      mb="14px"
      width="100%"
      minW={0}
      // The track card's height at each width (#1419): same cover, same lines.
      minH={TRACK_CARD_MIN_H}
      _hover={{ bg: "bg.muted", ...revealRating }}
      _focusWithin={revealRating}
    >
      <Box alignSelf="start" flexShrink={0}>
        {cover(TRACK_CARD_COVER_SIZE)}
      </Box>

      <Flex direction="column" flex={1} minW={0} pr={{ base: "36px", md: "40px" }}>
        <Link
          as={NextLink}
          href={albumHref}
          title={resolvedAlbum.title}
          fontSize={{ base: "16px", md: "20px" }}
          lineHeight={{ base: "22px", md: "28px" }}
          fontWeight="600"
          {...ellipsis}
          _hover={{ textDecoration: "underline" }}
        >
          {resolvedAlbum.title}
        </Link>
        {/* Desktop stacks artist and label; a phone has one `Artist · Label` line, as a track card does. */}
        <Text
          fontSize={{ base: "14px", md: "16px" }}
          lineHeight={{ base: "20px", md: "24px" }}
          fontWeight="500"
          title={resolvedAlbum.artist}
          {...ellipsis}
        >
          <ArtistLink
            artist={resolvedAlbum.artist}
            credits={resolvedAlbum.artists}
            friendId={resolvedAlbum.friend_id}
          />
          {resolvedAlbum.label && (
            <Text
              as="span"
              display={{ base: "inline", md: "none" }}
              color="fg.muted"
              fontWeight="400"
            >
              {` · ${resolvedAlbum.label}`}
            </Text>
          )}
        </Text>
        <Text
          display={{ base: "none", md: "block" }}
          fontSize="14px"
          lineHeight="20px"
          color="fg.muted"
          {...ellipsis}
        >
          {resolvedAlbum.label}
          {resolvedAlbum.country && ` · ${resolvedAlbum.country}`}
          {displayYear && ` (${displayYear})`}
        </Text>

        {/* One plain line, as on a track card: the year on phones, the ID, tracks, catalogue. */}
        <Flex
          data-testid="album-card-meta"
          alignItems="center"
          columnGap={2}
          rowGap={1}
          // One line: what doesn't fit wraps out of sight whole, never cut.
          flexWrap="wrap"
          overflow="hidden"
          mt={{ base: "6px", md: 2 }}
          h={TRACK_CARD_META_LINE_H}
          fontFamily="data"
          fontVariantNumeric="tabular-nums"
          fontSize="xs"
          lineHeight="16px"
          color="fg.muted"
          whiteSpace="nowrap"
        >
          {displayYear && (
            <Text as="span" display={{ base: "inline", md: "none" }}>
              {displayYear}
            </Text>
          )}
          {libraryId}
          {trackCount > 0 && <Text as="span">{tracksText}</Text>}
          {resolvedAlbum.catalog_number && (
            <Text as="span" display={{ base: "none", md: "inline" }}>
              Cat {resolvedAlbum.catalog_number}
            </Text>
          )}
        </Flex>

        {/* One fixed-height tag line (#1419): ownership, market and missing tags, then
            genres. From md it is fitted with "+N"; a phone keeps one scrolling line. */}
        <Flex alignItems="center" gap={2} mt={2} h={TRACK_CARD_TAG_LINE_H} minW={0}>
          {isPhone ? (
            <Flex
              data-testid="album-genres"
              aria-label={hasGenres ? "Genres" : undefined}
              flex="1"
              minW={0}
              gap={1.5}
              alignItems="center"
              flexWrap="nowrap"
              overflowX="auto"
              mr="-36px"
              css={{
                scrollbarWidth: "none",
                "&::-webkit-scrollbar": { display: "none" },
                "& > *": { flexShrink: 0 },
              }}
            >
              {albumStatusTags(resolvedAlbum, missingTags, "xs").map(({ key, node }) => (
                <React.Fragment key={key}>{node}</React.Fragment>
              ))}
              {phoneGenreBadges}
            </Flex>
          ) : (
            <>
              <Box flex="1" minW={0}>
                <FittedTagList
                  data-testid="album-genres"
                  items={[...albumStatusTags(resolvedAlbum, missingTags, "sm"), ...genreTags("sm")]}
                  noun={tagNoun}
                />
              </Box>
              <Box flexShrink={0} ml="auto">
                <RatingStars value={rating} onChange={handleRatingChange} />
              </Box>
            </>
          )}
        </Flex>
        {meta !== undefined && (
          <Flex data-testid="album-card-extra" mt={2} minW={0} gap={1.5} flexWrap="wrap">
            {meta}
          </Flex>
        )}
      </Flex>

      <Box position="absolute" top={{ base: "4px", md: 2 }} right={{ base: "4px", md: 2 }}>
        {menu}
      </Box>
    </Flex>
  );
}

/** The compact card: a vertical tile for horizontal scrollers. The whole tile is
 * one link, so nothing inside it is a link and the tile is the 44px target. It
 * carries no menu or rating, so it needs none of the full card's action hooks. */
function CompactAlbumCard({ album, meta }: { album: Album; meta?: React.ReactNode }) {
  const albumHref = `/albums/${album.release_id}?friend_id=${album.friend_id}`;
  // One short line: the original year alone (#1338).
  const defaultMeta = [originalOrPressingYear(album), album.format].filter(Boolean).join(" · ");
  return (
    <Link
      asChild
      data-testid="album-card"
      data-size="compact"
      display="flex"
      flexDirection="column"
      alignItems="stretch"
      width="100%"
      height="100%"
      minW={0}
      overflow="clip"
      borderWidth="outline"
      borderRadius="md"
      borderColor="border.ink"
      boxShadow="md"
      color="fg"
      textDecoration="none"
      _hover={{ textDecoration: "none", bg: "bg.muted" }}
    >
      <NextLink href={albumHref} aria-label={`Open ${album.title}`}>
        <Box mx="-2px" mt="-2px">
          <Cover src={artworkOf(album)} alt="" size="100%" fill />
        </Box>
        <Flex as="span" direction="column" gap="2px" p="8px" minW={0}>
          <Text
            as="span"
            fontSize="14px"
            lineHeight="18px"
            fontWeight="600"
            {...ellipsis}
            title={album.title}
          >
            {album.title}
          </Text>
          <Text
            as="span"
            fontSize="12px"
            lineHeight="16px"
            fontWeight="500"
            {...ellipsis}
            title={album.artist}
          >
            {album.artist}
          </Text>
          {album.ownership && album.ownership !== "owned" && (
            <Flex as="span" mt="4px" gap="4px" flexWrap="wrap">
              <OwnershipTag ownership={album.ownership} size="xs" />
              <MarketTags market={album.market} onBandcamp={album.on_bandcamp} size="xs" />
            </Flex>
          )}
          {meta !== undefined ? (
            <Flex as="span" data-testid="album-card-meta" mt="6px" align="center" gap="4px">
              {meta}
            </Flex>
          ) : (
            defaultMeta && (
              <Text
                as="span"
                data-testid="album-card-meta"
                fontFamily="mono"
                fontSize="10px"
                lineHeight="14px"
                mt="4px"
                color="fg.muted"
                {...ellipsis}
              >
                {defaultMeta}
              </Text>
            )
          )}
        </Flex>
      </NextLink>
    </Link>
  );
}
