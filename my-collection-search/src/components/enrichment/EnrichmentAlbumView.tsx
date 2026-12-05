"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  Button,
  Checkbox,
  Flex,
  Input,
  Link,
  Popover,
  Portal,
  Spinner,
  TagsInput,
  Text,
  Textarea,
} from "@chakra-ui/react";
import ArtistLink from "@/components/ArtistLink";
import AlbumLink from "@/components/AlbumLink";
import Cover from "@/components/Cover";
import LinkCandidateDetails, {
  type LinkCandidate,
} from "@/components/enrichment/LinkCandidateDetails";
import { FiChevronDown, FiExternalLink } from "react-icons/fi";
import GenrePicker from "@/components/GenrePicker";
import { MetaTag, StatusTag } from "@/components/ui/RoleTags";
import { toaster } from "@/components/ui/toaster";
import type { Track, TrackGenre } from "@/types/track";
import type { EnrichmentTypes } from "@/stores/enrichmentStore";
import {
  fetchAlbumMetadata,
  fetchAppleMusicAISearch,
  fetchYouTubeMusicSearch,
  matchAppleMusicAlbum,
} from "@/services/aiService";
import { analyzeTrackAsync, saveTracksBulk } from "@/services/internalApi/tracks";
import { extractDiscogsVideos, lookupDiscogsVideos } from "@/services/internalApi/discogs";
import { useTrackStore } from "@/stores/trackStore";
import { buildEnrichmentChanges } from "@/lib/enrichment/trackChanges";
import {
  applyAiResult,
  applyAppleMatch,
  applyAppleSearch,
  applyDiscogsVideos,
  applyYouTubeSearch,
  chooseLink,
  initialRows,
  markAiFailed,
  rowNeedsReview,
  rowSettled,
  type AlbumRow,
  type AlbumRows,
  type LinkConfidence,
  type LinkOption,
} from "@/lib/enrichment/albumEnrichment";

export type AlbumEnrichmentOutcome = Record<string, { saved?: boolean; skipped?: boolean }>;

interface Props {
  tracks: Track[];
  enrichmentTypes: EnrichmentTypes;
  aiPrompt: string;
  /** False until the library's AI preamble has loaded; the AI call waits for it. */
  aiPromptReady: boolean;
  onDone: (outcome: AlbumEnrichmentOutcome) => void;
}

/** Runs `work` over `items`, at most `limit` at a time. */
async function inPool<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(limit, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
    }),
  );
}

const SEARCH_CONCURRENCY = 3;

const CONFIDENCE_LABEL: Record<LinkConfidence, string> = {
  existing: "Current",
  high: "Matched",
  low: "Check",
  none: "No match",
};

function toCandidate(option: LinkOption): LinkCandidate {
  return {
    url: option.url,
    title: option.title ?? option.label,
    channel: option.channel ?? option.artist,
    thumbnail: option.thumbnail,
    album: option.album,
    duration: option.duration,
  };
}

