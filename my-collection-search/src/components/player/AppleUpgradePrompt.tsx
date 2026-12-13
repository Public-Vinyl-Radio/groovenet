"use client";

import { Box, Button, Flex, Text } from "@chakra-ui/react";
import type { Track } from "@/types/track";
import { useAppleUpgrade } from "@/hooks/useAppleUpgrade";
import { fileInfo, fileSources } from "./audioQuality";

/** What Apple will most likely send, which depends on the owner's gamdl quality setting. */
export const APPLE_EXPECTED = "ALAC (lossless) or AAC 256, per your download quality";

/**
 * Offer the Apple Music version of a YouTube/SoundCloud file (#1053). The old
 * file keeps playing until the worker has the new one downloaded and probed.
 */
export default function AppleUpgradePrompt({ track }: { track: Track }) {
  const upgrade = useAppleUpgrade(track);
  if (!upgrade.eligible) return null;
  const source = fileSources[fileInfo(track).source].label;
  return (
    <Box p={4} borderTopWidth="rule" borderColor="border" data-testid="apple-upgrade">
      <Text fontSize="sm" fontWeight="semibold" mb={2}>
        Apple Music version
      </Text>
      <Box as="dl" fontSize="sm" mb={3}>
        <Flex gap={3} py={1}>
          <Box as="dt" color="fg.muted" flexShrink={0} w="100px">
            Now
          </Box>
          <Box as="dd" fontFamily="mono">
            {fileInfo(track).meta}
          </Box>
        </Flex>
        <Flex gap={3} py={1}>
          <Box as="dt" color="fg.muted" flexShrink={0} w="100px">
            Expected
          </Box>
          <Box as="dd" fontFamily="mono" minW={0}>
            {APPLE_EXPECTED}
          </Box>
        </Flex>
      </Box>
      {upgrade.running ? (
        <Text fontSize="sm" role="status">
          Downloading from Apple Music, {upgrade.progress}%. Playing the {source} file until
          it&apos;s done.
        </Text>
      ) : (
        <>
          {upgrade.failure ? (
            <Text fontSize="sm" color="fg.error" role="alert" mb={2}>
              Last attempt failed: {upgrade.failure}. The {source} file was kept.
            </Text>
          ) : null}
          <Button minH="44px" loading={upgrade.starting} onClick={upgrade.start}>
            {upgrade.failure ? "Try again" : "Get Apple version"}
          </Button>
        </>
      )}
      {upgrade.startError ? (
        <Text role="alert" color="fg.error" fontSize="sm" mt={2}>
          {upgrade.startError}
        </Text>
      ) : null}
    </Box>
  );
}
