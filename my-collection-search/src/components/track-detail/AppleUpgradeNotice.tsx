"use client";

import { Text } from "@chakra-ui/react";
import type { Track } from "@/types/track";
import { canUpgradeToApple, useAppleUpgrade } from "@/hooks/useAppleUpgrade";
import { useUpgradeSupported } from "@/hooks/useDownloadProviders";
import { fileInfo, fileSources } from "@/components/player/audioQuality";

function Inner({ track }: { track: Track }) {
  const upgrade = useAppleUpgrade(track);
  const source = fileSources[fileInfo(track).source].label;
  if (upgrade.running) {
    return (
      <Text fontSize="xs" color="fg.muted" role="status">
        Downloading from Apple Music, {upgrade.progress}%. Playing the {source} file until it&apos;s
        done.
      </Text>
    );
  }
  if (upgrade.failure) {
    return (
      <Text fontSize="xs" color="fg.error" role="alert">
        Apple Music upgrade failed: {upgrade.failure}. The {source} file was kept.
      </Text>
    );
  }
  return null;
}

/** The track page's line for an upgrade in flight or one that failed (#1053). Mounts no poll otherwise. */
export default function AppleUpgradeNotice({ track }: { track: Track }) {
  const supported = useUpgradeSupported();
  return supported && canUpgradeToApple(track) ? <Inner track={track} /> : null;
}
