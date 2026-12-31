import { beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => vi.fn());
vi.mock("@/services/http", () => ({ http }));

import {
  deleteProviderFile,
  fetchDownloadProviders,
  fetchProviderSettings,
  saveProviderSettings,
  uploadProviderFile,
} from "./providers";

beforeEach(() => {
  vi.resetAllMocks();
  http.mockResolvedValue({});
});

describe("download provider API (#1724)", () => {
  it("lists providers uncached", async () => {
    await fetchDownloadProviders();
    expect(http).toHaveBeenCalledWith("/api/providers", { cache: "no-store" });
  });

  it("reads a provider's form for a library", async () => {
    await fetchProviderSettings("yt-dlp", 4);
    expect(http).toHaveBeenCalledWith("/api/providers/yt-dlp/settings?friend_id=4", {
      cache: "no-store",
    });
  });

  it("saves values as JSON with the library", async () => {
    await saveProviderSettings("yt-dlp", 4, { quality: "best" });
    const [url, init] = http.mock.calls[0];
    expect(url).toBe("/api/providers/yt-dlp/settings");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ friend_id: 4, values: { quality: "best" } });
  });

  it("uploads a file as multipart and deletes by key", async () => {
    await uploadProviderFile("yt-dlp", "cookies", new File(["a"], "c.txt"));
    const [url, init] = http.mock.calls[0];
    expect(url).toBe("/api/providers/yt-dlp/files/cookies");
    expect(init.method).toBe("PUT");
    expect((init.body as FormData).get("file")).toBeInstanceOf(File);
    await deleteProviderFile("yt-dlp", "cookies");
    expect(http).toHaveBeenLastCalledWith("/api/providers/yt-dlp/files/cookies", {
      method: "DELETE",
    });
  });
});
