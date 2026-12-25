"use client";

import React from "react";
import { Box, Button, Flex, Spinner, Stack, Text } from "@chakra-ui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ImportCandidate, ImportOffer } from "@groovenet/contracts";
import PageContainer from "@/components/layout/PageContainer";
import PageHeader from "@/components/layout/PageHeader";
import HeaderMenu, { type HeaderMenuEntry } from "@/components/layout/HeaderMenu";
import { MetaTag, StatusTag } from "@/components/ui/RoleTags";
import { fetchImports, resolveImport, scanImports } from "@/services/internalApi/imports";

const REASONS: Record<string, string> = {
  no_match: "No track matched",
  ambiguous: "More than one track could match",
  has_audio: "The track already has audio",
};

function describe(offer: ImportOffer): string {
  const { artist, title, album } = offer.tags;
  const name = [artist, title].filter(Boolean).join(" - ");
  return name || album || offer.path;
}

function CandidateRow({
  candidate,
  busy,
  onAttach,
}: {
  candidate: ImportCandidate;
  busy: boolean;
  onAttach: (policy: "fill" | "replace") => void;
}) {
  return (
    <Flex gap={2} alignItems="center" justifyContent="space-between" flexWrap="wrap">
      <Text fontSize="sm">
        {candidate.artist} - {candidate.title}
        <Text as="span" color="fg.muted">
          {" "}
          {[candidate.album, candidate.position].filter(Boolean).join(" · ")}
        </Text>
      </Text>
      {candidate.has_audio ? (
        <Button size="xs" variant="outline" disabled={busy} onClick={() => onAttach("replace")}>
          Replace its audio
        </Button>
      ) : (
        <Button size="xs" variant="outline" disabled={busy} onClick={() => onAttach("fill")}>
          Attach here
        </Button>
      )}
    </Flex>
  );
}

function OfferRow({
  offer,
  busy,
  onResolve,
}: {
  offer: ImportOffer;
  busy: boolean;
  onResolve: (body: Parameters<typeof resolveImport>[1]) => void;
}) {
  const settled = offer.status === "accepted";
  return (
    <Stack gap={2} p={3} data-testid="import-offer">
      <Flex gap={2} alignItems="center" flexWrap="wrap">
        <Text fontWeight="medium">{describe(offer)}</Text>
        <StatusTag tone={offer.status === "failed" ? "missing" : "neutral"}>
          {offer.status}
        </StatusTag>
        <MetaTag>{offer.format}</MetaTag>
      </Flex>
      <Text fontSize="sm" color="fg.muted" wordBreak="break-all">
        {offer.path}
      </Text>
      {offer.status === "review" && offer.reason && (
        <Text fontSize="sm">{REASONS[offer.reason] ?? offer.reason}</Text>
      )}
      {offer.status === "failed" && offer.error && <Text fontSize="sm">{offer.error}</Text>}
      {settled && <Text fontSize="sm">Waiting for the provider to copy it.</Text>}
      {!settled && (
        <Stack gap={1}>
          {offer.candidates.map((candidate) => (
            <CandidateRow
              key={candidate.track_id}
              candidate={candidate}
              busy={busy}
              onAttach={(policy) =>
                onResolve({ action: "attach", track_id: candidate.track_id, policy })
              }
            />
          ))}
          <Box>
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => onResolve({ action: "skip" })}
            >
              Skip
            </Button>
          </Box>
        </Stack>
      )}
    </Stack>
  );
}

export default function ImportsPage() {
  const queryClient = useQueryClient();
  const { data, isLoading, isError } = useQuery({
    queryKey: ["imports"],
    queryFn: fetchImports,
    refetchInterval: 10_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["imports"] });
  const resolve = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Parameters<typeof resolveImport>[1] }) =>
      resolveImport(id, body),
    onSuccess: refresh,
  });
  const scan = useMutation({ mutationFn: scanImports });

  const menuEntries: HeaderMenuEntry[] = [
    {
      type: "action",
      value: "scan",
      label: "Scan now",
      onSelect: () => scan.mutate(),
    },
  ];
  const results = data?.results ?? [];
  const review = data?.counts.review ?? 0;

  return (
    <PageContainer>
      <PageHeader list>
        <PageHeader.Title meta={`${review} to review · ${data?.counts.attached ?? 0} imported`}>
          Imports
        </PageHeader.Title>
        <PageHeader.Actions
          desktop={<HeaderMenu label="Imports actions" entries={menuEntries} />}
          phone={<HeaderMenu label="Imports actions" entries={menuEntries} placement="phone" />}
        />
      </PageHeader>
      {scan.data && !scan.data.requested && (
        <Text fontSize="sm" color="fg.muted" mb={3}>
          No import provider is running. Start the watch folder with the imports profile.
        </Text>
      )}
      {scan.data?.requested && (
        <Text fontSize="sm" color="fg.muted" mb={3}>
          Scan requested. New files appear here within a minute.
        </Text>
      )}
      {isLoading ? (
        <Spinner />
      ) : isError ? (
        <Text color="fg.muted">Could not load imports.</Text>
      ) : results.length === 0 ? (
        <Text color="fg.muted">
          {data?.provider_registered
            ? "Nothing to review."
            : "No import provider has registered. Set IMPORT_DIR and start the imports profile."}
        </Text>
      ) : (
        <Box borderWidth="1px" borderColor="border" divideY="1px">
          {results.map((offer) => (
            <OfferRow
              key={offer.id}
              offer={offer}
              busy={resolve.isPending}
              onResolve={(body) => resolve.mutate({ id: offer.id, body })}
            />
          ))}
        </Box>
      )}
    </PageContainer>
  );
}
