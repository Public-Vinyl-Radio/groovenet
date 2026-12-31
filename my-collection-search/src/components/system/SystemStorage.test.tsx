// @vitest-environment jsdom
import React from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
const api = vi.hoisted(() => ({
  fetchStorageOrphans: vi.fn(),
  startStorageOrphanScan: vi.fn(),
  fetchStorageInfo: vi.fn(() => new Promise(() => {})),
  fetchStorageTrash: vi.fn(),
  trashStorageOrphans: vi.fn(),
  updateStorageTrash: vi.fn(),
}));
vi.mock("@/services/internalApi/system", () => api);
vi.mock("@/services/internalApi/appleUpgrade", () => ({
  fetchAppleUpgradeCandidates: () => new Promise(() => {}),
  queueAppleUpgrades: vi.fn(),
}));
import SystemStorage, { formatBytes } from "./SystemStorage";
import { passedAgo } from "./StorageTrash";

const page = (items: unknown[], total = items.length) => ({
  items,
  total,
  limit: 5,
  offset: 0,
});
const scan = {
  scanned_at: "2026-11-06T12:00:00.000Z",
  duration_ms: 2500,
  orphan_file_count: 6,
  orphan_file_bytes: 3 * 1024 * 1024,
  missing_track_count: 1,
  passed_album_count: 2,
  passed_file_count: 5,
  passed_bytes: 5 * 1024 * 1024,
};
const passedAlbum = (patch = {}) => ({
  release_id: "R1",
  friend_id: 1,
  title: "Blue",
  artist: "Miles",
  cover_url: "http://x/c.jpg",
  passed_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  track_count: 2,
  file_count: 3,
  size_bytes: 2 * 1024 * 1024,
  playlist_track_count: 0,
  playlists: [],
  ...patch,
});
const trashList = (patch = {}) => ({
  retention_days: 30,
  file_count: 0,
  size_bytes: 0,
  batches: [],
  ...patch,
});
const moveResult = (patch = {}) => ({
  dry_run: false,
  batch_id: "b",
  files: 3,
  size_bytes: 2 * 1024 * 1024,
  albums: 1,
  tracks_unlinked: 2,
  skipped: [],
  ...patch,
});
const result = (patch = {}) => ({
  running: false,
  last_scan: scan,
  last_error: null,
  files: page([{ path: "stray/a.mp3", size_bytes: 2048, modified_at: "x" }], 6),
  tracks: page([
    { track_id: "t1", username: "adam", title: "Gone", artist: "Ghost", local_audio_url: "g.mp3" },
  ]),
  passed_albums: page(
    [
      passedAlbum(),
      passedAlbum({
        release_id: "R2",
        title: "Kind",
        playlist_track_count: 1,
        playlists: ["Friday"],
        cover_url: null,
        passed_at: null,
      }),
    ],
    2,
  ),
  ...patch,
});

beforeEach(() => {
  vi.resetAllMocks();
  api.fetchStorageOrphans.mockResolvedValue(result());
  api.startStorageOrphanScan.mockResolvedValue({ started: true, running: true });
  api.fetchStorageTrash.mockResolvedValue(trashList());
  api.trashStorageOrphans.mockImplementation(async (body: { dry_run?: boolean }) =>
    moveResult({ dry_run: Boolean(body.dry_run) }),
  );
});

it("formats sizes", () => {
  expect(formatBytes(12)).toBe("12 B");
  expect(formatBytes(2048)).toBe("2.0 KiB");
  expect(formatBytes(3 * 1024 ** 2)).toBe("3.0 MiB");
});

it("shows the last scan, a few of each list and a Missing file tag", async () => {
  renderWithProviders(<SystemStorage />);
  expect(await screen.findByText("Files with no track: 6 · 3.0 MiB")).toBeTruthy();
  expect(screen.getByText("stray/a.mp3")).toBeTruthy();
  expect(screen.getByText("Tracks pointing at missing files: 1")).toBeTruthy();
  expect(screen.getByText("Ghost — Gone")).toBeTruthy();
  expect(screen.getByText("Missing file")).toBeTruthy();
  expect(screen.getByText(/2\.5s/)).toBeTruthy();
});

it("View all refetches a larger page and then hides itself", async () => {
  const { user } = renderWithProviders(<SystemStorage />);
  await user.click(await screen.findByRole("button", { name: "View all" }));
  await waitFor(() => expect(api.fetchStorageOrphans).toHaveBeenLastCalledWith(500));
  await waitFor(() => expect(screen.queryByRole("button", { name: "View all" })).toBeNull());
});

it("has no View all when everything is already shown", async () => {
  api.fetchStorageOrphans.mockResolvedValue(
    result({ last_scan: { ...scan, orphan_file_count: 1, missing_track_count: 1 } }),
  );
  renderWithProviders(<SystemStorage />);
  await screen.findByText("stray/a.mp3");
  expect(screen.queryByRole("button", { name: "View all" })).toBeNull();
});

