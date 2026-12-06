"use client";

import React, { useMemo, useState } from "react";
import { Box, Button, NativeSelect, Spinner, Stack, Text } from "@chakra-ui/react";
import type {
  AlbumPromotionAlbum,
  AlbumPromotionPairOverride,
  AlbumPromotionTrack,
} from "@groovenet/contracts";
import RetroDialog from "@/components/ui/RetroDialog";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { MetaTag, StatusTag } from "@/components/ui/RoleTags";
import { toaster } from "@/components/ui/toaster";
import {
  mapTracksWithAudio,
  type PairAudio,
  type PairMethod,
} from "@/lib/albumPromotion/trackMapping";
import {
  useAlbumPromotionQuery,
  useKeepAlbumPromotion,
  usePromoteAlbum,
} from "@/hooks/useAlbumPromotions";

/** "1990 · Label · UK · LP": which pressing this is. */
export function pressingLine(album: AlbumPromotionAlbum): string {
  return [album.year, album.label, album.country, album.format].filter(Boolean).join(" · ");
}

const trackLabel = (t: AlbumPromotionTrack) => `${t.position ? `${t.position}  ` : ""}${t.title}`;

const NOT_MOVED = "";

/** The fixes as the API takes them: one per wanted track whose target the owner chose. */
export function overridesFrom(fixes: Record<string, string | null>): AlbumPromotionPairOverride[] {
  return Object.entries(fixes).map(([from, to]) => ({ from, to }));
}

/**
 * Pick `to` for `from`. A bought track already fixed for another wanted track
 * is taken from it (that one becomes "not moved"), so two fixes never claim one track.
 */
export function withFix(
  fixes: Record<string, string | null>,
  from: string,
  to: string | null,
): Record<string, string | null> {
  const next: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(fixes)) {
    next[key] = to !== null && value === to ? null : value;
  }
  next[from] = to;
  return next;
}

function PairNotes({ method, audio }: { method: PairMethod | null; audio: PairAudio | null }) {
  return (
    <Box display="flex" gap={1} flexWrap="wrap" minH="20px">
      {method === "position_only" && (
        <StatusTag tone="analysis" size="sm">
          Titles differ
        </StatusTag>
      )}
      {method === "manual" && <MetaTag size="sm">Your pick</MetaTag>}
      {audio === "moves" && <MetaTag size="sm">Audio moves</MetaTag>}
      {audio === "stays" && (
        <StatusTag tone="neutral" size="sm">
          Both have audio
        </StatusTag>
      )}
    </Box>
  );
}

type Props = {
  promotionId: number | null;
  onClose: () => void;
};

/**
 * The preview (#1387): every wanted track and the bought track its data goes
 * to, which the owner can change; then Promote or Keep both. The mapping is
 * recomputed here with the same pure function the server uses.
 */
