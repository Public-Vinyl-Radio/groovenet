"use client";

import React from "react";
import { Box, Button, Flex, Image, Link, Skeleton, Stack, Text } from "@chakra-ui/react";
import { FiExternalLink, FiMoreVertical, FiRefreshCw } from "react-icons/fi";
import type { ExplorePick, ExplorePickKind, ExploreResponse } from "@groovenet/contracts";
import GenreBadge from "@/components/GenreBadge";
import { SourceTag, type SourceStroke } from "@/components/ui/RoleTags";
import RetroDialog from "@/components/ui/RetroDialog";
import { toaster } from "@/components/ui/toaster";
import { useExplore, type ExploreAction } from "@/hooks/useExplore";

export const KIND_LABEL: Record<ExplorePickKind, string> = {
  artist: "Artist you like",
  label: "Label",
  people: "People",
  scene: "Scene",
};

const KIND_STROKE: Record<ExplorePickKind, SourceStroke> = {
  artist: "solid",
  label: "dashed",
  people: "dotted",
  scene: "double",
};

export const EMPTY_MESSAGE: Record<Exclude<ExploreResponse["state"], "ready">, string> = {
  no_style: "Explore needs a Discogs style for this genre.",
  no_taste: "Own or rate a few records in this genre first.",
  not_built: "Getting picks from Discogs…",
};

const ACTION_LABEL: Record<ExploreAction, string> = {
  want: "Want",
  not_interested: "Not interested",
  already_have: "Already have",
};

