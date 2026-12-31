"use client";

import { useMemo } from "react";
import { useDownloadProviders, withSettings } from "@/hooks/useDownloadProviders";
import {
  visibleSettingsGroups,
  type SettingsGroup,
  type SettingsSectionId,
} from "./settingsSections";

/**
 * The Settings groups this install offers (#1724): Downloads appears once a registered
 * provider declares settings, and not before the providers have loaded.
 */
export function useVisibleSettingsGroups(): SettingsGroup[] {
  const providers = useDownloadProviders();
  const hasDownloads = withSettings(providers.data).length > 0;
  return useMemo(() => {
    const available = new Set<SettingsSectionId>(hasDownloads ? ["downloads"] : []);
    return visibleSettingsGroups(available);
  }, [hasDownloads]);
}
