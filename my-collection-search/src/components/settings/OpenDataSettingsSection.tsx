"use client";

import React from "react";
import { Box, Switch, Text, VStack, VisuallyHidden } from "@chakra-ui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useHousehold } from "@/providers/HouseholdProvider";
import { queryKeys } from "@/lib/queryKeys";
import { fetchOpenDataSettings, updateOpenDataSettings } from "@/services/internalApi/settings";
import SettingsRow from "./SettingsRow";

export const OPEN_DATA_INTRO =
  "Artist and album context from open sources: Wikipedia summaries, Wikidata and MusicBrainz identifiers, and freely licensed artist photos from Wikimedia Commons, always shown with their source and licence.";

/**
 * Settings → Open data (#1333). Off by default: nothing is fetched from these
 * sites until the owner turns it on, and the list says exactly which ones.
 */
export default function OpenDataSettingsSection(): React.JSX.Element {
  const { data: household } = useHousehold();
  const isOwner = Boolean(household?.current?.is_owner);
  const cache = useQueryClient();
  const query = useQuery({ queryKey: queryKeys.openData(), queryFn: fetchOpenDataSettings });
  const mutation = useMutation({
    mutationFn: updateOpenDataSettings,
    onSuccess: (data) => cache.setQueryData(queryKeys.openData(), data),
  });
  if (!query.data) {
    return (
      <Text role={query.error ? "alert" : "status"}>{query.error?.message ?? "Loading…"}</Text>
    );
  }
  const { enabled, sites } = query.data;
  return (
    <VStack align="stretch" gap={0}>
      <SettingsRow
        label="Fetch from open sources"
        help={
          <>
            When on, <code>groovenet artists context-backfill</code> matches artists through the
            Wikipedia links Discogs already lists, then{" "}
            <code>groovenet albums context-backfill</code> finds their albums in each artist&apos;s
            Wikidata discography. Turning it off stops every request; what was already fetched stays
            on artist and album pages, where it can be hidden.
            {isOwner ? null : " Only the owner profile can change this."}
          </>
        }
      >
        <Switch.Root
          size="sm"
          checked={enabled}
          disabled={!isOwner || mutation.isPending}
          onCheckedChange={(details) => mutation.mutate(details.checked)}
        >
          <Switch.HiddenInput />
          <Switch.Control />
          <Switch.Label fontSize="sm">
            <VisuallyHidden>Fetch from open sources </VisuallyHidden>
            {enabled ? "On" : "Off"}
          </Switch.Label>
        </Switch.Root>
      </SettingsRow>
      {mutation.error ? (
        <Text role="alert" color="fg.error" fontSize="sm" pb={2}>
          {mutation.error.message}
        </Text>
      ) : null}
      <Box borderTopWidth="rule" borderColor="border" py={4} data-testid="open-data-sites">
        <Text fontSize="md" lineHeight="24px" fontWeight="semibold">
          Sites it contacts
        </Text>
        <VStack as="ul" align="stretch" gap={1} mt={2} listStyleType="none">
          {sites.map((site) => (
            <Text as="li" key={site.name} fontSize="sm" lineHeight="20px">
              <Text as="span" fontWeight="semibold">
                {site.name}
              </Text>{" "}
              <Text as="span" fontFamily="mono" color="fg.muted">
                {site.host}
              </Text>{" "}
              · {site.purpose}
            </Text>
          ))}
        </VStack>
        <Text mt={3} fontSize="sm" lineHeight="20px" color="fg.muted" maxW="620px">
          Requests carry a generic Groovenet User-Agent and nothing about you. MusicBrainz is asked
          at most once a second. Bandcamp is never contacted: its link, when Discogs has one, is
          shown as a link only. Photos are stored with your covers and included in backups.
        </Text>
      </Box>
    </VStack>
  );
}
