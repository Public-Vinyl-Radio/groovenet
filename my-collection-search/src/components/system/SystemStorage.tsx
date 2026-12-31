"use client";
import React from "react";
import { Box, Button, Flex, Spinner, Text } from "@chakra-ui/react";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { StatusTag } from "@/components/ui/RoleTags";
import {
  fetchStorageOrphans,
  startStorageOrphanScan,
  type OrphansResponse,
} from "@/services/internalApi/system";
import type { TrashResponse } from "@groovenet/contracts";
import SystemRow from "./SystemRow";
import { formatBytes } from "./formatBytes";
import { ConfirmTrashDialog, PassedAlbumsGroup, TrashRow } from "./StorageTrash";
export { formatBytes };
import StorageOverview from "./StorageOverview";
import AppleUpgradeRow from "./AppleUpgradeRow";

const PREVIEW = 5;
const ALL = 500;
const POLL_MS = 2000;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * System › Storage. The orphan scan lists (#1052); files move to a trash folder, never
 * straight to deletion, and can be restored until it is purged (#1719).
 */
export default function SystemStorage() {
  const [data, setData] = React.useState<OrphansResponse | null>(null);
  const [all, setAll] = React.useState(false);
  const [error, setError] = React.useState("");
  const [request, setRequest] =
    React.useState<React.ComponentProps<typeof ConfirmTrashDialog>["request"]>(null);
  const [trashKey, setTrashKey] = React.useState(0);
  const [moved, setMoved] = React.useState("");
  const running = Boolean(data?.running);
  const limit = all ? ALL : PREVIEW;

  const load = React.useCallback(async () => {
    try {
      setData(await fetchStorageOrphans(limit));
      setError("");
    } catch (e) {
      setError(message(e));
    }
  }, [limit]);

  React.useEffect(() => {
    void load();
  }, [load]);

  // While a scan runs, poll until the server says it has finished.
  React.useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, load]);

  const scan = async () => {
    setError("");
    try {
      await startStorageOrphanScan();
      await load();
    } catch (e) {
      setError(message(e));
    }
  };

  const onMoved = (result: TrashResponse) => {
    setRequest(null);
    setMoved(
      `Moved ${result.files} file${result.files === 1 ? "" : "s"} (${formatBytes(result.size_bytes)}) to the trash` +
        (result.skipped.length ? `; ${result.skipped.length} left where they were.` : "."),
    );
    setTrashKey((n) => n + 1);
    void load();
  };

  const last = data?.last_scan ?? null;
  return (
    <Box as="section" aria-label="Storage" mt={8}>
      <SectionLabel variant="strip" mb={4}>
        STORAGE
      </SectionLabel>
      <StorageOverview />
      <AppleUpgradeRow />
      <SystemRow
        label="Orphans"
        help="Audio files no track points at, audio held by albums you passed on, and tracks pointing at missing files. Files move to the trash, not away for good."
      >
        <Flex align="center" gap={3} wrap="wrap" mb={3}>
          <Button size="sm" onClick={() => void scan()} disabled={running}>
            {running ? <Spinner size="xs" /> : null}
            {running ? "Scanning…" : "Scan now"}
          </Button>
          <Text fontSize="sm" color="fg.muted">
            {last
              ? `Last scan ${new Date(last.scanned_at).toLocaleString()} · ${(last.duration_ms / 1000).toFixed(1)}s`
              : data
                ? "Not scanned yet"
                : "Loading…"}
          </Text>
        </Flex>
        {error ? (
          <Text role="alert" color="fg.error" fontSize="sm" mb={2}>
            {error}
          </Text>
        ) : null}
        {data?.last_error ? (
          <Text role="alert" color="fg.error" fontSize="sm" mb={2}>
            Last scan failed: {data.last_error}
          </Text>
        ) : null}
        {last && data ? (
          <Box>
            <Flex align="center" justify="space-between" gap={3} wrap="wrap">
              <Text fontWeight="semibold">
                Files with no track: {last.orphan_file_count} ·{" "}
                {formatBytes(last.orphan_file_bytes)}
              </Text>
              {last.orphan_file_count > 0 ? (
                <Button
                  size="xs"
                  onClick={() =>
                    setRequest({
                      label: "Every audio file no track points at",
                      body: { all_unmatched: true },
                    })
                  }
                >
                  Move all {last.orphan_file_count}
                </Button>
              ) : null}
            </Flex>
            {data.files.items.map((file) => (
              <Flex key={file.path} justify="space-between" gap={3} fontSize="sm">
                <Text truncate>{file.path}</Text>
                <Text color="fg.muted" flexShrink={0}>
                  {formatBytes(file.size_bytes)}
                </Text>
              </Flex>
            ))}
            <PassedAlbumsGroup
              albums={data.passed_albums.items}
              total={last.passed_album_count}
              fileCount={last.passed_file_count}
              bytes={last.passed_bytes}
              onMove={setRequest}
            />
            <Text fontWeight="semibold" mt={4}>
              Tracks pointing at missing files: {last.missing_track_count}
            </Text>
            {data.tracks.items.map((track) => (
              <Flex
                key={`${track.username ?? ""}:${track.track_id}`}
                align="center"
                gap={3}
                fontSize="sm"
              >
                <Text truncate>
                  {track.artist} — {track.title}
                </Text>
                <StatusTag tone="missing" size="xs">
                  Missing file
                </StatusTag>
              </Flex>
            ))}
            {!all &&
            (last.orphan_file_count > PREVIEW ||
              last.missing_track_count > PREVIEW ||
              last.passed_album_count > PREVIEW) ? (
              <Button size="xs" variant="outline" mt={3} onClick={() => setAll(true)}>
                View all
              </Button>
            ) : null}
          </Box>
        ) : null}
        {moved ? (
          <Text role="status" fontSize="sm" mt={3}>
            {moved}
          </Text>
        ) : null}
      </SystemRow>
      <TrashRow refreshKey={trashKey} onChanged={() => void load()} />
      <ConfirmTrashDialog request={request} onClose={() => setRequest(null)} onDone={onMoved} />
    </Box>
  );
}
