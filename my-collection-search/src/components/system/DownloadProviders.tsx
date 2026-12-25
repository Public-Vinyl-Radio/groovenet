"use client";
import { Box, Flex, Text } from "@chakra-ui/react";
import type { ProviderStatus } from "@groovenet/contracts";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { StatusTag } from "@/components/ui/RoleTags";

const TONES = {
  ok: "neutral",
  degraded: "analysis",
  down: "missing",
  incompatible: "missing",
} as const;

/** "signed_out" → "signed out": a provider's own words, shown as it sent them. */
const words = (value: string) => value.replace(/_/g, " ");

/** True when a provider reports the wrapper's session, which this section then shows. */
export const reportsWrapperSession = (providers: ProviderStatus[] | undefined) =>
  (providers ?? []).some((p) => p.health.checks?.some((check) => check.id === "session"));

/**
 * One row per download provider (#1676): name and version, state, how long since it last
 * checked in, queue depth and the checks it reports, such as the Apple Music session.
 * Nothing here knows what a provider is for; what a check means is the provider's to say.
 */
export default function DownloadProviders({ providers }: { providers: ProviderStatus[] }) {
  return (
    <Box as="section" aria-label="Download providers" mt={6}>
      <SectionLabel variant="strip" mb={4}>
        DOWNLOAD PROVIDERS
      </SectionLabel>
      <Box
        borderWidth="outline"
        borderColor="border.ink"
        boxShadow="md"
        borderRadius="md"
        overflow="clip"
      >
        {providers.map((p) => (
          <Flex
            key={p.id}
            data-provider={p.id}
            gap={4}
            p={4}
            justify="space-between"
            align="start"
            borderBottomWidth="rule"
            borderColor="border"
          >
            <Box minW={0}>
              <Text fontWeight="bold">
                {p.name}{" "}
                <Text
                  as="span"
                  fontFamily="mono"
                  fontSize="xs"
                  fontWeight="normal"
                  color="fg.muted"
                >
                  {p.version}
                </Text>
              </Text>
              {p.detail ? (
                <Text fontSize="xs" color="fg.muted">
                  {p.detail}
                </Text>
              ) : null}
              {(p.health.checks ?? []).map((check) => (
                <Text key={check.id} fontSize="xs" color="fg.muted">
                  {check.label}: {words(check.state)}
                </Text>
              ))}
              <Text fontFamily="mono" fontSize="xs" color="fg.muted">
                Heartbeat {p.heartbeat_age_seconds} s ago · queue {p.queue_depth}
                {p.enabled ? "" : " · disabled"}
                {p.routable ? "" : " · not routed"}
              </Text>
            </Box>
            <StatusTag tone={TONES[p.state]}>{p.state}</StatusTag>
          </Flex>
        ))}
      </Box>
    </Box>
  );
}