it("says so before the first scan", async () => {
  api.fetchStorageOrphans.mockResolvedValue(result({ last_scan: null }));
  renderWithProviders(<SystemStorage />);
  expect(await screen.findByText("Not scanned yet")).toBeTruthy();
});

it("starts a scan and polls until the server reports it finished", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    api.fetchStorageOrphans
      .mockResolvedValueOnce(result({ last_scan: null }))
      .mockResolvedValueOnce(result({ last_scan: null, running: true }))
      .mockResolvedValue(result());
    const { user } = renderWithProviders(<SystemStorage />);
    await user.click(await screen.findByRole("button", { name: "Scan now" }));
    expect(api.startStorageOrphanScan).toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Scanning…" })).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(await screen.findByText("Files with no track: 6 · 3.0 MiB")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Scan now" })).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

it("reports a failed read, a failed start and the last scan's failure", async () => {
  api.fetchStorageOrphans.mockRejectedValueOnce(new Error("read failed"));
  const { user } = renderWithProviders(<SystemStorage />);
  expect((await screen.findByRole("alert")).textContent).toBe("read failed");

  api.fetchStorageOrphans.mockResolvedValue(result({ last_error: "disk gone" }));
  api.startStorageOrphanScan.mockRejectedValueOnce("plain string");
  await user.click(screen.getByRole("button", { name: "Scan now" }));
  expect((await screen.findAllByRole("alert")).map((a) => a.textContent)).toContain("plain string");
  api.startStorageOrphanScan.mockResolvedValue({ started: true, running: true });
  await user.click(screen.getByRole("button", { name: "Scan now" }));
  expect(await screen.findByText("Last scan failed: disk gone")).toBeTruthy();
});

it("shows the passed albums group with its totals, age and a playlist flag", async () => {
  renderWithProviders(<SystemStorage />);
  expect(await screen.findByText("Audio for passed albums: 2 · 5 files · 5.0 MiB")).toBeTruthy();
  expect(screen.getByText("Miles — Blue")).toBeTruthy();
  expect(screen.getByText(/passed 3 days ago/)).toBeTruthy();
  expect(screen.getByText("In playlist")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Move all 2 albums" })).toBeTruthy();
});

it("confirms with the server's count and size before moving one album", async () => {
  const { user } = renderWithProviders(<SystemStorage />);
  const buttons = await screen.findAllByRole("button", { name: "Move to trash" });
  await user.click(buttons[0]);
  expect(await screen.findByText("Move 3 files (2.0 MiB) to trash?")).toBeTruthy();
  expect(api.trashStorageOrphans).toHaveBeenCalledWith({
    release_ids: [{ release_id: "R1", friend_id: 1 }],
    dry_run: true,
  });
  expect(screen.queryByText(/Move all, including/)).toBeNull();
  expect(api.trashStorageOrphans).toHaveBeenCalledTimes(1); // counted, nothing moved yet

  await user.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Move to trash" }),
  );
  await waitFor(() =>
    expect(api.trashStorageOrphans).toHaveBeenLastCalledWith({
      release_ids: [{ release_id: "R1", friend_id: 1 }],
    }),
  );
  expect(await screen.findByText("Moved 3 files (2.0 MiB) to the trash.")).toBeTruthy();
  expect(api.fetchStorageTrash).toHaveBeenCalledTimes(2);
});

