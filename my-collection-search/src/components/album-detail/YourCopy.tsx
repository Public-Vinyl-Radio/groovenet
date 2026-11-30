"use client";

import React from "react";
import NextLink from "next/link";
import { Box, Link, Stack, Text } from "@chakra-ui/react";
import type { AlbumYourCopy, YourCopyEvent } from "@groovenet/contracts";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { StatusTag } from "@/components/ui/RoleTags";
import { actionLabel, sleeveLabel } from "@/components/records/recordCareFormat";
import { currentMonth } from "@/components/spins/spinMonth";
import { useAlbumYourCopyQuery } from "@/hooks/useAlbumYourCopyQuery";
import { useDisplayTimeZone } from "@/providers/DisplayTimeZoneProvider";
import type { SleeveType } from "@/lib/recordCare";

/** The anchor for the section: `/albums/<id>?friend_id=<n>#your-copy`. */
export const YOUR_COPY_ANCHOR = "your-copy";

const rowGrid = {
  display: "grid",
  gridTemplateColumns: { base: "1fr", md: "minmax(120px, 160px) 1fr" },
  columnGap: 4,
  rowGap: { base: 0.5, md: 0 },
  fontSize: "sm",
  lineHeight: "20px",
} as const;

const formatDay = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleDateString([], { dateStyle: "medium", timeZone });

/** "$19.00 · Mint", from whichever of the two was recorded. */
export function acquiredDetail(event: Extract<YourCopyEvent, { kind: "acquired" }>): string | null {
  const price = event.purchase_price ? `$${event.purchase_price}` : null;
  return [price, event.condition].filter(Boolean).join(" · ") || null;
}

export function playsLabel(count: number): string {
  return count === 1 ? "played once" : count > 1 ? `played ${count}×` : "not played";
}

function EventText({ event, timeZone }: { event: YourCopyEvent; timeZone: string }) {
  if (event.kind === "acquired") {
    const detail = acquiredDetail(event);
    return (
      <Text>
        Added to your collection
        {detail ? (
          <Text as="span" color="fg.muted">
            {" "}
            · {detail}
          </Text>
        ) : null}
      </Text>
    );
  }
  if (event.kind === "first_spin" || event.kind === "latest_spin") {
    const href = `/spins?month=${currentMonth(timeZone, new Date(event.at))}`;
    return (
      <Link asChild color="fg" textDecoration="underline">
        <NextLink href={href}>
          {event.kind === "first_spin" ? "First spin" : "Latest spin"}
        </NextLink>
      </Link>
    );
  }
  const sleeve = event.action_type === "sleeved" && event.sleeve_type;
  return (
    <Text>
      {event.copy_label ? (
        <Text as="span" fontWeight="semibold">
          {event.copy_label} ·{" "}
        </Text>
      ) : null}
      {actionLabel(event.action_type)}
      {sleeve ? ` → ${sleeveLabel(sleeve as SleeveType)}` : ""}
      {event.count > 1 ? (
        <Text as="span" color="fg.muted">
          {" "}
          · {event.count}× since {formatDay(event.first_at, timeZone)}
        </Text>
      ) : null}
    </Text>
  );
}

function Block({ label, children }: { label?: string; children: React.ReactNode }) {
  return (
    <Box
      px={{ base: 3, md: 4 }}
      py={3}
      borderTopWidth="rule"
      borderColor="border"
      _first={{ borderTopWidth: 0 }}
    >
      {label ? (
        <SectionLabel variant="overline" level={3} mb={2}>
          {label}
        </SectionLabel>
      ) : null}
      {children}
    </Box>
  );
}

/** The section from loaded data; renders nothing for a record with no history. */
export function YourCopyView({
  data,
  timeZone,
}: {
  data: AlbumYourCopy | null | undefined;
  timeZone: string;
}) {
  if (!data || (data.events.length === 0 && data.playlists.length === 0)) return null;
  const noted = data.copies.filter((c) => c.notes);
  return (
    <Stack
      as="section"
      gap={3}
      id={YOUR_COPY_ANCHOR}
      scrollMarginTop="calc(var(--header-h, 52px) + 16px)"
      aria-labelledby="your-copy-heading"
    >
      <SectionHeading
        id="your-copy-heading"
        minH="36px"
        meta={data.copies.length > 1 ? `${data.copies.length} copies` : undefined}
      >
        Your copy
      </SectionHeading>
      <Box
        borderWidth="outline"
        borderColor="border.ink"
        boxShadow="md"
        borderRadius="md"
        overflow="clip"
      >
        {data.events.length > 0 ? (
          <Block>
            <Stack as="ul" listStyleType="none" gap={{ base: 2, md: 1 }}>
              {data.events.map((event, i) => (
                <Box as="li" key={`${event.kind}-${i}`} {...rowGrid}>
                  <Text color="fg.muted" fontFamily="mono" fontSize="xs">
                    {formatDay(event.at, timeZone)}
                  </Text>
                  <EventText event={event} timeZone={timeZone} />
                </Box>
              ))}
            </Stack>
          </Block>
        ) : null}
        {noted.length > 0 ? (
          <Block label="Copies">
            <Stack as="ul" listStyleType="none" gap={1}>
              {noted.map((copy) => (
                <Box as="li" key={copy.id ?? "implicit"} {...rowGrid}>
                  <Text fontWeight="semibold">{copy.label}</Text>
                  <Text color="fg.muted" whiteSpace="pre-wrap">
                    {copy.notes}
                  </Text>
                </Box>
              ))}
            </Stack>
          </Block>
        ) : null}
        {data.playlists.length > 0 ? (
          <Block label="In playlists">
            <Stack as="ul" listStyleType="none" gap={{ base: 2, md: 1 }}>
              {data.playlists.map((p) => (
                <Box as="li" key={p.id} {...rowGrid}>
                  <Text minW={0}>
                    <Link asChild color="fg" textDecoration="underline" fontWeight="semibold">
                      <NextLink href={`/playlists/${p.id}`}>{p.name}</NextLink>
                    </Link>
                  </Text>
                  <Text color="fg.muted">
                    {p.track_count} {p.track_count === 1 ? "track" : "tracks"} ·{" "}
                    {playsLabel(p.play_count)}
                    {p.owner_name ? ` · ${p.owner_name}'s` : ""}{" "}
                    {p.visibility === "private" ? (
                      <StatusTag tone="neutral" size="sm">
                        Private
                      </StatusTag>
                    ) : null}
                  </Text>
                </Box>
              ))}
            </Stack>
          </Block>
        ) : null}
      </Box>
    </Stack>
  );
}

/** "Your copy" on the album page (#1332). */
export default function YourCopy({ releaseId, friendId }: { releaseId: string; friendId: number }) {
  const { data } = useAlbumYourCopyQuery(releaseId, friendId);
  const timeZone = useDisplayTimeZone();
  return <YourCopyView data={data} timeZone={timeZone} />;
}
