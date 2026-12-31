"use client";
import React from "react";
import { Button, Text } from "@chakra-ui/react";
import {
  fetchAppleUpgradeCandidates,
  queueAppleUpgrades,
} from "@/services/internalApi/appleUpgrade";
import type { AppleUpgradeCandidatesResponse } from "@/api-contract/appleUpgrade";
import { useUpgradeSupported } from "@/hooks/useDownloadProviders";
import SystemRow from "./SystemRow";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** System › Storage: swap YouTube/SoundCloud files for their Apple version, after a confirm (#1053). */
export default function AppleUpgradeRow() {
  const supported = useUpgradeSupported();
  const [data, setData] = React.useState<AppleUpgradeCandidatesResponse | null>(null);
  const [confirming, setConfirming] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState("");

  const load = React.useCallback(async () => {
    if (!supported) return;
    try {
      setData(await fetchAppleUpgradeCandidates());
    } catch (e) {
      setError(message(e));
    }
  }, [supported]);
  React.useEffect(() => {
    void load();
  }, [load]);

  const waiting = data ? data.candidates - data.in_progress : 0;
  // No provider can upgrade files (#1724), or nothing to offer: stay out of the way on installs with no such files.
  if (!supported || (data && data.candidates === 0 && !error && !note)) return null;

  const queue = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await queueAppleUpgrades(waiting);
      setNote(`Queued ${result.queued} upgrade${result.queued === 1 ? "" : "s"}.`);
      setConfirming(false);
      await load();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SystemRow
      label="Apple versions"
      help="Each file is swapped only after the Apple Music version has downloaded and checked out; the old file stays until then."
    >
      <Text mb={3}>
        {data
          ? `${data.candidates} YouTube or SoundCloud file${data.candidates === 1 ? " is" : "s are"} on tracks that also have an Apple Music link${data.in_progress ? ` (${data.in_progress} in progress)` : ""}.`
          : "Loading…"}
      </Text>
      {confirming ? (
        <>
          <Text mb={2} fontWeight="semibold" role="alert">
            Queue {waiting} Apple Music download{waiting === 1 ? "" : "s"}?
          </Text>
          <Button size="sm" mr={2} loading={busy} onClick={() => void queue()}>
            Queue {waiting}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </>
      ) : (
        <Button size="sm" disabled={waiting === 0} onClick={() => setConfirming(true)}>
          Get Apple versions
        </Button>
      )}
      {note ? (
        <Text role="status" fontSize="sm" mt={2}>
          {note}
        </Text>
      ) : null}
      {error ? (
        <Text role="alert" color="fg.error" fontSize="sm" mt={2}>
          {error}
        </Text>
      ) : null}
    </SystemRow>
  );
}