export default function AlbumPromotionDialog({ promotionId, onClose }: Props) {
  const { data, isLoading, error } = useAlbumPromotionQuery(promotionId);
  const promote = usePromoteAlbum();
  const keep = useKeepAlbumPromotion();
  const [fixes, setFixes] = useState<Record<string, string | null>>({});

  const mapping = useMemo(
    () =>
      data ? mapTracksWithAudio(data.wanted_tracks, data.owned_tracks, overridesFrom(fixes)) : null,
    [data, fixes],
  );
  const pairByFrom = new Map(mapping?.pairs.map((p) => [p.from.track_id, p]) ?? []);

  const close = () => {
    setFixes({});
    onClose();
  };

  // Both buttons need a loaded, pending promotion, so there is an id.
  const onPromote = () => {
    promote.mutate(
      { id: promotionId!, pairs: overridesFrom(fixes) },
      {
        onSuccess: (res) => {
          toaster.create({
            type: "success",
            title: "Promoted",
            description:
              res.result?.wanted_album === "removed"
                ? "Everything moved; the wanted album was removed."
                : "Moved to the pressing you bought; the wanted album is now passed.",
          });
          close();
        },
        onError: (e) =>
          toaster.create({
            type: "error",
            title: "Couldn't promote",
            description: e instanceof Error ? e.message : "Unknown error",
          }),
      },
    );
  };

  const onKeep = () => {
    keep.mutate(promotionId!, {
      onSuccess: () => {
        toaster.create({
          type: "info",
          title: "Kept both",
          description: "It won't be offered again.",
        });
        close();
      },
      onError: (e) =>
        toaster.create({
          type: "error",
          title: "Couldn't keep both",
          description: e instanceof Error ? e.message : "Unknown error",
        }),
    });
  };

  const busy = promote.isPending || keep.isPending;
  const pending = data?.promotion.status === "pending";

  return (
    <RetroDialog
      open={promotionId !== null}
      onOpenChange={(open) => !open && close()}
      title="Promote wanted album"
      maxW="760px"
      fullScreenOnMobile
      footer={
        <Box
          display="flex"
          gap={2}
          justifyContent="flex-end"
          w="full"
          px={{ base: 3, md: 4 }}
          py={3}
        >
          <Button size="sm" variant="outline" onClick={onKeep} disabled={!pending || busy}>
            Keep both
          </Button>
          <Button size="sm" variant="solid" onClick={onPromote} disabled={!pending || busy}>
            Promote
          </Button>
        </Box>
      }
    >
      {isLoading ? (
        <Box p={6} display="flex" justifyContent="center">
          <Spinner />
        </Box>
      ) : error || !data || !mapping ? (
        <Text color="fg.muted" p={4}>
          Couldn&apos;t load this promotion.
        </Text>
      ) : (
        <Stack gap={4} fontSize="sm" p={{ base: 3, md: 4 }}>
          <Box display="grid" gridTemplateColumns="auto 1fr" columnGap={3} rowGap={1}>
            <Text color="fg.muted">Wanted</Text>
            <Text>
              {data.promotion.wanted.artist} – {data.promotion.wanted.title}{" "}
              <Text as="span" color="fg.muted">
                {pressingLine(data.promotion.wanted)}
              </Text>
            </Text>
            <Text color="fg.muted">Bought</Text>
            <Text>
              {data.promotion.owned.artist} – {data.promotion.owned.title}{" "}
              <Text as="span" color="fg.muted">
                {pressingLine(data.promotion.owned)}
              </Text>
            </Text>
          </Box>
          <Text color="fg.muted">
            Promoting moves audio, ratings, plays, notes and playlist entries to the pressing you
            bought, track by track. Tracks set to Not moved keep their data on the wanted album,
            which becomes passed, or is removed if nothing is left on it.
          </Text>

          <Box borderWidth="outline" borderColor="border.ink" borderRadius="md" overflow="clip">
            <SectionLabel variant="strip" level={3} lineHeight="20px">
              Wanted track → bought track
            </SectionLabel>
            {data.wanted_tracks.map((track) => {
              const pair = pairByFrom.get(track.track_id);
              return (
                <Box
                  key={track.track_id}
                  display="grid"
                  gridTemplateColumns={{ base: "1fr", md: "minmax(0, 1fr) minmax(0, 1fr) 150px" }}
                  gap={{ base: 1, md: 3 }}
                  alignItems="center"
                  px={3}
                  py={2}
                  borderTopWidth="rule"
                  borderColor="border"
                  data-testid="promotion-row"
                >
                  <Text truncate title={track.title}>
                    {trackLabel(track)}
                    {track.has_audio && (
                      <Text as="span" color="fg.muted">
                        {" "}
                        · audio
                      </Text>
                    )}
                  </Text>
                  <NativeSelect.Root size="sm" disabled={!pending}>
                    <NativeSelect.Field
                      aria-label={`Bought track for ${track.title}`}
                      fontSize="16px"
                      value={pair?.to.track_id ?? NOT_MOVED}
                      onChange={(e) => {
                        // Read now: the updater runs after React has let go of the event.
                        const to = e.currentTarget.value || null;
                        setFixes((current) => withFix(current, track.track_id, to));
                      }}
                    >
                      <option value={NOT_MOVED}>Not moved</option>
                      {data.owned_tracks.map((owned) => (
                        <option key={owned.track_id} value={owned.track_id}>
                          {trackLabel(owned)}
                        </option>
                      ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                  </NativeSelect.Root>
                  <PairNotes method={pair?.method ?? null} audio={pair?.audio ?? null} />
                </Box>
              );
            })}
          </Box>

          {mapping.unmatched_owned.length > 0 && (
            <Box>
              <Text fontWeight="semibold" mb={1}>
                Only on the pressing you bought
              </Text>
              <Text color="fg.muted">{mapping.unmatched_owned.map(trackLabel).join(", ")}</Text>
            </Box>
          )}
          {!pending && (
            <Text color="fg.muted">This promotion was already {data.promotion.status}.</Text>
          )}
        </Stack>
      )}
    </RetroDialog>
  );
}
