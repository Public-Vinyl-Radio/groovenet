"use client";
import React from "react";
import { Box, Button, Flex, Image, Text } from "@chakra-ui/react";
import type { PassedAlbum, TrashOrphansBody, TrashResponse } from "@groovenet/contracts";
import RetroDialog from "@/components/ui/RetroDialog";
import { StatusTag } from "@/components/ui/RoleTags";
import {
  fetchStorageTrash,
  trashStorageOrphans,
  updateStorageTrash,
  type TrashListInfo,
} from "@/services/internalApi/system";
import SystemRow from "./SystemRow";
import { formatBytes } from "./formatBytes";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const SKIP_TEXT: Record<string, string> = {
  not_found: "gone from disk",
  outside_audio_dir: "outside the audio folder",
  recently_modified: "written a moment ago",
  not_an_audio_file: "not an audio file",
  now_referenced: "a track points at it now",
  not_passed: "no longer passed",
  in_playlist: "in a playlist",
  shared_with_other_track: "also used by another track",
  move_failed: "could not be moved",
};

export function passedAgo(iso: string | null, now = Date.now()): string {
  if (!iso) return "";
  const days = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 86_400_000));
  if (days === 0) return "passed today";
  return `passed ${days} day${days === 1 ? "" : "s"} ago`;
}

type Request = {
  /** What the owner asked for, for the dialog title. */
  label: string;
  body: TrashOrphansBody;
  /** An album with tracks in playlists asks a second, explicit question. */
  playlists?: { names: string[]; count: number };
};

/**
 * Confirms a move to trash with the real count and size: the server counts what it
 * would move (a dry run) before anything moves, and re-checks it again when it does.
 */
export function ConfirmTrashDialog({
  request,
  onClose,
  onDone,
}: {
  request: Request | null;
  onClose: () => void;
  onDone: (result: TrashResponse) => void;
}) {
  const [preview, setPreview] = React.useState<TrashResponse | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    setPreview(null);
    setError("");
    if (!request) return;
    let live = true;
    trashStorageOrphans({ ...request.body, dry_run: true })
      .then((result) => live && setPreview(result))
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [request]);

  const run = async (includePlaylists: boolean) => {
    if (!request) return;
    setBusy(true);
    setError("");
    try {
      const body: TrashOrphansBody = { ...request.body };
      if (includePlaylists) body.include_playlist_tracks = true;
      onDone(await trashStorageOrphans(body));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const none = preview !== null && preview.files === 0;
  return (
    <RetroDialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      role="alertdialog"
      title="Move to trash"
      dismissible={!busy}
    >
      <Box p={4}>
        <Text fontWeight="semibold" mb={2}>
          {preview
            ? none
              ? "Nothing can be moved right now."
              : `Move ${preview.files} file${preview.files === 1 ? "" : "s"} (${formatBytes(preview.size_bytes)}) to trash?`
            : "Counting…"}
        </Text>
        <Text fontSize="sm" color="fg.muted" mb={3}>
          {request?.label}. Files wait in the trash folder and can be restored until it is purged.
          {preview && preview.tracks_unlinked > 0
            ? ` ${preview.tracks_unlinked} track${preview.tracks_unlinked === 1 ? " keeps" : "s keep"} its notes, ratings and BPM and loses only its audio file.`
            : ""}
        </Text>
        {preview && preview.skipped.length > 0 ? (
          <Text fontSize="sm" mb={3}>
            Left out: {preview.skipped.length} (
            {[...new Set(preview.skipped.map((s) => SKIP_TEXT[s.reason] ?? s.reason))].join(", ")})
          </Text>
        ) : null}
        {request?.playlists ? (
          <Text fontSize="sm" mb={3} role="note">
            {request.playlists.count} track{request.playlists.count === 1 ? " is" : "s are"} in
            playlists: {request.playlists.names.join(", ")}. Moving those removes their audio from
            the playlist.
          </Text>
        ) : null}
        {error ? (
          <Text role="alert" color="fg.error" mb={3}>
            {error}
          </Text>
        ) : null}
        <Flex gap={3} wrap="wrap">
          <Button flex={1} onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            flex={1}
            variant="solid"
            loading={busy}
            disabled={!preview || none}
            onClick={() => void run(false)}
          >
            Move to trash
          </Button>
          {request?.playlists && preview ? (
            <Button
              flex="1 1 100%"
              variant="outline"
              colorPalette="danger"
              loading={busy}
              onClick={() => void run(true)}
            >
              Move all, including tracks in playlists
            </Button>
          ) : null}
        </Flex>
      </Box>
    </RetroDialog>
  );
}

/** The "Audio for passed albums" group of the orphan scan (#1719). */
export function PassedAlbumsGroup({
  albums,
  total,
  fileCount,
  bytes,
  onMove,
}: {
  albums: PassedAlbum[];
  total: number;
  fileCount: number;
  bytes: number;
  onMove: (request: Request) => void;
}) {
  return (
    <Box mt={4}>
      <Flex align="center" justify="space-between" gap={3} wrap="wrap">
        <Text fontWeight="semibold">
          Audio for passed albums: {total} · {fileCount} files · {formatBytes(bytes)}
        </Text>
        {total > 0 ? (
          <Button
            size="xs"
            onClick={() =>
              onMove({
                label: `Every passed album's audio, except tracks in playlists`,
                body: { all_passed: true },
              })
            }
          >
            Move all {total} album{total === 1 ? "" : "s"}
          </Button>
        ) : null}
      </Flex>
      {albums.map((album) => (
        <Flex
          key={`${album.release_id}:${album.friend_id}`}
          align="center"
          gap={3}
          fontSize="sm"
          py={1}
        >
          {album.cover_url ? (
            <Image src={album.cover_url} alt="" boxSize="32px" objectFit="cover" flexShrink={0} />
          ) : (
            <Box boxSize="32px" bg="bg.muted" flexShrink={0} />
          )}
          <Box flex="1" minW={0}>
            <Text truncate>
              {album.artist} — {album.title}
            </Text>
            <Text color="fg.muted" fontSize="xs">
              {album.track_count} track{album.track_count === 1 ? "" : "s"} ·{" "}
              {formatBytes(album.size_bytes)}
              {album.passed_at ? ` · ${passedAgo(album.passed_at)}` : ""}
            </Text>
          </Box>
          {album.playlist_track_count > 0 ? (
            <StatusTag tone="missing" size="xs">
              In playlist
            </StatusTag>
          ) : null}
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              onMove({
                label: `${album.artist} — ${album.title}`,
                body: {
                  release_ids: [{ release_id: album.release_id, friend_id: album.friend_id }],
                },
                playlists:
                  album.playlist_track_count > 0
                    ? { names: album.playlists, count: album.playlist_track_count }
                    : undefined,
              })
            }
          >
            Move to trash
          </Button>
        </Flex>
      ))}
    </Box>
  );
}

