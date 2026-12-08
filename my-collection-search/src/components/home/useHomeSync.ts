"use client";

import React from "react";
import { useDiscogsImport } from "@/hooks/useDiscogsImport";
import { useLibrariesQuery } from "@/hooks/useLibraries";
import { toaster } from "@/components/ui/toaster";
import { useHousehold } from "@/providers/HouseholdProvider";

export type HomeSync =
  /** Not the owner, or the libraries haven't loaded: no menu item at all. */
  | { state: "hidden" }
  /** Discogs isn't configured: the item shows disabled, with the reason. */
  | { state: "unavailable"; reason: string }
  | { state: "ready"; start: () => void }
  | { state: "syncing"; progress: string | null };

/**
 * Home's "Sync with Discogs" (#1421): the server account's import, started and
 * followed through the same `useDiscogsImport` Settings and the empty library use.
 * Owner only, like the wantlist writes: it spends the owner's Discogs token.
 * Only the primary account (`account_username`) syncs from here; other libraries
 * stay in Settings → Libraries.
 */
export function useHomeSync(): HomeSync {
  const { data: household } = useHousehold();
  const libraries = useLibrariesQuery();
  const account = libraries.data?.account_username ?? null;
  const importer = useDiscogsImport(account);
  const isOwner = Boolean(household?.current?.is_owner);

  // A failure toasts once, when a running import turns into a failed one: a failure left
  // over from an earlier visit is already in Settings, and toasting it on every load nags.
  const wasRunning = React.useRef(false);
  const { running, failure } = importer;
  // The server account, or nothing: `start(undefined)` imports `DISCOGS_USERNAME`.
  const startAccount = () => importer.start(account ?? undefined);
  const startAccountRef = React.useRef(startAccount);
  React.useEffect(() => {
    startAccountRef.current = startAccount;
  });
  React.useEffect(() => {
    if (wasRunning.current && !running && failure) {
      toaster.create({
        type: "error",
        title: "Discogs sync stopped",
        description: failure,
        action: { label: "Resume import", onClick: () => startAccountRef.current() },
      });
    }
    wasRunning.current = running;
  }, [running, failure]);

  // Stable, so a palette scope built from it can be memoised (a new scope every render
  // would re-render Home forever through the palette provider).
  const startStable = React.useCallback(() => startAccountRef.current(), []);

  if (!isOwner || !libraries.data) return { state: "hidden" };
  const missing = [
    ...(libraries.data.discogs_token_set ? [] : ["a Discogs token"]),
    ...(account ? [] : ["a Discogs username"]),
  ];
  if (missing.length > 0) {
    return { state: "unavailable", reason: `Needs ${missing.join(" and ")}` };
  }
  if (running) return { state: "syncing", progress: importer.progress };
  return { state: "ready", start: startStable };
}
