"use client";

import React from "react";
import { Box, Button, Flex, Input, Link, Popover, Portal, Stack, Text } from "@chakra-ui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  AlbumExtractedFacts as AlbumExtractedFactsData,
  ExtractedFact,
  ExtractedFactField,
  ExtractedFactUpdate,
} from "@groovenet/contracts";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { SourceTag } from "@/components/ui/RoleTags";
import { useAlbumExtractedFactsQuery } from "@/hooks/useAlbumExtractedFactsQuery";
import { useHousehold } from "@/providers/HouseholdProvider";
import { queryKeys } from "@/lib/queryKeys";
import { updateAlbumExtractedFact } from "@/services/internalApi/albums";

const FIELD_LABELS: Record<ExtractedFactField, string> = {
  scene: "Scene",
  region: "Region",
  vocals: "Vocals",
  instrumentation: "Instruments",
  notable: "Notable",
};
const FIELDS = Object.keys(FIELD_LABELS) as ExtractedFactField[];

/** Where a passage came from, as the popover names it. */
export function sourceLabel(fact: Pick<ExtractedFact, "source" | "source_name">): string {
  if (fact.source === "discogs_notes") return "Discogs release notes";
  if (fact.source === "wikipedia_album") return "Wikipedia, about the album";
  return `Wikipedia, about ${fact.source_name ?? "the artist"}`;
}

const external = { target: "_blank", rel: "noopener noreferrer" } as const;

// Two columns from md, like "About this record": the field, then its values.
const rowGrid = {
  display: "grid",
  gridTemplateColumns: { base: "1fr", md: "minmax(120px, 160px) 1fr" },
  columnGap: 4,
  rowGap: { base: 1, md: 0 },
} as const;

type Change = (fact: ExtractedFact, change: ExtractedFactUpdate) => void;

function FactValue({
  fact,
  isOwner,
  busy,
  onChange,
}: {
  fact: ExtractedFact;
  isOwner: boolean;
  busy: boolean;
  onChange?: Change;
}) {
  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(fact.value);
  const hidden = fact.status === "hidden";
  if (editing) {
    const save = () => {
      const value = draft.trim();
      if (value && value !== fact.value) onChange?.(fact, { value });
      setEditing(false);
    };
    return (
      <Flex
        as="form"
        gap={2}
        align="center"
        wrap="wrap"
        onSubmit={(e: React.FormEvent) => {
          e.preventDefault();
          save();
        }}
      >
        <Input
          size="sm"
          fontSize="md"
          maxW="420px"
          flex="1 1 200px"
          value={draft}
          maxLength={300}
          aria-label={`Edit ${FIELD_LABELS[fact.field].toLowerCase()}`}
          autoFocus
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(false);
          }}
        />
        <Button size="xs" type="submit" loading={busy} disabled={!draft.trim()}>
          Save
        </Button>
        <Button size="xs" variant="ghost" color="fg.muted" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </Flex>
    );
  }
  // Hover opens it with a mouse; a tap or click opens it anywhere (phones).
  const hover = (next: boolean) => (e: React.PointerEvent) => {
    if (e.pointerType === "mouse") setOpen(next);
  };
  return (
    <Popover.Root
      open={open}
      onOpenChange={(d) => setOpen(d.open)}
      positioning={{ placement: "bottom-start" }}
      lazyMount
      unmountOnExit
    >
      <Flex as="span" display="inline-flex" align="center" gap={1.5} wrap="wrap">
        <Popover.Trigger asChild>
          <Box
            as="button"
            textAlign="start"
            fontSize="sm"
            lineHeight="22px"
            minH={{ base: "32px", md: "auto" }}
            color={hidden ? "fg.muted" : "fg"}
            textDecoration={hidden ? "line-through" : "underline"}
            textDecorationStyle={hidden ? "solid" : "dotted"}
            textUnderlineOffset="3px"
            cursor="pointer"
            aria-label={`${fact.value}: extracted, show source`}
            onPointerEnter={hover(true)}
            onPointerLeave={hover(false)}
          >
            {fact.value}
          </Box>
        </Popover.Trigger>
        {fact.status === "edited" ? (
          <SourceTag size="xs" stroke="dashed">
            Edited
          </SourceTag>
        ) : null}
        {hidden ? (
          <SourceTag size="xs" stroke="dotted">
            Hidden
          </SourceTag>
        ) : null}
      </Flex>
      <Portal>
        <Popover.Positioner>
          <Popover.Content maxW="min(360px, calc(100vw - 32px))" data-testid="fact-passage">
            <Popover.Body>
              <Stack gap={2}>
                <SectionLabel variant="overline" level={3}>
                  Extracted from {sourceLabel(fact)}
                </SectionLabel>
                <Text as="blockquote" fontSize="sm" lineHeight="20px" fontStyle="italic">
                  “{fact.passage}”
                </Text>
                {fact.status === "edited" ? (
                  <Text fontSize="xs" color="fg.muted">
                    Extracted as “{fact.extracted_value}”
                  </Text>
                ) : null}
                {fact.source_url ? (
                  <Link href={fact.source_url} fontSize="xs" {...external}>
                    Read the article
                  </Link>
                ) : null}
                {isOwner && onChange ? (
                  <Flex gap={1} wrap="wrap" ms={-2}>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        setDraft(fact.value);
                        setOpen(false);
                        setEditing(true);
                      }}
                    >
                      Edit
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      loading={busy}
                      onClick={() => onChange(fact, { hidden: !hidden })}
                    >
                      {hidden ? "Show" : "Hide"}
                    </Button>
                    {fact.status === "edited" ? (
                      <Button
                        size="xs"
                        variant="ghost"
                        color="fg.muted"
                        loading={busy}
                        onClick={() => onChange(fact, { value: null })}
                      >
                        Reset
                      </Button>
                    ) : null}
                  </Flex>
                ) : null}
              </Stack>
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

