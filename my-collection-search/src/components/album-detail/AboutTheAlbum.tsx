"use client";

import React from "react";
import { Box, Button, Flex, Link, Stack, Text } from "@chakra-ui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { AlbumContext } from "@groovenet/contracts";
import { SectionHeading } from "@/components/ui/SectionHeading";
import WikipediaSummary from "@/components/WikipediaSummary";
import { useAlbumContextQuery } from "@/hooks/useAlbumContextQuery";
import { useHousehold } from "@/providers/HouseholdProvider";
import { queryKeys } from "@/lib/queryKeys";
import { updateAlbumWikipedia } from "@/services/internalApi/albums";

const external = { target: "_blank", rel: "noopener noreferrer" } as const;

/**
 * Links shown under the summary: confident Wikidata and MusicBrainz IDs only (a
 * hint is never shown), then each album artist's Bandcamp page, a link only.
 */
export function albumContextLinks(context: AlbumContext): { label: string; href: string }[] {
  const ids = context.external_ids.filter(
    (id) => id.confident && id.url && id.source !== "wikipedia",
  );
  return [
    ...ids.map((id) => ({
      label: id.source === "wikidata" ? "Wikidata" : "MusicBrainz",
      href: id.url!,
    })),
    ...context.bandcamp.map((b) => ({
      label: context.bandcamp.length > 1 ? `${b.name} on Bandcamp` : "Artist on Bandcamp",
      href: b.url,
    })),
  ];
}

/**
 * The section from loaded context; renders nothing when there is nothing to
 * show. The work's Wikipedia summary is the same for every pressing, so it
 * sits apart from "About this record" (this pressing, from Discogs).
 */
export function AboutTheAlbumView({
  context,
  isOwner,
  busy = false,
  onHide,
}: {
  context: AlbumContext | null | undefined;
  isOwner: boolean;
  busy?: boolean;
  onHide?: (hidden: boolean) => void;
}) {
  if (!context) return null;
  const wikipedia = context.wikipedia;
  const shown = wikipedia && !wikipedia.hidden ? wikipedia : null;
  const hiddenForOwner = !!wikipedia?.hidden && isOwner;
  const links = albumContextLinks(context);
  if (!shown && !hiddenForOwner && links.length === 0) return null;
  return (
    <Stack as="section" gap={3} aria-labelledby="about-album-heading">
      <SectionHeading id="about-album-heading" minH="36px">
        About the album
      </SectionHeading>
      <Box
        borderWidth="outline"
        borderColor="border.ink"
        boxShadow="md"
        borderRadius="md"
        px={{ base: 3, md: 4 }}
        py={3}
      >
        <Stack gap={3}>
          {shown ? <WikipediaSummary wikipedia={shown} testId="album-wikipedia" /> : null}
          {hiddenForOwner ? (
            <Text fontSize="sm" color="fg.muted">
              The Wikipedia summary is hidden for every library.
            </Text>
          ) : null}
          {links.length > 0 ? (
            <Flex gap={3} wrap="wrap" fontSize="sm" data-testid="album-links">
              {links.map((link) => (
                <Link key={link.href} href={link.href} {...external}>
                  {link.label}
                </Link>
              ))}
            </Flex>
          ) : null}
          {isOwner && wikipedia && onHide ? (
            <Button
              alignSelf="start"
              size="xs"
              variant="ghost"
              color="fg.muted"
              ms={-2}
              loading={busy}
              onClick={() => onHide(!wikipedia.hidden)}
            >
              {wikipedia.hidden ? "Show the Wikipedia summary" : "Hide the Wikipedia summary"}
            </Button>
          ) : null}
        </Stack>
      </Box>
    </Stack>
  );
}

/** "About the album" on the album page (#1371): open-data context, opt-in per install. */
export default function AboutTheAlbum({
  releaseId,
  friendId,
}: {
  releaseId: string;
  friendId: number;
}) {
  const { data } = useAlbumContextQuery(releaseId, friendId);
  const { data: household } = useHousehold();
  const cache = useQueryClient();
  const mutation = useMutation({
    mutationFn: (hidden: boolean) => updateAlbumWikipedia(releaseId, friendId, hidden),
    onSuccess: (context) =>
      cache.setQueryData(queryKeys.albumContext(releaseId, friendId), context),
  });
  return (
    <AboutTheAlbumView
      context={data}
      isOwner={Boolean(household?.current?.is_owner)}
      busy={mutation.isPending}
      onHide={(hidden) => mutation.mutate(hidden)}
    />
  );
}
