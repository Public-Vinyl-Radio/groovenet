"use client";

import React from "react";
import { Box, chakra, Text } from "@chakra-ui/react";
import { LuSearch } from "react-icons/lu";
import type { HomeResponse } from "@/services/internalApi/home";
import { useRouter } from "next/navigation";
import { LuHistory, LuRefreshCw } from "react-icons/lu";
import PageHeader from "@/components/layout/PageHeader";
import HeaderMenu, { type HeaderMenuEntry } from "@/components/layout/HeaderMenu";
import { usePaletteScope } from "@/providers/CommandPaletteProvider";
import { useHomeSync } from "./useHomeSync";

type Counts = HomeResponse["counts"];

const plural = (count: number, word: string) =>
  `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;

/** "4,044 tracks · 312 albums · 18 playlists". */
export function formatHomeCounts(counts: Counts): string {
  return [
    plural(counts.tracks, "track"),
    plural(counts.albums, "album"),
    plural(counts.playlists, "playlist"),
  ].join(" · ");
}

const SearchTrigger = chakra("button");

/**
 * Home's title row (#881). Search opens the command palette, which already
 * owns ⌘K: a search-field-styled button on desktop, the header's search icon
 * on phones.
 */
export default function HomeHeader({
  counts,
  onSearch,
}: {
  /** Null while the summary loads or after it fails: the line is left out. */
  counts: Counts | null;
  onSearch: () => void;
}) {
  const router = useRouter();
  const sync = useHomeSync();
  const syncing = sync.state === "syncing";
  const startSync = sync.state === "ready" ? sync.start : null;

  // "Sync with Discogs" is also a palette action on Home (#1421).
  const scope = React.useMemo(
    () => ({
      id: "home" as const,
      label: "Home",
      actions: startSync
        ? [{ id: "sync_discogs" as const, label: "Sync with Discogs", onSelect: startSync }]
        : undefined,
    }),
    [startSync],
  );
  usePaletteScope(scope);

  const entries: HeaderMenuEntry[] = [];
  if (sync.state !== "hidden") {
    entries.push({
      type: "action",
      value: "sync",
      icon: <LuRefreshCw />,
      label:
        sync.state === "syncing"
          ? `Syncing…${sync.progress ? ` ${sync.progress}` : ""}`
          : sync.state === "unavailable"
            ? `Sync with Discogs (${sync.reason})`
            : "Sync with Discogs",
      disabled: sync.state !== "ready",
      onSelect: () => startSync?.(),
    });
    // The sync log dialog belongs to Settings' providers, so this links there rather than
    // mounting a second copy of it.
    entries.push({
      type: "action",
      value: "sync-log",
      icon: <LuHistory />,
      label: "View sync log",
      onSelect: () => router.push("/settings/libraries"),
    });
  }
  const meta = [counts ? formatHomeCounts(counts) : null, syncing ? "Syncing from Discogs" : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <PageHeader>
      <PageHeader.Title meta={meta || undefined} metaOnPhone={false}>
        Home
      </PageHeader.Title>
      <PageHeader.Actions
        phone={
          entries.length > 0 ? (
            <HeaderMenu label="Home actions" entries={entries} placement="phone" />
          ) : undefined
        }
        // Phones get the header's own search button; desktop has the field below.
        desktop={
          <>
            <SearchTrigger
              type="button"
              onClick={onSearch}
              aria-label="Search tracks, albums, artists"
              aria-keyshortcuts="Meta+K"
              w="360px"
              maxW="40vw"
              h="44px"
              px="14px"
              display="flex"
              alignItems="center"
              gap="10px"
              borderWidth="outline"
              borderRadius="md"
              borderColor="border.ink"
              bg="bg"
              color="fg.muted"
              cursor="text"
              textAlign="left"
              _hover={{ bg: "bg.muted" }}
            >
              <Box display="flex" flexShrink={0} aria-hidden="true">
                <LuSearch size={18} />
              </Box>
              <Text as="span" flex="1" minW={0} fontSize="15px" truncate>
                Search tracks, albums, artists
              </Text>
              <Text
                as="kbd"
                h="22px"
                px="6px"
                display="flex"
                alignItems="center"
                borderWidth="rule"
                borderRadius="md"
                borderColor="border"
                fontFamily="mono"
                fontSize="11px"
                aria-hidden="true"
              >
                ⌘K
              </Text>
            </SearchTrigger>
            {entries.length > 0 && <HeaderMenu label="Home actions" entries={entries} />}
          </>
        }
      />
    </PageHeader>
  );
}
