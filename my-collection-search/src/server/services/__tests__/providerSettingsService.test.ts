import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderSettingsSchema } from "@groovenet/contracts";

const m = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  provider: vi.fn(),
  ensure: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
  files: { list: vi.fn(), get: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/server/repositories/providerSecretFileRepository", () => ({
  providerSecretFileRepository: m.files,
}));
vi.mock("@/server/repositories/providerSettingsRepository", () => ({
  providerSettingsRepository: { get: m.get, put: m.put },
}));
vi.mock("@/server/repositories/downloadProviderRepository", () => ({
  downloadProviderRepository: { get: m.provider },
}));
vi.mock("@/server/repositories/settingsRepository", () => ({
  settingsRepository: {
    ensureGamdlSettings: m.ensure,
    findGamdlSettingsByFriendId: m.find,
    updateGamdlSettings: m.update,
  },
}));

import {
  ProviderSettingsError,
  applySettingsSchema,
  gamdlToOptions,
  optionsToGamdl,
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

const withFile: ProviderSettingsSchema = {
  fields: [
    ...schema.fields,
    { type: "secret_file", key: "cookies", label: "Cookies", accept: [".txt"], max_bytes: 10 },
  ],
};

describe("secret files and the settings form (#1724)", () => {
  it("leaves a secret file out of the values a job carries", () => {
    expect(applySettingsSchema(withFile, { cookies: "x", quality: "best" })).not.toHaveProperty(
      "cookies",
    );
  });

  it("maps options back to the gamdl columns", () => {
    expect(optionsToGamdl({ quality: "high", max_retries: 2 })).toEqual({
      audio_quality: "high",
      max_retries: 2,
    });
    expect(optionsToGamdl({ max_retries: 2 })).toEqual({ max_retries: 2 });
  });

  it("describes a provider's form: schema, values and which files are uploaded", async () => {
    m.provider.mockResolvedValue({ manifest: { settings_schema: withFile } });
    m.get.mockResolvedValue({ quality: "lossless" });
    const when = new Date("2026-12-31T10:00:00Z");
    m.files.list.mockResolvedValue([
      { key: "cookies", filename: "c.txt", size_bytes: 4, updated_at: when },
    ]);
    const form = await providerSettingsService.describe("other", 3);
    expect(form).toMatchObject({
      provider_id: "other",
      friend_id: 3,
      values: { quality: "lossless", save_cover: false },
      files: {
        cookies: {
          present: true,
          filename: "c.txt",
          size_bytes: 4,
          updated_at: when.toISOString(),
        },
      },
    });
    m.files.list.mockResolvedValue([]);
    expect((await providerSettingsService.describe("other", 3))?.files.cookies).toEqual({
      present: false,
      filename: null,
      size_bytes: null,
      updated_at: null,
    });
  });

  it("has nothing to describe or save without a schema", async () => {
    await expect(providerSettingsService.describe("none", 1)).resolves.toBeNull();
    await expect(providerSettingsService.save("none", 1, { a: 1 })).resolves.toBeNull();
    expect(m.put).not.toHaveBeenCalled();
  });

  it("saves over what is stored, drops what the schema does not name, and checks values", async () => {
    m.provider.mockResolvedValue({ manifest: { settings_schema: schema } });
    m.get.mockResolvedValue({ quality: "lossless", max_retries: 5 });
    const saved = await providerSettingsService.save("other", 1, {
      save_cover: true,
      max_retries: 99,
      extra: 1,
    });
    expect(saved).toEqual({ quality: "lossless", save_cover: true, max_retries: 3, free: 1 });
    expect(m.put).toHaveBeenCalledWith("other", 1, saved);
    expect(m.update).not.toHaveBeenCalled();
  });

  it("keeps gamdl_settings in step for Apple Music, for the previous release", async () => {
    m.provider.mockResolvedValue({ manifest: { settings_schema: schema } });
    m.get.mockResolvedValue({ quality: "best" });
    await providerSettingsService.save("apple-music", 4, { quality: "lossless" });
    expect(m.ensure).toHaveBeenCalledWith(4);
    expect(m.update).toHaveBeenCalledWith(
      4,
      expect.objectContaining({ audio_quality: "lossless", max_retries: 3 }),
    );
  });

  describe("files", () => {
    beforeEach(() => m.provider.mockResolvedValue({ manifest: { settings_schema: withFile } }));

    it("stores an upload under the declared key", async () => {
      const when = new Date("2026-12-31T10:00:00Z");
      m.files.put.mockResolvedValue({
        key: "cookies",
        filename: "c.txt",
        size_bytes: 3,
        updated_at: when,
      });
      const info = await providerSettingsService.putFile(
        "other",
        "cookies",
        "c.txt",
        Buffer.from("abc"),
      );
      expect(info).toMatchObject({ present: true, filename: "c.txt", size_bytes: 3 });
      expect(m.files.put).toHaveBeenCalledWith("other", "cookies", "c.txt", Buffer.from("abc"));
    });

    it("refuses an undeclared key, an empty file, a big file and the wrong extension", async () => {
      const put = (key: string, name: string, size: number) =>
        providerSettingsService.putFile("other", key, name, Buffer.alloc(size, 1));
      await expect(put("other", "c.txt", 3)).rejects.toMatchObject({ code: "not_found" });
      await expect(put("quality", "c.txt", 3)).rejects.toMatchObject({ code: "not_found" });
      await expect(put("cookies", "c.txt", 0)).rejects.toThrow("empty");
      await expect(put("cookies", "c.txt", 11)).rejects.toThrow("larger than 10 bytes");
      await expect(put("cookies", "c.json", 3)).rejects.toThrow("Please upload a .txt file");
      await expect(put("cookies", "noext", 3)).rejects.toBeInstanceOf(ProviderSettingsError);
      expect(m.files.put).not.toHaveBeenCalled();
    });

    it("caps an upload at the app's limit when the field asks for more or nothing", async () => {
      m.provider.mockResolvedValue({
        manifest: { settings_schema: { fields: [{ type: "secret_file", key: "k", label: "K" }] } },
      });
      m.files.put.mockResolvedValue({
        key: "k",
        filename: "a",
        size_bytes: 1,
        updated_at: new Date(),
      });
      await expect(
        providerSettingsService.putFile("other", "k", "a.bin", Buffer.alloc(262145, 1)),
      ).rejects.toThrow("larger than 262144 bytes");
      await expect(
        providerSettingsService.putFile("other", "k", "a.bin", Buffer.alloc(5, 1)),
      ).resolves.toMatchObject({ present: true });
    });

    it("deletes and reads a declared file, and reads null before an upload", async () => {
      await expect(providerSettingsService.deleteFile("other", "cookies")).resolves.toMatchObject({
        present: false,
      });
      expect(m.files.delete).toHaveBeenCalledWith("other", "cookies");
      await expect(providerSettingsService.deleteFile("other", "nope")).rejects.toMatchObject({
        code: "not_found",
      });
      m.files.get.mockResolvedValueOnce(null);
      await expect(providerSettingsService.readFile("other", "cookies")).resolves.toBeNull();
      const file = { filename: "c.txt", content: Buffer.from("a"), updated_at: new Date() };
      m.files.get.mockResolvedValueOnce(file);
      await expect(providerSettingsService.readFile("other", "cookies")).resolves.toBe(file);
    });
  });
});
