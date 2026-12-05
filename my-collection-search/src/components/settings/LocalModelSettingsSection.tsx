"use client";

import React from "react";
import { Box, Switch, Text, VStack, VisuallyHidden } from "@chakra-ui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useHousehold } from "@/providers/HouseholdProvider";
import { queryKeys } from "@/lib/queryKeys";
import { fetchLocalModelSettings, updateLocalModelSettings } from "@/services/internalApi/settings";
import SettingsRow from "./SettingsRow";

export const LOCAL_MODEL_INTRO =
  "Album facts (scene, region, vocals, instruments, notable facts) pulled out of the Discogs notes and Wikipedia text already stored, by a model running on your own network. Every fact shows the passage it came from.";

/**
 * Settings → Local model (#1334). Off by default, and unavailable until the
 * install sets OLLAMA_URL to a loopback or private-network address: album text
 * is never sent anywhere else.
 */
export default function LocalModelSettingsSection(): React.JSX.Element {
  const { data: household } = useHousehold();
  const isOwner = Boolean(household?.current?.is_owner);
  const cache = useQueryClient();
  const query = useQuery({ queryKey: queryKeys.localModel(), queryFn: fetchLocalModelSettings });
  const mutation = useMutation({
    mutationFn: updateLocalModelSettings,
    onSuccess: (data) => cache.setQueryData(queryKeys.localModel(), data),
  });
  if (!query.data) {
    return (
      <Text role={query.error ? "alert" : "status"}>{query.error?.message ?? "Loading…"}</Text>
    );
  }
  const { enabled, configured, model, unavailable_reason } = query.data;
  return (
    <VStack align="stretch" gap={0}>
      <SettingsRow
        label="Extract album facts"
        help={
          <>
            When on, <code>groovenet albums extract-facts</code> sends each album&apos;s stored text
            to the local model and keeps only facts whose passage is found in that text. Nothing
            runs on a page view. Facts already extracted stay on album pages when this is off.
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
            <VisuallyHidden>Extract album facts </VisuallyHidden>
            {enabled ? "On" : "Off"}
          </Switch.Label>
        </Switch.Root>
      </SettingsRow>
      {mutation.error ? (
        <Text role="alert" color="fg.error" fontSize="sm" pb={2}>
          {mutation.error.message}
        </Text>
      ) : null}
      <Box borderTopWidth="rule" borderColor="border" py={4} data-testid="local-model-status">
        <Text fontSize="md" lineHeight="24px" fontWeight="semibold">
          Model
        </Text>
        <Text mt={2} fontSize="sm" lineHeight="20px">
          <Text as="span" fontFamily="mono">
            {model}
          </Text>{" "}
          ·{" "}
          {configured
            ? "Ollama is configured"
            : `Unavailable: ${unavailable_reason ?? "Ollama is not configured"}`}
        </Text>
        <Text mt={3} fontSize="sm" lineHeight="20px" color="fg.muted" maxW="620px">
          Set <code>OLLAMA_URL</code> to an Ollama server on this machine or your network (from
          Docker, <code>http://host.docker.internal:11434</code>); public addresses are refused, so
          album text never leaves your network. No cloud model is used. Expect several seconds per
          album; the backfill prints an estimate before it starts.
        </Text>
      </Box>
    </VStack>
  );
}
