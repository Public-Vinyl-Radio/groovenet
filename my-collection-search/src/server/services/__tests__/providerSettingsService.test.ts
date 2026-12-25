import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderSettingsSchema } from "@groovenet/contracts";

const m = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  provider: vi.fn(),
  ensure: vi.fn(),
  find: vi.fn(),
}));
vi.mock("@/server/repositories/providerSettingsRepository", () => ({
  providerSettingsRepository: { get: m.get, put: m.put },
}));
vi.mock("@/server/repositories/downloadProviderRepository", () => ({
  downloadProviderRepository: { get: m.provider },
}));
vi.mock("@/server/repositories/settingsRepository", () => ({
  settingsRepository: { ensureGamdlSettings: m.ensure, findGamdlSettingsByFriendId: m.find },
}));

import {
  applySettingsSchema,
  gamdlToOptions,
  providerSettingsService,
} from "../providerSettingsService";

const gamdl = {
  audio_quality: "lossless",
  sample_rate_cap: 96000,
  lossless_fallback: false,
  save_cover: true,
  cover_format: "png",
  save_lyrics: true,
  lyrics_format: "srt",
  overwrite_existing: true,
  skip_music_videos: false,
  max_retries: 5,
} as never;

const schema: ProviderSettingsSchema = {
  fields: [
    {
      type: "enum",
      key: "quality",
      label: "Quality",
      default: "best",
      options: [
        { value: "best", label: "Best" },
        { value: "lossless", label: "Lossless" },
      ],
    },
    { type: "boolean", key: "save_cover", label: "Cover", default: false },
    { type: "integer", key: "max_retries", label: "Retries", default: 3, min: 0, max: 10 },
    { type: "integer", key: "free", label: "Free", default: 1 },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
  m.provider.mockResolvedValue(null);
});

describe("gamdlToOptions", () => {
  it("renames the quality column to the job field and keeps the rest", () => {
    expect(gamdlToOptions(gamdl)).toEqual({
      quality: "lossless",
      sample_rate_cap: 96000,
      lossless_fallback: false,
      save_cover: true,
      cover_format: "png",
      save_lyrics: true,
      lyrics_format: "srt",
      overwrite_existing: true,
      skip_music_videos: false,
      max_retries: 5,
    });
  });
});

describe("applySettingsSchema", () => {
  it("keeps valid values, defaults the invalid, and drops what the schema does not name", () => {
    expect(
      applySettingsSchema(schema, {
        quality: "lossless",
        save_cover: "yes",
        max_retries: 11,
        free: 2.5,
        extra: 1,
      }),
    ).toEqual({ quality: "lossless", save_cover: false, max_retries: 3, free: 1 });
    expect(applySettingsSchema(schema, { quality: "nope", max_retries: -1, free: 7 })).toEqual({
      quality: "best",
      save_cover: false,
      max_retries: 3,
      free: 7,
    });
    expect(applySettingsSchema(schema, { max_retries: 4, save_cover: true })).toMatchObject({
      max_retries: 4,
      save_cover: true,
    });
  });
});

describe("optionsFor", () => {
  it("uses the stored values, checked against the provider's schema", async () => {
    m.get.mockResolvedValue({ quality: "lossless", max_retries: 99 });
    m.provider.mockResolvedValue({ manifest: { settings_schema: schema } });
    await expect(providerSettingsService.optionsFor("apple-music", 1)).resolves.toEqual({
      quality: "lossless",
      save_cover: false,
      max_retries: 3,
      free: 1,
    });
  });

  it("passes stored values through when the provider declares no schema", async () => {
    m.get.mockResolvedValue({ anything: 1 });
    await expect(providerSettingsService.optionsFor("other", 1)).resolves.toEqual({ anything: 1 });
  });

  it("reads the gamdl row for Apple Music while nothing is copied yet", async () => {
    m.get.mockResolvedValue(null);
    m.find.mockResolvedValue(gamdl);
    const options = await providerSettingsService.optionsFor("apple-music", 7);
    expect(m.ensure).toHaveBeenCalledWith(7);
    expect(options).toMatchObject({ quality: "lossless", max_retries: 5 });
  });

  it("is empty for Apple Music with no gamdl row, and for another provider with nothing stored", async () => {
    m.get.mockResolvedValue(null);
    m.find.mockResolvedValue(null);
    await expect(providerSettingsService.optionsFor("apple-music", 7)).resolves.toEqual({});
    await expect(providerSettingsService.optionsFor("yt-dlp", 7)).resolves.toEqual({});
  });
});

describe("mirrorGamdl", () => {
  it("writes the gamdl values as the Apple Music provider's settings", async () => {
    await providerSettingsService.mirrorGamdl(3, gamdl);
    expect(m.put).toHaveBeenCalledWith(
      "apple-music",
      3,
      expect.objectContaining({ quality: "lossless" }),
    );
  });
});
