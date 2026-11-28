"use client";

import NextLink from "next/link";
import { Box, Link, Text } from "@chakra-ui/react";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { ABOUT_ANCHOR } from "@/components/album-detail/AboutThisRecord";
import { aboutTeaser, hasAboutContent } from "@/components/album-detail/aboutFormat";
import { useAlbumAboutQuery } from "@/hooks/useAlbumAboutQuery";

/**
 * The track page points at its album's "About this record" (#1331) instead of
 * repeating it: credits, notes and companies describe the record, not the track.
 * Nothing renders until the album is known to have something to show.
 */
export default function TrackAlbumAboutLink({
  releaseId,
  friendId,
}: {
  releaseId?: string | null;
  friendId: number;
}) {
  const { data } = useAlbumAboutQuery(releaseId ?? "", friendId);
  if (!releaseId || !hasAboutContent(data)) return null;
  return (
    <Box
      borderWidth="outline"
      borderColor="border.ink"
      boxShadow="sm"
      px={4}
      py={3}
      mt={4}
      borderRadius="md"
    >
      <SectionLabel variant="overline" level={2} mb={1}>
        About this record
      </SectionLabel>
      <Text fontSize="sm" color="fg.muted">
        {aboutTeaser(data)}
      </Text>
      <Link
        asChild
        fontSize="sm"
        color="fg"
        textDecoration="underline"
        mt={1}
        display="inline-block"
      >
        <NextLink
          href={`/albums/${encodeURIComponent(releaseId)}?friend_id=${friendId}#${ABOUT_ANCHOR}`}
        >
          Credits and notes on the album page
        </NextLink>
      </Link>
    </Box>
  );
}
