"use client";
import { SectionHeading } from "@/components/ui/SectionHeading";
import React, { useEffect, useMemo, useState } from "react";
import { Box, Flex, Text, Button, Progress, Separator } from "@chakra-ui/react";
import { MetaTag } from "@/components/ui/RoleTags";
import { Checkbox } from "@chakra-ui/react";
import { useRouter } from "next/navigation";
import { FiX } from "react-icons/fi";
import PageHeader from "@/components/layout/PageHeader";
import { albumReleaseOf, useEnrichmentStore, type EnrichmentTypes } from "@/stores/enrichmentStore";
import { useTrackStore } from "@/stores/trackStore";
import { useTrack } from "@/hooks/useTrack";
import { saveTrack, analyzeTrackAsync, fetchTracksByIds } from "@/services/internalApi/tracks";
import type { Track } from "@/types/track";
import { fetchAiPromptSettings } from "@/services/internalApi/settings";
import type { TrackEditFormProps } from "@/components/track-edit/types";
import ApiKeyNotice from "@/components/settings/ApiKeyNotice";
import EnrichmentTrackStep from "./EnrichmentTrackStep";
import { analytics } from "@/lib/analytics/client";
import { useEnrichSessionEnd, type Phase } from "./useEnrichSessionEnd";
import EnrichmentAlbumView, { type AlbumEnrichmentOutcome } from "./EnrichmentAlbumView";
import { clearEnrichmentLookups, prefetchTrackLookups } from "@/lib/enrichment/lookups";

/** How many tracks ahead track mode starts loading (#1390). */
const PREFETCH_AHEAD = 2;

function CurrentTrackStep({
  trackId,
  friendId,
  enrichmentTypes,
  aiPrompt,
  onSave,
  onSkip,
}: {
  trackId: string;
  friendId: number;
  enrichmentTypes: EnrichmentTypes;
  aiPrompt: string;
  onSave: (changes: Partial<TrackEditFormProps>) => Promise<void>;
  onSkip: () => void;
}) {
  const track = useTrack(trackId, friendId);
  if (!track) return <Text color="fg.muted">Loading track...</Text>;
  return (
    <EnrichmentTrackStep
      key={`${trackId}:${friendId}`}
      track={track}
      enrichmentTypes={enrichmentTypes}
      aiPrompt={aiPrompt}
      onSave={onSave}
      onSkip={onSkip}
    />
  );
}

