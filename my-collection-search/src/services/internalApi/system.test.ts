import { expect, it, vi } from "vitest";
import { http } from "@/services/http";
import {
  fetchStorageInfo,
  fetchStorageOrphans,
  fetchStorageTrash,
  startStorageOrphanScan,
  trashStorageOrphans,
  updateStorageTrash,
} from "./system";
vi.mock("@/services/http", () => ({ http: vi.fn() }));
it("reads orphans with a page size", async () => {
  vi.mocked(http).mockResolvedValue({ running: false });
  await fetchStorageOrphans(500);
  expect(http).toHaveBeenCalledWith("/api/system/storage/orphans?limit=500");
  await fetchStorageOrphans();
  expect(http).toHaveBeenLastCalledWith("/api/system/storage/orphans?limit=5");
});
it("starts a scan with POST", async () => {
  vi.mocked(http).mockResolvedValue({ started: true, running: true });
  await startStorageOrphanScan();
  expect(http).toHaveBeenCalledWith("/api/system/storage/orphans/scan", { method: "POST" });
});
it("fetches storage info", async () => {
  vi.mocked(http).mockResolvedValue({ totals: {} });
  expect(await fetchStorageInfo()).toEqual({ totals: {} });
  expect(http).toHaveBeenCalledWith("/api/system/storage");
});
it("moves files to the trash with a JSON body", async () => {
  vi.mocked(http).mockResolvedValue({ files: 1 });
  await trashStorageOrphans({ all_passed: true, dry_run: true });
  expect(http).toHaveBeenCalledWith("/api/system/storage/orphans/trash", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ all_passed: true, dry_run: true }),
  });
});
it("reads the trash and restores or empties it", async () => {
  vi.mocked(http).mockResolvedValue({ batches: [] });
  await fetchStorageTrash();
  expect(http).toHaveBeenCalledWith("/api/system/storage/trash");
  await updateStorageTrash({ action: "empty" });
  expect(http).toHaveBeenLastCalledWith("/api/system/storage/trash", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "empty" }),
  });
});