/** `Built 9 Dec, 12:00 · 40 of 60 Discogs requests`, plus what the cap left. */
export function buildLine(r: ExploreResponse): string | null {
  if (!r.build) return null;
  const when = r.build.built_at
    ? new Date(r.build.built_at).toLocaleString(undefined, {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";
  const left = Object.values(r.build.skipped).reduce((n, v) => n + v, 0);
  return (
    `Built ${when} · ${r.build.requests} of ${r.build.request_cap} Discogs requests` +
    (left > 0 ? ` · ${left} left for the next refresh` : "")
  );
}

function PickRow({
  pick,
  onAction,
}: {
  pick: ExplorePick;
  onAction: (action: ExploreAction, pick: ExplorePick) => Promise<void>;
}) {
  const [busy, setBusy] = React.useState<ExploreAction | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const run = async (action: ExploreAction) => {
    setSheetOpen(false);
    setBusy(action);
    try {
      await onAction(action, pick);
      if (action === "want") {
        toaster.create({ title: `Wanted “${pick.title}”`, type: "success" });
      }
    } catch (error) {
      toaster.create({
        title: `Couldn't save: ${error instanceof Error ? error.message : "unknown error"}`,
        type: "error",
      });
    } finally {
      setBusy(null);
    }
  };
  const label = `${pick.artist} — ${pick.title}`;
  return (
    <Flex
      as="li"
      gap={3}
      px={{ base: 3, md: 4 }}
      py={3}
      align="start"
      borderTopWidth="rule"
      borderColor="border"
      _first={{ borderTopWidth: 0 }}
      aria-label={label}
    >
      <Box
        flexShrink={0}
        boxSize="60px"
        borderWidth="outline"
        borderColor="border.ink"
        bg="bg.subtle"
        overflow="clip"
      >
        {pick.thumb && <Image src={pick.thumb} alt="" boxSize="full" objectFit="cover" />}
      </Box>
      <Stack gap={1} minW={0} flex={1}>
        <Flex gap={2} align="baseline" wrap="wrap">
          <Text fontWeight="semibold" lineClamp={2}>
            {pick.title}
          </Text>
          {pick.year && (
            <Text fontFamily="mono" fontSize="sm" color="fg.muted">
              {pick.year}
            </Text>
          )}
        </Flex>
        <Text fontSize="sm" truncate title={pick.artist}>
          {pick.artist}
          {pick.label ? <Text as="span" color="fg.muted">{` · ${pick.label}`}</Text> : null}
        </Text>
        <Flex gap={1.5} wrap="wrap" align="center">
          <SourceTag size="xs" stroke={KIND_STROKE[pick.kind]}>
            {KIND_LABEL[pick.kind]}
          </SourceTag>
          {pick.styles.slice(0, 3).map((style) => (
            <GenreBadge
              key={style}
              item={{ label: style, slug: null }}
              kind="discogs-style"
              size="xs"
            />
          ))}
        </Flex>
        <Text fontSize="sm" color="fg.muted">
          {pick.reason}
        </Text>
        <Link
          display={{ base: "inline-flex", md: "none" }}
          alignSelf="start"
          href={pick.discogs_url}
          target="_blank"
          rel="noreferrer"
          fontFamily="label"
          fontSize="xs"
          color="fg.muted"
          aria-label={`${label} on Discogs`}
        >
          Discogs <FiExternalLink />
        </Link>
      </Stack>
      <Stack gap={1.5} align="end" flexShrink={0}>
        <Flex gap={1.5} display={{ base: "none", md: "flex" }}>
          <Button
            size="xs"
            variant="outline"
            loading={busy === "want"}
            disabled={busy !== null}
            onClick={() => void run("want")}
            aria-label={`Want ${label}`}
          >
            Want
          </Button>
          <Button
            size="xs"
            variant="ghost"
            color="fg.muted"
            disabled={busy !== null}
            onClick={() => void run("not_interested")}
            aria-label={`Not interested in ${label}`}
          >
            Not interested
          </Button>
          <Button
            size="xs"
            variant="ghost"
            color="fg.muted"
            disabled={busy !== null}
            onClick={() => void run("already_have")}
            aria-label={`Already have ${label}`}
          >
            Already have
          </Button>
        </Flex>
        <Button
          display={{ base: "inline-flex", md: "none" }}
          size="xs"
          variant="ghost"
          minW="44px"
          minH="44px"
          aria-label={`Actions for ${label}`}
          disabled={busy !== null}
          onClick={() => setSheetOpen(true)}
        >
          <FiMoreVertical />
        </Button>
        <Link
          display={{ base: "none", md: "inline-flex" }}
          href={pick.discogs_url}
          target="_blank"
          rel="noreferrer"
          fontFamily="label"
          fontSize="xs"
          color="fg.muted"
          aria-label={`${label} on Discogs`}
        >
          Discogs <FiExternalLink />
        </Link>
      </Stack>
      <RetroDialog open={sheetOpen} onOpenChange={setSheetOpen} title={pick.title} maxW="xs">
        <Stack p={4} gap={2}>
          {(Object.keys(ACTION_LABEL) as ExploreAction[]).map((action) => (
            <Button
              key={action}
              minH="44px"
              variant={action === "want" ? "outline" : "ghost"}
              onClick={() => void run(action)}
            >
              {ACTION_LABEL[action]}
            </Button>
          ))}
        </Stack>
      </RetroDialog>
    </Flex>
  );
}

/**
 * The genre page's Explore view (#1438): albums the owner doesn't have, by
 * artists they like or new artists linked by label, people or scene, ranked by
 * their taste in this genre, each with its reason. Owner profile with a
 * Discogs token only; the page decides whether to offer it.
 */
export default function ExploreView({ genre }: { genre: string }) {
  const { query, picks, building, refresh, refreshing, buildError, act } = useExplore(genre, true);

  if (query.isPending) {
    return (
      <Stack gap={3} data-testid="explore-loading">
        <Skeleton h="88px" />
        <Skeleton h="88px" />
      </Stack>
    );
  }
  if (query.isError) {
    return (
      <Box role="alert">
        <Text color="fg.error">Couldn&apos;t load Explore: {query.error.message}</Text>
        <Button minH="44px" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </Box>
    );
  }

  const first = query.data.pages[0];
  const status = building ? `Building… ${building.message}` : buildLine(first);
  return (
    <Stack gap={4}>
      <Flex gap={3} align="center" justify="space-between" wrap="wrap">
        <Text fontFamily="label" fontSize="xs" color="fg.muted" role="status">
          {status ?? ""}
        </Text>
        {first.state !== "no_style" && first.state !== "no_taste" && (
          <Button
            size="xs"
            variant="ghost"
            color="fg.muted"
            onClick={refresh}
            loading={refreshing}
            disabled={Boolean(building)}
          >
            <FiRefreshCw /> Refresh
          </Button>
        )}
      </Flex>
      {buildError && (
        <Text role="alert" color="fg.error">
          Couldn&apos;t build: {buildError.message}
        </Text>
      )}
      {first.state !== "ready" ? (
        <Text color="fg.muted">{EMPTY_MESSAGE[first.state]}</Text>
      ) : picks.length === 0 ? (
        <Text color="fg.muted">
          {building
            ? "Looking for picks…"
            : "No picks left: everything here is owned, wanted or passed."}
        </Text>
      ) : (
        <Box
          as="ul"
          aria-label="Explore picks"
          listStyleType="none"
          borderWidth="outline"
          borderRadius="md"
          borderColor="border.ink"
          boxShadow="md"
          overflow="clip"
        >
          {picks.map((pick) => (
            <PickRow key={pick.subject} pick={pick} onAction={act} />
          ))}
        </Box>
      )}
      {query.hasNextPage && (
        <Button
          alignSelf="center"
          minH="44px"
          onClick={() => void query.fetchNextPage()}
          loading={query.isFetchingNextPage}
        >
          Show more
        </Button>
      )}
    </Stack>
  );
}