/**
 * The block from loaded facts; renders nothing when there is nothing to show.
 * Hidden facts are listed for the owner only. Each value opens its source
 * passage; stored facts stay visible after extraction is turned off.
 */
export function AlbumExtractedFactsView({
  data,
  isOwner,
  busy = false,
  onChange,
}: {
  data: AlbumExtractedFactsData | null | undefined;
  isOwner: boolean;
  busy?: boolean;
  onChange?: Change;
}) {
  if (!data) return null;
  const shown = data.facts.filter((f) => isOwner || f.status !== "hidden");
  if (shown.length === 0) return null;
  const model = data.extraction?.model;
  return (
    <Stack as="section" gap={3} aria-labelledby="extracted-facts-heading">
      <SectionHeading id="extracted-facts-heading" minH="36px" meta="Local model">
        Extracted facts
      </SectionHeading>
      <Box
        borderWidth="outline"
        borderColor="border.ink"
        boxShadow="md"
        borderRadius="md"
        overflow="clip"
        data-testid="extracted-facts"
      >
        {FIELDS.map((field) => {
          const facts = shown.filter((f) => f.field === field);
          if (facts.length === 0) return null;
          return (
            <Box
              key={field}
              {...rowGrid}
              px={{ base: 3, md: 4 }}
              py={2.5}
              borderTopWidth="rule"
              borderColor="border"
              _first={{ borderTopWidth: 0 }}
            >
              <Text fontSize="sm" lineHeight="22px" color="fg.muted">
                {FIELD_LABELS[field]}
              </Text>
              <Stack
                as="ul"
                listStyleType="none"
                gap={field === "notable" ? 1.5 : 0}
                direction={field === "instrumentation" ? "row" : "column"}
                wrap="wrap"
                columnGap={3}
              >
                {facts.map((fact) => (
                  <Box as="li" key={fact.id}>
                    <FactValue fact={fact} isOwner={isOwner} busy={busy} onChange={onChange} />
                  </Box>
                ))}
              </Stack>
            </Box>
          );
        })}
      </Box>
      <Text fontSize="xs" color="fg.muted">
        Extracted{model ? ` by ${model}` : ""} from the album&apos;s Discogs notes and Wikipedia
        text. Tap or hover a value for the passage it came from.
        {data.extraction_available ? "" : " Extraction is off; these were extracted earlier."}
      </Text>
    </Stack>
  );
}

/** "Extracted facts" on the album page (#1334): local-model facts with their sources, opt-in. */
export default function AlbumExtractedFacts({
  releaseId,
  friendId,
}: {
  releaseId: string;
  friendId: number;
}) {
  const { data } = useAlbumExtractedFactsQuery(releaseId, friendId);
  const { data: household } = useHousehold();
  const cache = useQueryClient();
  const mutation = useMutation({
    mutationFn: ({ fact, change }: { fact: ExtractedFact; change: ExtractedFactUpdate }) =>
      updateAlbumExtractedFact(releaseId, friendId, fact.id, change),
    onSuccess: (next) =>
      cache.setQueryData(queryKeys.albumExtractedFacts(releaseId, friendId), next),
  });
  return (
    <AlbumExtractedFactsView
      data={data}
      isOwner={Boolean(household?.current?.is_owner)}
      busy={mutation.isPending}
      onChange={(fact, change) => mutation.mutate({ fact, change })}
    />
  );
}
