"use client";
import { Box, Flex, Text } from "@chakra-ui/react";
import type { WrapperSession as WrapperSessionInfo } from "@groovenet/contracts";
import { StatusTag } from "@/components/ui/RoleTags";

const LABELS = {
  signed_in: "signed in",
  signed_out: "signed out",
  unreachable: "unreachable",
  unknown: "not reporting",
} as const;

const HINTS: Partial<Record<WrapperSessionInfo["state"], string>> = {
  signed_out:
    "Lossless downloads are coming down as AAC. Run just wrapper-login, then queue them again.",
  unreachable: "Lossless downloads are coming down as AAC. Check that the wrapper is running.",
  unknown: "The download worker has stopped reporting the wrapper session.",
};

/** The Wrapper v2 session the download worker last saw (#1392). Rendered only when one is reported. */
export default function WrapperSession({ session }: { session: WrapperSessionInfo }) {
  const hint = HINTS[session.state];
  return (
    <Flex
      aria-label="Wrapper session"
      mt={6}
      p={4}
      gap={4}
      justify="space-between"
      align="start"
      borderWidth="outline"
      borderColor="border.ink"
      boxShadow="md"
      borderRadius="md"
    >
      <Box>
        <Text fontWeight="bold">Lossless wrapper</Text>
        {hint ? (
          <Text fontSize="xs" color="fg.muted">
            {hint}
          </Text>
        ) : null}
        {session.checked_at ? (
          <Text fontFamily="mono" fontSize="xs" color="fg.muted">
            Last checked {new Date(session.checked_at).toLocaleString()}
          </Text>
        ) : null}
      </Box>
      <StatusTag
        tone={
          session.state === "signed_in"
            ? "neutral"
            : session.state === "unknown"
              ? "analysis"
              : "missing"
        }
      >
        {LABELS[session.state]}
      </StatusTag>
    </Flex>
  );
}
