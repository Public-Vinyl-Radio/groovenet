"use client";

import Cover from "@/components/Cover";
import React from "react";
import { Box, chakra, type BoxProps } from "@chakra-ui/react";
import AlbumLink from "@/components/AlbumLink";
import ArtistLink from "@/components/ArtistLink";
import { TrackCoverLink, TrackTitleLink } from "@/components/TrackIdentity";
import type { ArtistCreditRef } from "@/api-contract/schemas";
import { SourceTag } from "@/components/ui/RoleTags";
import type { ListeningSessionMedium } from "./spinSummary";

/** "6 SPINS", "1 RECORD". */
export function countLabel(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "S"}`;
}

export function mediumLabel(medium: ListeningSessionMedium): string {
  return medium.toUpperCase();
}

/** Vinyl is an ink-filled source tag and Digital an outlined one, so they differ without colour. */
export function SpinMediumChip({ medium }: { medium: "vinyl" | "digital" }) {
  return (
    <SourceTag size="xs" stroke={medium === "vinyl" ? "fill" : "solid"} flexShrink={0}>
      {medium === "vinyl" ? "Vinyl" : "Digital"}
    </SourceTag>
  );
}

type SpinArtProps = {
  src: string | null;
  /** A record group: the art carries a shadow, like a stack of sleeves. */
  stacked?: boolean;
  /** Overrides the row size, 48px on phones and 52px above. */
  boxSize?: BoxProps["boxSize"];
  /** On an ink strip: the outline takes the ground colour. */
  inverse?: boolean;
};

/** Shared cover treatment for a listening-log record group. */
export function SpinArt({ src, stacked = false, boxSize, inverse = false }: SpinArtProps) {
  return (
    <Cover
      src={src}
      alt=""
      size={boxSize ?? { base: "48px", md: "52px" }}
      stacked={stacked}
      inverse={inverse}
      aria-hidden="true"
    />
  );
}

/**
 * The row's own action (expand a record, select a spin), as a sibling button
 * that covers the row (#1422). Links sit above it, never inside it, so a row
 * can hold both without nesting a link in a button. It comes first in the DOM,
 * so the keyboard reaches the row action, then the links.
 */
export const RowOverlayButton = chakra("button", {
  base: {
    position: "absolute",
    inset: 0,
    w: "full",
    h: "full",
    cursor: "pointer",
    textAlign: "left",
    bg: "transparent",
  },
});

/**
 * A row's visible content, laid over the overlay button. It lets clicks on bare
 * space fall through to the button; a link inside opts back in with `SpinLinkSpan`.
 */
export function RowContent({ children, ...props }: BoxProps) {
  return (
    <Box position="relative" pointerEvents="none" {...props}>
      {children}
    </Box>
  );
}

/** Lifts an inline link above the overlay button and makes it clickable again. */
export function SpinLinkSpan({ children }: { children: React.ReactNode }) {
  return (
    <Box as="span" position="relative" zIndex={1} pointerEvents="auto">
      {children}
    </Box>
  );
}

type SpinTarget = {
  releaseId: string;
  friendId: number;
  /** False once the album is gone: names stay plain text. */
  inLibrary: boolean;
};

/** The cover as a second way to the album: one tab stop, so it is hidden from the keyboard. */
export function SpinCoverLink({
  target,
  children,
}: {
  target: SpinTarget;
  children: React.ReactNode;
}) {
  if (!target.inLibrary || !target.releaseId) return <>{children}</>;
  return (
    <Box position="relative" zIndex={1} pointerEvents="auto" flexShrink={0}>
      <TrackCoverLink
        track={{
          track_id: "",
          title: "",
          artist: "",
          album: "",
          release_id: target.releaseId,
          friend_id: target.friendId,
        }}
      >
        {children}
      </TrackCoverLink>
    </Box>
  );
}

/** A record title that opens its album page; plain text without a release. */
export function SpinAlbumLink({ target, children }: { target: SpinTarget; children: string }) {
  if (!target.inLibrary || !target.releaseId) return <>{children}</>;
  return (
    <SpinLinkSpan>
      <AlbumLink releaseId={target.releaseId} friendId={target.friendId} stopPropagation>
        {children}
      </AlbumLink>
    </SpinLinkSpan>
  );
}

/** An artist line whose names open their pages; plain text once the album is gone. */
export function SpinArtistLink({
  target,
  artist,
  credits,
}: {
  target: SpinTarget;
  artist: string;
  credits?: ArtistCreditRef[];
}) {
  if (!target.inLibrary || !target.releaseId) return <>{artist}</>;
  return (
    <SpinLinkSpan>
      <ArtistLink artist={artist} credits={credits} friendId={target.friendId} stopPropagation />
    </SpinLinkSpan>
  );
}

/** A track title that opens the track page when the spin names a track. */
export function SpinTrackTitleLink({
  trackId,
  friendId,
  title,
  children,
}: {
  trackId: string | null;
  friendId: number;
  title: string;
  children: string;
}) {
  if (!trackId) return <>{children}</>;
  return (
    <SpinLinkSpan>
      <TrackTitleLink
        track={{ track_id: trackId, title, artist: "", album: "", friend_id: friendId }}
      >
        {children}
      </TrackTitleLink>
    </SpinLinkSpan>
  );
}
