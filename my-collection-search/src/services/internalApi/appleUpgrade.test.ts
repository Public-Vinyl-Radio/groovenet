import { expect, it, vi } from "vitest";
import { http } from "@/services/http";
import { fetchAppleUpgradeCandidates, queueAppleUpgrade, queueAppleUpgrades } from "./appleUpgrade";
vi.mock("@/services/http", () => ({ http: vi.fn() }));

it("queues one track sending only its ids", async () => {
  vi.mocked(http).mockResolvedValue({ job_id: "j" });
  await queueAppleUpgrade({ track_id: "t", friend_id: 2, title: "x" } as never);
  expect(http).toHaveBeenCalledWith("/api/tracks/apple-upgrade", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ track_id: "t", friend_id: 2 }),
  });
});

it("reads the candidate count without caching", async () => {
  vi.mocked(http).mockResolvedValue({ candidates: 1, in_progress: 0 });
  await fetchAppleUpgradeCandidates();
  expect(http).toHaveBeenCalledWith("/api/system/storage/apple-upgrade", { cache: "no-store" });
});

it("queues in bulk up to a limit", async () => {
  vi.mocked(http).mockResolvedValue({ queued: 3 });
  await queueAppleUpgrades(3);
  expect(http).toHaveBeenCalledWith("/api/system/storage/apple-upgrade", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ limit: 3 }),
  });
});