it("asks a second question for an album with tracks in playlists, naming them", async () => {
  const { user } = renderWithProviders(<SystemStorage />);
  const buttons = await screen.findAllByRole("button", { name: "Move to trash" });
  await user.click(buttons[1]);
  expect(await screen.findByText(/1 track is in playlists: Friday/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Move all, including tracks in playlists" }));
  await waitFor(() =>
    expect(api.trashStorageOrphans).toHaveBeenLastCalledWith({
      release_ids: [{ release_id: "R2", friend_id: 1 }],
      include_playlist_tracks: true,
    }),
  );
});

it("moves all passed albums and all unmatched files, and reports what was left out", async () => {
  api.trashStorageOrphans.mockImplementation(async (body: { dry_run?: boolean }) =>
    moveResult({
      dry_run: Boolean(body.dry_run),
      files: 1,
      tracks_unlinked: 0,
      skipped: [{ target: "t2", reason: "in_playlist" }],
    }),
  );
  const { user } = renderWithProviders(<SystemStorage />);
  await user.click(await screen.findByRole("button", { name: "Move all 2 albums" }));
  expect(await screen.findByText("Move 1 file (2.0 MiB) to trash?")).toBeTruthy();
  expect(screen.getByText(/Left out: 1 \(in a playlist\)/)).toBeTruthy();
  expect(api.trashStorageOrphans).toHaveBeenCalledWith({ all_passed: true, dry_run: true });
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

  await user.click(screen.getByRole("button", { name: "Move all 6" }));
  await waitFor(() =>
    expect(api.trashStorageOrphans).toHaveBeenCalledWith({ all_unmatched: true, dry_run: true }),
  );
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Move to trash" }),
  );
  expect(await screen.findByText(/1 left where they were/)).toBeTruthy();
});

it("says so when nothing can be moved, and shows a failed count or move", async () => {
  api.trashStorageOrphans.mockResolvedValueOnce(
    moveResult({ dry_run: true, files: 0, size_bytes: 0, tracks_unlinked: 0 }),
  );
  const { user } = renderWithProviders(<SystemStorage />);
  await user.click(await screen.findByRole("button", { name: "Move all 2 albums" }));
  expect(await screen.findByText("Nothing can be moved right now.")).toBeTruthy();
  expect(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Move to trash" }),
  ).toHaveProperty("disabled", true);
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  api.trashStorageOrphans.mockRejectedValueOnce(new Error("count failed"));
  await user.click(screen.getByRole("button", { name: "Move all 6" }));
  expect(await screen.findByText("count failed")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  api.trashStorageOrphans.mockResolvedValueOnce(moveResult({ dry_run: true, files: 1 }));
  api.trashStorageOrphans.mockRejectedValueOnce("move failed");
  await user.click(screen.getByRole("button", { name: "Move all 6" }));
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Move to trash" }),
  );
  expect(await screen.findByText("move failed")).toBeTruthy();
});

it("has no move buttons when there is nothing to move", async () => {
  api.fetchStorageOrphans.mockResolvedValue(
    result({
      last_scan: {
        ...scan,
        orphan_file_count: 0,
        passed_album_count: 0,
        passed_file_count: 0,
        passed_bytes: 0,
      },
      files: page([]),
      passed_albums: page([]),
    }),
  );
  renderWithProviders(<SystemStorage />);
  await screen.findByText("Audio for passed albums: 0 · 0 files · 0 B");
  expect(screen.queryByRole("button", { name: /^Move all/ })).toBeNull();
});

it("shows an empty trash with its retention, and a trash with files", async () => {
  renderWithProviders(<SystemStorage />);
  expect(await screen.findByText("Empty · purged after 30 days")).toBeTruthy();
});

it("restores the trash and reports re-linked tracks and files left behind", async () => {
  api.fetchStorageTrash.mockResolvedValue(
    trashList({ file_count: 4, size_bytes: 3 * 1024 * 1024 }),
  );
  api.updateStorageTrash.mockResolvedValue({
    action: "restore",
    files: 3,
    size_bytes: 1,
    tracks_relinked: 2,
    skipped: [{ path: "a.mp3", reason: "path_taken" }],
  });
  const { user } = renderWithProviders(<SystemStorage />);
  expect(await screen.findByText("4 files · 3.0 MiB · purged after 30 days")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Restore" }));
  expect(api.updateStorageTrash).toHaveBeenCalledWith({ action: "restore" });
  expect(
    await screen.findByText(
      "Restored 3 files, 2 linked to their track again; 1 left in the trash (path taken).",
    ),
  ).toBeTruthy();
});

it("empties the trash only after a confirmation", async () => {
  api.fetchStorageTrash.mockResolvedValue(trashList({ file_count: 1, size_bytes: 2048 }));
  api.updateStorageTrash.mockResolvedValue({
    action: "empty",
    files: 1,
    size_bytes: 2048,
    tracks_relinked: 0,
    skipped: [],
  });
  const { user } = renderWithProviders(<SystemStorage />);
  await user.click(await screen.findByRole("button", { name: "Empty trash now" }));
  expect(screen.getByText("Remove 1 file (2.0 KiB) for good?")).toBeTruthy();
  expect(api.updateStorageTrash).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("button", { name: "Empty trash now" }));
  api.fetchStorageTrash.mockResolvedValue(trashList());
  await user.click(screen.getByRole("button", { name: "Empty now" }));
  expect(api.updateStorageTrash).toHaveBeenCalledWith({ action: "empty" });
  expect(await screen.findByText("Removed 1 file for good.")).toBeTruthy();
});

it("shows a trash that cannot be read or changed", async () => {
  api.fetchStorageTrash.mockRejectedValueOnce(new Error("trash unreadable"));
  renderWithProviders(<SystemStorage />);
  expect(await screen.findByText("trash unreadable")).toBeTruthy();
});

it("shows a failed restore", async () => {
  api.fetchStorageTrash.mockResolvedValue(trashList({ file_count: 1, size_bytes: 1 }));
  api.updateStorageTrash.mockRejectedValue(new Error("restore failed"));
  const { user } = renderWithProviders(<SystemStorage />);
  await user.click(await screen.findByRole("button", { name: "Restore" }));
  expect(await screen.findByText("restore failed")).toBeTruthy();
});

it("words how long ago an album was passed", () => {
  const now = Date.UTC(2026, 11, 30);
  expect(passedAgo(null, now)).toBe("");
  expect(passedAgo(new Date(now).toISOString(), now)).toBe("passed today");
  expect(passedAgo(new Date(now - 86_400_000).toISOString(), now)).toBe("passed 1 day ago");
  expect(passedAgo(new Date(now + 86_400_000).toISOString(), now)).toBe("passed today");
});
