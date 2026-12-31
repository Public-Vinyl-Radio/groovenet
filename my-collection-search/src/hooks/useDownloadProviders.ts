"use client";

import { useQuery } from "@tanstack/react-query";
import type { ProviderStatus } from "@groovenet/contracts";
import { fetchDownloadProviders } from "@/services/internalApi/providers";

export const downloadProvidersKey = ["download-providers"] as const;

/**
 * The registered download providers (#1724). Everything in the web app that depends on a
 * provider being installed (its settings, the upgrade prompts) reads this, never a provider
 * id: with none registered there is nothing to show.
 */
export function useDownloadProviders() {
  return useQuery({
    queryKey: downloadProvidersKey,
    queryFn: async () => (await fetchDownloadProviders()).providers,
    staleTime: 30_000,
  });
}

/** Providers that declare something for the owner to set. */
export const withSettings = (providers: ProviderStatus[] | undefined) =>
  (providers ?? []).filter((p) => (p.settings_schema?.fields.length ?? 0) > 0);

/** True while a routable provider says it can replace a file with a better one. */
export const canUpgradeFiles = (providers: ProviderStatus[] | undefined) =>
  (providers ?? []).some((p) => p.routable && p.capabilities?.upgrade === true);

/** Whether upgrade prompts may show: false until providers load, and with none that can. */
export function useUpgradeSupported(): boolean {
  return canUpgradeFiles(useDownloadProviders().data);
}
