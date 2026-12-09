"use client";

import React from "react";
import { Box, HStack, Stack, Text } from "@chakra-ui/react";
import { useDisplayTimeZone } from "@/providers/DisplayTimeZoneProvider";
import { formatClockTime, formatTrackLine, type SpinPlay } from "./spinSummary";
import {
  RowContent,
  RowOverlayButton,
  SpinAlbumLink,
  SpinArt,
  SpinArtistLink,
  SpinCoverLink,
  SpinMediumChip,
  SpinTrackTitleLink,
} from "./listeningLogParts";

export type SpinRowSelection = {
  /** The selected play's key, if any. */
  selectedKey?: string | null;
  /** Opens a play's detail. */
  onSelect?: (play: SpinPlay) => void;
};

type Props = SpinRowSelection & {
  play: SpinPlay;
  /** Inside an expanded record group: one line, no art, artist or chip. */
  compact?: boolean;
};

/** One spin in the listening log: `pos · title`, artist · record, the medium and the time. */
export default function SpinTrackRow({ play, compact = false, selectedKey, onSelect }: Props) {
  const timeZone = useDisplayTimeZone();
  const label = formatTrackLine(play);
  const time = formatClockTime(play.playedAt, timeZone);
  const selected = selectedKey === play.key;
  const target = { releaseId: play.releaseId, friendId: play.friendId, inLibrary: play.inLibrary };
  const subText = [play.artist, play.record].filter(Boolean).join(" · ");

  // A 2px outline is always drawn, so selecting a row doesn't shift its content. The row is a
  // container; selecting it is a sibling overlay button, so links can sit above it (#1422).
  const rowProps = {
    position: "relative" as const,
    w: "full",
    minW: 0,
    borderWidth: "outline",
    borderRadius: "md",
    borderColor: selected ? "border.ink" : "transparent",
    bg: selected ? "bg.subtle" : undefined,
    _hover: { bg: selected ? "bg.subtle" : "bg.muted" },
  };
  const overlay = (name: string) => (
    <RowOverlayButton
      type="button"
      aria-label={name}
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect?.(play)}
    />
  );

  if (compact) {
    return (
      <Box {...rowProps} minH="44px">
        {overlay(label)}
        <RowContent display="flex" alignItems="center" minH="44px" gap={3} px={3}>
          <Text
            flex="1"
            minW={0}
            fontSize="sm"
            fontWeight={selected ? "semibold" : undefined}
            truncate
            title={label}
          >
            {label}
          </Text>
          <Text
            w={{ md: "64px" }}
            textAlign="right"
            fontFamily="mono"
            fontSize={{ base: "11px", md: "xs" }}
            color="fg.muted"
          >
            {time}
          </Text>
        </RowContent>
      </Box>
    );
  }

  return (
    <Box {...rowProps} minH={{ base: "72px", md: "auto" }}>
      {overlay([label, subText].filter(Boolean).join(", "))}
      <RowContent
        display="flex"
        alignItems="center"
        minH={{ base: "72px", md: "auto" }}
        gap={{ base: 3, md: 3.5 }}
        py={{ base: 2, md: 2.5 }}
        pl={3}
        pr={3}
      >
        <SpinCoverLink target={target}>
          <SpinArt src={play.thumbnail} />
        </SpinCoverLink>
        <Stack gap={{ base: "3px", md: "2px" }} flex="1" minW={0}>
          <Text fontSize="15px" lineHeight="20px" fontWeight="semibold" truncate title={label}>
            {play.position ? `${play.position} · ` : ""}
            <SpinTrackTitleLink trackId={play.trackId} friendId={play.friendId} title={play.title}>
              {play.title}
            </SpinTrackTitleLink>
          </Text>
          {subText && (
            <Text fontSize="13px" lineHeight="18px" color="fg.muted" truncate title={subText}>
              {play.artist && (
                <SpinArtistLink target={target} artist={play.artist} credits={play.credits} />
              )}
              {play.artist && play.record ? " · " : ""}
              {play.record && <SpinAlbumLink target={target}>{play.record}</SpinAlbumLink>}
            </Text>
          )}
          <HStack gap={2} display={{ base: "flex", md: "none" }}>
            <SpinMediumChip medium={play.medium} />
            <Text fontFamily="mono" fontSize="11px" color="fg.muted">
              {time}
            </Text>
          </HStack>
        </Stack>
        <HStack gap={3.5} display={{ base: "none", md: "flex" }} flexShrink={0}>
          <SpinMediumChip medium={play.medium} />
          <Text w="64px" textAlign="right" fontFamily="mono" fontSize="xs" color="fg.muted">
            {time}
          </Text>
        </HStack>
      </RowContent>
    </Box>
  );
}
