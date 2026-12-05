"use client";
import React from "react";
import { Box, Flex, Link, Text } from "@chakra-ui/react";
import { FiExternalLink } from "react-icons/fi";
import Cover from "@/components/Cover";
import { StatusTag } from "@/components/ui/RoleTags";
import { durationMismatch } from "@/lib/enrichment/albumEnrichment";
import { formatSeconds } from "@/lib/trackUtils";

export type LinkCandidate = {
  url?: string;
  title: string;
  channel?: string;
  thumbnail?: string;
  album?: string;
  /** Seconds. */
  duration?: number;
};

/**
 * What identifies a YouTube or Apple Music candidate: thumbnail, full title (two lines),
 * channel, album and length, the length flagged when it is well off the
 * track's. Shared by the single-track step and the album rows.
 */
export default function LinkCandidateDetails({
  candidate,
  trackSeconds,
  showLink = false,
  provider = "YouTube",
  coverOptional = false,
  compact = false,
}: {
  candidate: LinkCandidate;
  /** The track's own length, for the mismatch flag. */
  trackSeconds?: number | null;
  /** Adds an open-in-new-tab link to the video. */
  showLink?: boolean;
  /** Names the link's target, e.g. "Apple Music". */
  provider?: string;
  /** Leaves out the cover's placeholder when there is no image, to keep a row compact. */
  coverOptional?: boolean;
  /**
   * A fixed two-line card for a picker's trigger: one-line title, one nowrap
   * line of details, so every picker is the same height.
   */
  compact?: boolean;
}) {
  const meta = [candidate.channel, candidate.album].filter(Boolean).join(" · ");
  const mismatch = durationMismatch(candidate.duration, trackSeconds);
  return (
    <Flex align="center" gap={3} minW={0} flex={1}>
      {(candidate.thumbnail || !coverOptional) && (
        <Cover src={candidate.thumbnail} alt={candidate.title} size="40px" />
      )}
      <Box flex={1} minW={0}>
        <Text fontSize="sm" fontWeight="medium" lineClamp={compact ? 1 : 2} title={candidate.title}>
          {candidate.title}
        </Text>
        <Flex
          align="center"
          gap={2}
          wrap={compact ? "nowrap" : "wrap"}
          minH={compact ? "1.25rem" : undefined}
        >
          {meta && (
            <Text
              fontSize="xs"
              color="fg.muted"
              lineClamp={1}
              flex={compact ? 1 : undefined}
              minW={0}
            >
              {meta}
            </Text>
          )}
          {candidate.duration ? (
            <Text fontSize="xs" color="fg.muted" whiteSpace="nowrap" flexShrink={0}>
              {formatSeconds(candidate.duration)}
              {trackSeconds && (!compact || mismatch)
                ? ` (track ${formatSeconds(trackSeconds)})`
                : ""}
            </Text>
          ) : null}
          {mismatch && (
            <StatusTag tone="missing" size="xs">
              Length differs
            </StatusTag>
          )}
        </Flex>
      </Box>
      {showLink && candidate.url && (
        <Link
          href={candidate.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open ${candidate.title} on ${provider}`}
          onClick={(e) => e.stopPropagation()}
        >
          <FiExternalLink />
        </Link>
      )}
    </Flex>
  );
}