/** The Trash line on Storage (#1719): count, size, retention, Restore and Empty. */
export function TrashRow({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const [info, setInfo] = React.useState<TrashListInfo | null>(null);
  const [confirmEmpty, setConfirmEmpty] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let live = true;
    fetchStorageTrash()
      .then((result) => live && setInfo(result))
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [refreshKey]);

  const act = async (action: "restore" | "empty") => {
    setBusy(true);
    setError("");
    try {
      const result = await updateStorageTrash({ action });
      setNote(
        action === "restore"
          ? `Restored ${result.files} file${result.files === 1 ? "" : "s"}${
              result.tracks_relinked
                ? `, ${result.tracks_relinked} linked to their track again`
                : ""
            }${result.skipped.length ? `; ${result.skipped.length} left in the trash (path taken)` : ""}.`
          : `Removed ${result.files} file${result.files === 1 ? "" : "s"} for good.`,
      );
      setConfirmEmpty(false);
      setInfo(await fetchStorageTrash());
      onChanged();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const empty = !info || info.file_count === 0;
  if (empty && !note && !error) {
    return info ? (
      <SystemRow label="Trash" help="Files moved from Storage wait here before they are removed.">
        <Text color="fg.muted">Empty · purged after {info.retention_days} days</Text>
      </SystemRow>
    ) : null;
  }
  return (
    <SystemRow label="Trash" help="Files moved from Storage wait here before they are removed.">
      {info ? (
        <Text mb={3}>
          {info.file_count} file{info.file_count === 1 ? "" : "s"} · {formatBytes(info.size_bytes)}{" "}
          · purged after {info.retention_days} days
        </Text>
      ) : null}
      {confirmEmpty ? (
        <Flex align="center" gap={2} wrap="wrap">
          <Text fontWeight="semibold" role="alert">
            Remove {info?.file_count} file{info?.file_count === 1 ? "" : "s"} (
            {formatBytes(info?.size_bytes ?? 0)}) for good?
          </Text>
          <Button size="sm" colorPalette="danger" loading={busy} onClick={() => void act("empty")}>
            Empty now
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setConfirmEmpty(false)}
          >
            Cancel
          </Button>
        </Flex>
      ) : (
        <Flex gap={2}>
          <Button size="sm" disabled={empty || busy} onClick={() => void act("restore")}>
            Restore
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={empty || busy}
            onClick={() => setConfirmEmpty(true)}
          >
            Empty trash now
          </Button>
        </Flex>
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