export default function EnrichmentWizard() {
  const router = useRouter();
  const { queue, enrichmentTypes, results, setEnrichmentTypes, markResult } = useEnrichmentStore();
  const { setTrack } = useTrackStore();

  const [phase, setPhase] = useState<Phase>("setup");
  const [currentIndex, setCurrentIndex] = useState(0);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiPromptReady, setAiPromptReady] = useState(false);

  const friendId = queue[0]?.friendId;
  const albumReleaseId = albumReleaseOf(queue);

  useEffect(() => {
    if (!friendId) return;
    fetchAiPromptSettings({ friend_id: friendId })
      .then((data) => {
        if (typeof data.prompt === "string") setAiPrompt(data.prompt);
      })
      .catch(() => {})
      .finally(() => setAiPromptReady(true));
  }, [friendId]);

  // Prefetched lookups belong to this session only.
  useEffect(() => () => clearEnrichmentLookups(), []);

  // Every queued track in the store, in queue order, once loaded (#1390).
  const trackMap = useTrackStore((state) => state.tracks);
  const queueTracks = useMemo(
    () =>
      queue
        .map((item) => trackMap.get(`${item.trackId}:${item.friendId}`))
        .filter((track): track is NonNullable<typeof track> => !!track),
    [queue, trackMap],
  );
  const allLoaded = queueTracks.length === queue.length;

  // Load whatever the queue names that the store doesn't hold yet, in one request.
  useEffect(() => {
    if (phase !== "enriching" || allLoaded) return;
    const missing = queue.filter(
      (item) => !useTrackStore.getState().getTrack(item.trackId, item.friendId),
    );
    if (missing.length === 0) return;
    fetchTracksByIds(missing.map((item) => ({ track_id: item.trackId, friend_id: item.friendId })))
      .then((tracks) => useTrackStore.getState().setTracks(tracks))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // Keyboard shortcuts
  useEffect(() => {
    if (phase !== "enriching") return;
    const handler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowLeft") {
        setCurrentIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [phase]);

  const current = queue[currentIndex];
  const isLast = currentIndex >= queue.length - 1;
  const isDone = currentIndex >= queue.length;

  // Track mode: start the next tracks' lookups while this one is reviewed, so
  // Save & Next lands on results instead of a spinner (#1390).
  useEffect(() => {
    if (phase !== "enriching" || albumReleaseId) return;
    for (const item of queue.slice(currentIndex + 1, currentIndex + 1 + PREFETCH_AHEAD)) {
      const track = trackMap.get(`${item.trackId}:${item.friendId}`);
      if (track) prefetchTrackLookups(track, enrichmentTypes, aiPrompt);
    }
  }, [phase, albumReleaseId, queue, currentIndex, trackMap, enrichmentTypes, aiPrompt]);

  const finishAlbum = (outcome: AlbumEnrichmentOutcome) => {
    for (const [key, result] of Object.entries(outcome)) markResult(key, result);
    setPhase("done");
  };

  useEffect(() => {
    if (phase === "enriching" && isDone) {
      setPhase("done");
    }
  }, [isDone, phase]);

  const handleSave = async (changes: Partial<TrackEditFormProps>) => {
    if (!current) return;
    const track = useTrackStore.getState().getTrack(current.trackId, current.friendId);
    if (!track) return;
    const updated = await saveTrack({
      track_id: track.track_id,
      friend_id: track.friend_id,
      ...changes,
    });
    setTrack(updated);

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

    markResult(`${current.trackId}:${current.friendId}`, { saved: true });
    setCurrentIndex((i) => i + 1);
  };

  const handleSkip = () => {
    if (!current) return;
    markResult(`${current.trackId}:${current.friendId}`, { skipped: true });
    setCurrentIndex((i) => i + 1);
  };

  const savedCount = Object.values(results).filter((r) => r.saved).length;
  const skippedCount = Object.values(results).filter((r) => r.skipped).length;
  useEnrichSessionEnd(phase, queue.length, savedCount, skippedCount);

  const startEnrichment = () => {
    analytics.track("enrich_session_started", {
      track_count: queue.length,
      llm: enrichmentTypes.llm,
      apple_music: enrichmentTypes.appleMusic,
      youtube: enrichmentTypes.youtube,
      fetch_audio: enrichmentTypes.fetchAudio,
    });
    setPhase("enriching");
  };

  if (phase === "setup") {
    return (
      <>
        <PageHeader>
          <PageHeader.Title meta={`${queue.length} track${queue.length !== 1 ? "s" : ""}`}>
            Enrich
          </PageHeader.Title>
          <PageHeader.Actions />
        </PageHeader>
        <Flex direction="column" gap={6} maxW="lg" mx="auto" px={4}>
          <Text color="fg.muted" fontSize="sm">
            Choose what data to fetch for each track. You can review and edit each result before
            saving.
          </Text>

          <Box
            borderWidth="outline"
            borderColor="border.ink"
            boxShadow="sm"
            p={5}
            borderRadius="md"
          >
            <ApiKeyNotice keys={["youtube"]} />
            <SectionHeading mb={4}>Data sources</SectionHeading>
            <Flex direction="column" gap={4}>
              <Flex justify="space-between" align="center">
                <Box>
                  <Text fontSize="sm" fontWeight="medium">
                    AI Metadata
                  </Text>
                  <Text fontSize="xs" color="fg.muted">
                    Genres from your taxonomy, descriptors and notes. A web search per track, or one
                    for a whole album. Off by default.
                  </Text>
                </Box>
                <Checkbox.Root
                  checked={enrichmentTypes.llm}
                  onChange={() => setEnrichmentTypes({ llm: !enrichmentTypes.llm })}
                >
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                </Checkbox.Root>
              </Flex>
              <Separator />
              <Flex justify="space-between" align="center">
                <Box>
                  <Text fontSize="sm" fontWeight="medium">
                    Apple Music
                  </Text>
                  <Text fontSize="xs" color="fg.muted">
                    Match to Apple Music for streaming URL and duration
                  </Text>
                </Box>
                <Checkbox.Root
                  checked={enrichmentTypes.appleMusic}
                  onChange={() => setEnrichmentTypes({ appleMusic: !enrichmentTypes.appleMusic })}
                >
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                </Checkbox.Root>
              </Flex>
              <Separator />
              <Flex justify="space-between" align="center">
                <Box>
                  <Text fontSize="sm" fontWeight="medium">
                    YouTube
                  </Text>
                  <Text fontSize="xs" color="fg.muted">
                    Match to a YouTube video for audio download
                  </Text>
                </Box>
                <Checkbox.Root
                  checked={enrichmentTypes.youtube}
                  onChange={() => setEnrichmentTypes({ youtube: !enrichmentTypes.youtube })}
                >
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                </Checkbox.Root>
              </Flex>
              <Separator />
              <Flex justify="space-between" align="center">
                <Box>
                  <Text fontSize="sm" fontWeight="medium">
                    Fetch audio
                  </Text>
                  <Text fontSize="xs" color="fg.muted">
                    Enqueue each saved track for audio download immediately
                  </Text>
                </Box>
                <Checkbox.Root
                  checked={enrichmentTypes.fetchAudio}
                  onChange={() => setEnrichmentTypes({ fetchAudio: !enrichmentTypes.fetchAudio })}
                >
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                </Checkbox.Root>
              </Flex>
            </Flex>
          </Box>

          <Flex justify="space-between">
            <Button variant="ghost" onClick={() => router.back()}>
              Cancel
            </Button>
            <Button
              colorPalette="accent"
              onClick={startEnrichment}
              disabled={
                !enrichmentTypes.llm && !enrichmentTypes.appleMusic && !enrichmentTypes.youtube
              }
            >
              Start Enrichment →
            </Button>
          </Flex>
        </Flex>
      </>
    );
  }

  if (phase === "done") {
    return (
      <>
        <PageHeader>
          <PageHeader.Title meta="Done">Enrich</PageHeader.Title>
          <PageHeader.Actions />
        </PageHeader>
        <Flex direction="column" gap={6} maxW="lg" mx="auto" px={4} align="center">
          <Flex gap={6}>
            <Box textAlign="center">
              <Text fontSize="3xl" fontWeight="bold" color="fg.success">
                {savedCount}
              </Text>
              <Text fontSize="sm" color="fg.muted">
                saved
              </Text>
            </Box>
            <Box textAlign="center">
              <Text fontSize="3xl" fontWeight="bold" color="fg.muted">
                {skippedCount}
              </Text>
              <Text fontSize="sm" color="fg.muted">
                skipped
              </Text>
            </Box>
          </Flex>
          <Button colorPalette="accent" onClick={() => router.push("/tracks")}>
            Back to tracks
          </Button>
        </Flex>
      </>
    );
  }

  if (albumReleaseId) {
    return (
      <>
        <PageHeader>
          <PageHeader.Title meta={`Album · ${queue.length} tracks`}>Enrich</PageHeader.Title>
          <PageHeader.Actions
            actions={[{ label: "Exit", icon: <FiX />, onClick: () => router.push("/tracks") }]}
          />
        </PageHeader>
        <Flex direction="column" maxW="3xl" mx="auto" px={4} w="full">
          {allLoaded ? (
            <EnrichmentAlbumView
              tracks={queueTracks as Track[]}
              enrichmentTypes={enrichmentTypes}
              aiPrompt={aiPrompt}
              aiPromptReady={aiPromptReady}
              onDone={finishAlbum}
            />
          ) : (
            <Text color="fg.muted">Loading tracks...</Text>
          )}
        </Flex>
      </>
    );
  }

  // Enriching phase
  const progress = queue.length > 0 ? (currentIndex / queue.length) * 100 : 0;

  return (
    <>
      <PageHeader>
        <PageHeader.Title meta={`${Math.min(currentIndex + 1, queue.length)} of ${queue.length}`}>
          Enrich
        </PageHeader.Title>
        <PageHeader.Actions
          actions={[{ label: "Exit", icon: <FiX />, onClick: () => router.push("/tracks") }]}
        />
      </PageHeader>
      <Flex direction="column" maxW="2xl" mx="auto" px={4}>
        {/* Header */}
        <Flex align="center" justify="space-between" mb={2}>
          <Flex align="center" gap={3}>
            <MetaTag size="sm">{savedCount} saved</MetaTag>
            {skippedCount > 0 && <MetaTag size="sm">{skippedCount} skipped</MetaTag>}
          </Flex>
          <Button
            size="xs"
            variant="ghost"
            display={{ base: "none", md: "inline-flex" }}
            onClick={() => router.push("/tracks")}
          >
            Exit
          </Button>
        </Flex>

        <Progress.Root value={progress} mb={6} size="sm">
          <Progress.Track>
            <Progress.Range />
          </Progress.Track>
        </Progress.Root>

        {/* Navigation arrows */}
        <Flex justify="space-between" mb={4}>
          <Button
            size="xs"
            variant="ghost"
            disabled={currentIndex === 0}
            onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
          >
            ← Prev
          </Button>
          <Text fontSize="xs" color="fg.subtle">
            {isLast ? "Last track" : `${queue.length - currentIndex - 1} remaining`}
          </Text>
        </Flex>

        {current && (
          <CurrentTrackStep
            key={`${current.trackId}:${current.friendId}`}
            trackId={current.trackId}
            friendId={current.friendId}
            enrichmentTypes={enrichmentTypes}
            aiPrompt={aiPrompt}
            onSave={handleSave}
            onSkip={handleSkip}
          />
        )}
      </Flex>
    </>
  );
}