function LinkSelect({
  label,
  value,
  options,
  confidence,
  loading,
  include,
  trackSeconds,
  onSearch,
  onChange,
}: {
  label: string;
  value: string;
  options: LinkOption[];
  confidence: LinkConfidence;
  loading: boolean;
  include: boolean;
  /** The track's own length, to flag a candidate of a different one. */
  trackSeconds?: number | null;
  /** Searches with the owner's own text; false when nothing was found. */
  onSearch?: (query: string) => Promise<boolean>;
  onChange: (url: string) => void;
}) {
  const flagged = include && (confidence === "low" || confidence === "none");
  const [open, setOpen] = useState(false);
  // "Don't change" is a row that is not included; it has no candidate.
  const selected = include ? options.find((option) => option.url === value) : undefined;
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const search = async () => {
    if (!onSearch || !query.trim() || searching) return;
    setSearching(true);
    setNotFound(false);
    setNotFound(!(await onSearch(query.trim())));
    setSearching(false);
  };
  const pick = (url: string) => {
    onChange(url);
    setOpen(false);
  };
  return (
    <Box>
      <Flex align="center" gap={2} minW={0} wrap="wrap" rowGap={1}>
        <Text
          fontSize="xs"
          color="fg.muted"
          w={{ base: "auto", md: "72px" }}
          flex={{ base: 1, md: "none" }}
          flexShrink={0}
        >
          {label}
        </Text>
        {loading ? (
          <Spinner size="xs" aria-label={`Finding ${label}`} />
        ) : (
          <>
            <Popover.Root
              open={open}
              onOpenChange={(e) => setOpen(e.open)}
              positioning={{ placement: "bottom-start" }}
              lazyMount
              unmountOnExit
            >
              <Popover.Trigger asChild>
                <Button
                  aria-label={label}
                  variant="outline"
                  size="sm"
                  // On a phone the card gets its own line under the label, link and tag.
                  order={{ base: 4, md: 0 }}
                  flex={{ base: "1 1 100%", md: 1 }}
                  whiteSpace="normal"
                  minW={0}
                  h="auto"
                  py={1}
                  justifyContent="space-between"
                  textAlign="left"
                  fontWeight="normal"
                >
                  {selected ? (
                    <LinkCandidateDetails
                      candidate={toCandidate(selected)}
                      trackSeconds={trackSeconds}
                      titleLines={1}
                      coverOptional
                    />
                  ) : (
                    <Text fontSize="sm" flex={1}>
                      Don&apos;t change
                    </Text>
                  )}
                  <FiChevronDown />
                </Button>
              </Popover.Trigger>
              <Portal>
                <Popover.Positioner>
                  <Popover.Content
                    w="560px"
                    maxW="90vw"
                    maxH="60vh"
                    overflowY="auto"
                    role="listbox"
                    aria-label={`${label} options`}
                  >
                    <Popover.Body p={2}>
                      <Flex direction="column" gap={2}>
                        {[null, ...options].map((option) => {
                          const url = option?.url ?? "";
                          const active = url === value;
                          return (
                            <Flex
                              key={url || "none"}
                              role="option"
                              aria-selected={active}
                              tabIndex={0}
                              align="center"
                              gap={3}
                              p={2}
                              borderRadius="md"
                              borderWidth="1px"
                              borderColor={active ? "accent.border" : "border"}
                              bg={active ? "accent.subtle" : undefined}
                              cursor="pointer"
                              onClick={() => pick(url)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  pick(url);
                                }
                              }}
                            >
                              {option ? (
                                <LinkCandidateDetails
                                  candidate={toCandidate(option)}
                                  trackSeconds={trackSeconds}
                                  showLink
                                  provider={label}
                                  coverOptional
                                />
                              ) : (
                                <Text fontSize="sm">Don&apos;t change</Text>
                              )}
                            </Flex>
                          );
                        })}
                      </Flex>
                      {onSearch && (
                        <Flex gap={2} mt={2}>
                          <Input
                            size="xs"
                            placeholder="Search override..."
                            aria-label={`Search ${label}`}
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void search();
                            }}
                          />
                          <Button
                            size="xs"
                            variant="outline"
                            loading={searching}
                            disabled={!query.trim()}
                            onClick={() => void search()}
                          >
                            Search
                          </Button>
                        </Flex>
                      )}
                      {notFound && (
                        <Text fontSize="xs" color="fg.muted" mt={1}>
                          No results found
                        </Text>
                      )}
                    </Popover.Body>
                  </Popover.Content>
                </Popover.Positioner>
              </Portal>
            </Popover.Root>
            {/* Fixed-width slots keep every row's picker the same width. */}
            <Box order={{ base: 2, md: 0 }} w="20px" flexShrink={0}>
              {selected?.url && (
                <Link
                  href={selected.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open ${selected.title ?? selected.label} on ${label}`}
                >
                  <FiExternalLink />
                </Link>
              )}
            </Box>
            <Box order={{ base: 3, md: 0 }} w="76px" display="flex" justifyContent="flex-end">
              {flagged ? (
                <StatusTag tone="missing" size="xs">
                  {CONFIDENCE_LABEL[confidence]}
                </StatusTag>
              ) : (
                <MetaTag size="xs">{include ? CONFIDENCE_LABEL[confidence] : "Unchanged"}</MetaTag>
              )}
            </Box>
          </>
        )}
      </Flex>
    </Box>
  );
}

function AlbumTrackRow({
  track,
  row,
  types,
  collapsed,
  onExpand,
  onChange,
  onSearch,
}: {
  track: Track;
  row: AlbumRow;
  types: EnrichmentTypes;
  /** A settled row shows as one line until the owner asks to review it. */
  collapsed: boolean;
  onExpand: () => void;
  onChange: (update: (row: AlbumRow) => AlbumRow) => void;
  onSearch: (kind: "apple" | "youtube", query: string) => Promise<boolean>;
}) {
  const setDraft = (patch: Partial<AlbumRow["draft"]>) =>
    onChange((current) => ({
      ...current,
      // Editing the AI fields is the owner's review of them.
      ai: current.ai === "unsure" ? "done" : current.ai,
      draft: { ...current.draft, ...patch },
    }));
  const needsReview = rowNeedsReview(row, types);
  // A collapsed row is confident, so each source it enriches has its chosen option.
  const chipFor = (kind: "apple" | "youtube", label: string, url: string) =>
    row[kind].options.filter((o) => o.url === url).map((option) => ({ label, option }));
  if (collapsed) {
    const chips = [
      ...(types.appleMusic ? chipFor("apple", "Apple Music", row.draft.appleMusicUrl) : []),
      ...(types.youtube ? chipFor("youtube", "YouTube", row.draft.youtubeUrl) : []),
    ];
    return (
      <Box
        as="li"
        listStyleType="none"
        px={3}
        py={2}
        borderBottomWidth="rule"
        borderColor="border"
        data-testid={`album-row-${track.track_id}`}
      >
        <Flex align="center" gap={2}>
          <Checkbox.Root
            size="sm"
            checked={row.include}
            onCheckedChange={(e) => onChange((current) => ({ ...current, include: !!e.checked }))}
            aria-label={`Include ${track.title}`}
          >
            <Checkbox.HiddenInput />
            <Checkbox.Control />
          </Checkbox.Root>
          {track.position ? <MetaTag size="xs">{String(track.position)}</MetaTag> : null}
          <Text fontWeight="semibold" fontSize="sm" lineClamp={1} flex={1} title={track.title}>
            {track.title}
          </Text>
          {chips.map(({ label, option }) => (
            <Cover
              key={label}
              src={option.thumbnail}
              alt={`${label}: ${option.title ?? option.label}`}
              size="24px"
            />
          ))}
          <Box display={{ base: "none", md: "block" }}>
            <StatusTag tone="success" size="xs">
              Ready
            </StatusTag>
          </Box>
          <Button size="xs" variant="ghost" aria-label={`Review ${track.title}`} onClick={onExpand}>
            Review
          </Button>
        </Flex>
      </Box>
    );
  }
  return (
    <Box
      as="li"
      listStyleType="none"
      p={3}
      borderBottomWidth="rule"
      borderColor="border"
      opacity={row.include ? 1 : 0.5}
      data-testid={`album-row-${track.track_id}`}
    >
      <Flex align="center" gap={2} mb={row.include ? 2 : 0}>
        <Checkbox.Root
          size="sm"
          checked={row.include}
          onCheckedChange={(e) => onChange((current) => ({ ...current, include: !!e.checked }))}
          aria-label={`Include ${track.title}`}
        >
          <Checkbox.HiddenInput />
          <Checkbox.Control />
        </Checkbox.Root>
        {track.position ? <MetaTag size="xs">{String(track.position)}</MetaTag> : null}
        <Text fontWeight="semibold" fontSize="sm" lineClamp={1} flex={1} title={track.title}>
          {track.title}
        </Text>
        {needsReview && (
          <StatusTag tone="missing" size="xs">
            Check
          </StatusTag>
        )}
      </Flex>
      {row.include && (
        <Flex direction="column" gap={2}>
          {types.llm && (
            <Box>
              <Flex align="center" gap={2} mb={1}>
                <Checkbox.Root
                  size="sm"
                  checked={row.draft.llmInclude}
                  onCheckedChange={(e) => setDraft({ llmInclude: !!e.checked })}
                  aria-label="Include AI metadata"
                >
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                </Checkbox.Root>
                <Text fontSize="xs" color="fg.muted">
                  AI metadata
                </Text>
                {row.ai === "loading" && <Spinner size="xs" aria-label="Loading AI metadata" />}
                {row.ai === "unsure" && (
                  <StatusTag tone="missing" size="xs">
                    Unsure
                  </StatusTag>
                )}
                {row.ai === "error" && (
                  <StatusTag tone="missing" size="xs">
                    Failed
                  </StatusTag>
                )}
              </Flex>
              <Flex direction="column" gap={2} opacity={row.draft.llmInclude ? 1 : 0.4}>
                <GenrePicker
                  value={row.draft.genres}
                  onChange={(genres: TrackGenre[]) => setDraft({ genres })}
                  legacyTags={track.local_tags}
                  disabled={!row.draft.llmInclude}
                />
                <TagsInput.Root
                  size="sm"
                  value={row.draft.descriptors}
                  onValueChange={(details) => setDraft({ descriptors: details.value })}
                  disabled={!row.draft.llmInclude}
                  addOnPaste
                >
                  <TagsInput.Control>
                    <TagsInput.Items />
                    <TagsInput.Input
                      placeholder="Descriptors"
                      aria-label={`Descriptors for ${track.title}`}
                    />
                  </TagsInput.Control>
                  <TagsInput.HiddenInput />
                </TagsInput.Root>
                <Textarea
                  size="sm"
                  rows={2}
                  value={row.draft.notes}
                  onChange={(e) => setDraft({ notes: e.target.value })}
                  disabled={!row.draft.llmInclude}
                  placeholder="Track notes..."
                  aria-label={`Notes for ${track.title}`}
                />
              </Flex>
            </Box>
          )}
          {types.appleMusic && (
            <LinkSelect
              label="Apple Music"
              value={row.draft.appleMusicUrl}
              options={row.apple.options}
              confidence={row.apple.confidence}
              loading={row.apple.loading}
              include={row.draft.appleMusicInclude}
              trackSeconds={track.duration_seconds}
              onSearch={(query) => onSearch("apple", query)}
              onChange={(url) => onChange((current) => chooseLinkRow(current, "apple", url))}
            />
          )}
          {types.youtube && (
            <LinkSelect
              label="YouTube"
              value={row.draft.youtubeUrl}
              options={row.youtube.options}
              confidence={row.youtube.confidence}
              loading={row.youtube.loading}
              include={row.draft.youtubeInclude}
              trackSeconds={track.duration_seconds}
              onSearch={(query) => onSearch("youtube", query)}
              onChange={(url) => onChange((current) => chooseLinkRow(current, "youtube", url))}
            />
          )}
        </Flex>
      )}
    </Box>
  );
}

function chooseLinkRow(row: AlbumRow, kind: "apple" | "youtube", url: string): AlbumRow {
  return chooseLink({ row }, "row", kind, url).row;
}

/**
 * Album mode (#1390): every track of one album on one screen, pre-filled from
 * one AI call per album, the album's Apple Music tracklist and the release's
 * Discogs videos. Confident matches need no click; rows to check are flagged;
 * Save all writes every included track in one request.
 */
export default function EnrichmentAlbumView({
  tracks,
  enrichmentTypes,
  aiPrompt,
  aiPromptReady,
  onDone,
}: Props) {
  const [rows, setRows] = useState<AlbumRows>(() => initialRows(tracks, enrichmentTypes));
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<Record<string, string>>({});
  // Rows the owner has opened or edited stay open, even once nothing needs checking.
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [onlyCheck, setOnlyCheck] = useState(false);
  const started = useRef({ ai: false, links: false });
  const first = tracks[0];

  const updateRow = (trackId: string, update: (row: AlbumRow) => AlbumRow) => {
    setOpened((current) => ({ ...current, [trackId]: true }));
    setRows((current) => ({ ...current, [trackId]: update(current[trackId]) }));
  };

  // One AI call for the whole album, once the library's preamble has loaded.
  useEffect(() => {
    if (!enrichmentTypes.llm || !aiPromptReady || started.current.ai) return;
    started.current.ai = true;
    fetchAlbumMetadata({
      friend_id: first.friend_id,
      track_ids: tracks.map((track) => track.track_id),
      prompt: aiPrompt,
    })
      .then((result) => setRows((current) => applyAiResult(current, result)))
      .catch(() => setRows((current) => markAiFailed(current)));
  }, [aiPrompt, aiPromptReady, enrichmentTypes.llm, first, tracks]);

  // Links: the album on Apple Music and the release's Discogs videos, then a
  // per-track search only for what those could not settle.
  useEffect(() => {
    if (started.current.links) return;
    started.current.links = true;
    const lacking = (url?: string | null) => !url;
    const baseline = initialRows(tracks, enrichmentTypes);

    if (enrichmentTypes.appleMusic && tracks.some((t) => lacking(t.apple_music_url))) {
      const searchApple = (ids: string[]) =>
        inPool(ids, SEARCH_CONCURRENCY, async (id) => {
          const track = tracks.find((t) => t.track_id === id)!;
          const data = await fetchAppleMusicAISearch({
            title: track.title,
            artist: track.artist,
            album: track.album,
          }).catch(() => null);
          setRows((current) => applyAppleSearch(current, id, data?.results ?? null));
        });
      matchAppleMusicAlbum({
        artist: first.artist,
        album: first.album,
        tracks: tracks.map((track) => ({
          track_id: track.track_id,
          title: track.title,
          duration_seconds: track.duration_seconds ?? null,
        })),
      })
        .then((response) => {
          setRows((current) => applyAppleMatch(current, response).rows);
          // Which tracks are left depends only on the tracks, not on later edits.
          return searchApple(applyAppleMatch(baseline, response).unmatched);
        })
        .catch(() =>
          searchApple(tracks.filter((t) => lacking(t.apple_music_url)).map((t) => t.track_id)),
        );
    }

    if (enrichmentTypes.youtube && tracks.some((t) => lacking(t.youtube_url))) {
      const searchYouTube = (ids: string[]) =>
        inPool(ids, SEARCH_CONCURRENCY, async (id) => {
          const track = tracks.find((t) => t.track_id === id)!;
          const data = await fetchYouTubeMusicSearch({
            title: track.title,
            artist: track.artist,
          }).catch(() => null);
          setRows((current) => applyYouTubeSearch(current, id, data?.results ?? null));
        });
      lookupDiscogsVideos(first.track_id)
        .then((data) => extractDiscogsVideos(data))
        .catch(() => [])
        .then((videos) => {
          setRows((current) => applyDiscogsVideos(current, tracks, videos).rows);
          return searchYouTube(applyDiscogsVideos(baseline, tracks, videos).unmatched);
        });
    }
  }, [enrichmentTypes, first, tracks]);

  // The owner's own search for one row, for when the automatic match missed.
  const searchLinks = async (trackId: string, kind: "apple" | "youtube", query: string) => {
    if (kind === "apple") {
      const data = await fetchAppleMusicAISearch({ title: query }).catch(() => null);
      if (!data?.results?.length) return false;
      setRows((current) => applyAppleSearch(current, trackId, data.results, true));
      return true;
    }
    const data = await fetchYouTubeMusicSearch({ title: query }).catch(() => null);
    if (!data?.results?.length) return false;
    setRows((current) => applyYouTubeSearch(current, trackId, data.results, true));
    return true;
  };

  const toCheck = useMemo(
    () =>
      tracks.filter((t) => rows[t.track_id] && rowNeedsReview(rows[t.track_id], enrichmentTypes)),
    [rows, tracks, enrichmentTypes],
  );
  const included = tracks.filter((t) => rows[t.track_id]?.include);

  const saveAll = async () => {
    const outcome: AlbumEnrichmentOutcome = {};
    const bodies = [];
    for (const track of tracks) {
      const key = `${track.track_id}:${track.friend_id}`;
      const row = rows[track.track_id];
      const changes = row?.include ? buildEnrichmentChanges(track, row.draft, enrichmentTypes) : {};
      if (Object.keys(changes).length === 0) {
        outcome[key] = { skipped: true };
        continue;
      }
      bodies.push({ track_id: track.track_id, friend_id: track.friend_id, ...changes });
    }
    if (bodies.length === 0) {
      onDone(outcome);
      return;
    }

    setSaving(true);
    try {
      const response = await saveTracksBulk(bodies);
      const errors: Record<string, string> = {};
      const { setTrack } = useTrackStore.getState();
      for (const result of response.results) {
        const key = `${result.track_id}:${result.friend_id}`;
        if (!result.track) {
          errors[result.track_id] = result.error ?? "Failed to save";
          continue;
        }
        const updated = result.track as unknown as Track;
        setTrack(updated);
        outcome[key] = { saved: true };
        if (enrichmentTypes.fetchAudio && !updated.local_audio_url) {
          const appleUrl = updated.apple_music_url ?? null;
          const youtubeUrl = updated.youtube_url ?? null;
          const soundcloudUrl = updated.soundcloud_url ?? null;
          if (appleUrl || youtubeUrl || soundcloudUrl) {
            analyzeTrackAsync({
              track_id: updated.track_id,
              friend_id: updated.friend_id,
              apple_music_url: appleUrl,
              youtube_url: youtubeUrl,
              soundcloud_url: soundcloudUrl,
            }).catch(() => {});
          }
        }
      }
      if (Object.keys(errors).length > 0) {
        // Saved rows stay saved; the failed ones stay here to retry or untick.
        setFailed(errors);
        setRows((current) => {
          const next = { ...current };
          for (const [key, value] of Object.entries(outcome)) {
            const id = key.slice(0, key.lastIndexOf(":"));
            if (value.saved && next[id]) next[id] = { ...next[id], include: false };
          }
          return next;
        });
        toaster.create({
          title: `${Object.keys(errors).length} track${Object.keys(errors).length === 1 ? "" : "s"} not saved`,
          description: Object.values(errors)[0],
          type: "error",
        });
        return;
      }
      onDone(outcome);
    } catch (err) {
      toaster.create({
        title: "Failed to save album",
        description: err instanceof Error ? err.message : String(err),
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  const artworkSrc = first.audio_file_album_art_url || first.album_thumbnail;

  return (
    <Flex direction="column" gap={4}>
      <Flex gap={4} align="flex-start">
        <Cover src={artworkSrc} alt={first.album} size="72px" />
        <Box minW={0}>
          <Text fontWeight="bold" fontSize="lg" lineClamp={2}>
            <AlbumLink releaseId={first.release_id} friendId={first.friend_id}>
              {first.album}
            </AlbumLink>
          </Text>
          <Text color="fg.muted" fontSize="sm">
            <ArtistLink artist={first.artist} credits={first.artists} friendId={first.friend_id} />
            {first.year ? ` (${first.year})` : ""}
          </Text>
          <Flex gap={2} mt={1} wrap="wrap">
            <MetaTag size="sm">{`${tracks.length} tracks`}</MetaTag>
            {toCheck.length > 0 ? (
              <>
                <StatusTag tone="missing" size="sm">{`${toCheck.length} to check`}</StatusTag>
                <Button size="xs" variant="outline" onClick={() => setOnlyCheck((v) => !v)}>
                  {onlyCheck ? "Show all tracks" : `Only show ${toCheck.length} to check`}
                </Button>
              </>
            ) : (
              <StatusTag tone="success" size="sm">
                Nothing to check
              </StatusTag>
            )}
          </Flex>
        </Box>
      </Flex>

      <Box
        as="ul"
        borderWidth="outline"
        borderColor="border.ink"
        boxShadow="md"
        borderRadius="md"
        overflow="clip"
        m={0}
        p={0}
      >
        {tracks.map((track) => {
          const row = rows[track.track_id];
          const collapsed =
            rowSettled(row, enrichmentTypes) && !opened[track.track_id] && !failed[track.track_id];
          if (collapsed && onlyCheck) return null;
          return (
            <React.Fragment key={track.track_id}>
              <AlbumTrackRow
                track={track}
                row={row}
                types={enrichmentTypes}
                collapsed={collapsed}
                onExpand={() => setOpened((current) => ({ ...current, [track.track_id]: true }))}
                onChange={(update) => updateRow(track.track_id, update)}
                onSearch={(kind, query) => searchLinks(track.track_id, kind, query)}
              />
              {failed[track.track_id] && rows[track.track_id]?.include && (
                <Text as="li" listStyleType="none" px={3} pb={2} fontSize="xs" color="fg.error">
                  {failed[track.track_id]}
                </Text>
              )}
            </React.Fragment>
          );
        })}
      </Box>

      <Flex justify="flex-end" gap={3} pb={6} align="center">
        <Text fontSize="xs" color="fg.muted">
          {`${included.length} of ${tracks.length} included`}
        </Text>
        <Button colorPalette="accent" size="sm" onClick={saveAll} loading={saving}>
          Save all
        </Button>
      </Flex>
    </Flex>
  );
}
