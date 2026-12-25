import { customFromPreset } from "@/app/palettes/custom";
import { AppearanceRequestError } from "@/server/appearanceRequestError";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetDefaultPrompt } = vi.hoisted(() => ({
  mockGetDefaultPrompt: vi.fn(() => "DEFAULT_PROMPT"),
}));

const { mockFindById } = vi.hoisted(() => ({ mockFindById: vi.fn() }));

const repo = vi.hoisted(() => ({
  findDefaultLibraryFriendId: vi.fn(),
  upsertDefaultLibraryFriendId: vi.fn(),
  findAiPromptByFriendId: vi.fn(),
  deleteAiPrompt: vi.fn(),
  upsertAiPrompt: vi.fn(),
  ensureGamdlSettings: vi.fn(),
  findGamdlSettingsByFriendId: vi.fn(),
  updateGamdlSettings: vi.fn(),
  resetGamdlSettings: vi.fn(),
  findAppearance: vi.fn(),
  upsertAppearance: vi.fn(),
  findRecommendationScope: vi.fn(),
  upsertRecommendationScope: vi.fn(),
}));

vi.mock("@/lib/serverPrompts", () => ({
  getDefaultTrackMetadataPrompt: mockGetDefaultPrompt,
}));
vi.mock("@/server/repositories/friendRepository", () => ({
  friendRepository: { findById: mockFindById },
}));
vi.mock("@/server/repositories/settingsRepository", () => ({
  settingsRepository: repo,
}));
const mirrorGamdl = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/providerSettingsService", () => ({
  providerSettingsService: { mirrorGamdl },
}));

import { settingsService } from "../settingsService";

beforeEach(() => {
  vi.clearAllMocks();
  mockGetDefaultPrompt.mockReturnValue("DEFAULT_PROMPT");
});

// ─── Appearance ───────────────────────────────────────────────────────────────

describe("appearance", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    palette: "sleeve",
    font_display: null,
    font_body: null,
    font_label: null,
    font_data: null,
    custom_palette: null,
    corners: "square",
    shadows: null,
    ...over,
  });
  const defaults = { display: "default", body: "default", label: "default", data: "default" };

  it("reads the saved palette and fonts, a null font being the default", async () => {
    repo.findAppearance.mockResolvedValueOnce(row({ palette: "riso", font_body: "inter" }));
    await expect(settingsService.getAppearance()).resolves.toEqual({
      palette: "riso",
      fonts: { ...defaults, body: "inter" },
      customPalette: null,
      corners: "square",
      shadows: "on",
    });
  });

  it("falls back to the defaults when nothing is saved", async () => {
    repo.findAppearance.mockResolvedValueOnce(null);
    await expect(settingsService.getAppearance()).resolves.toEqual({
      palette: "sleeve",
      fonts: defaults,
      customPalette: null,
      corners: "square",
      shadows: "on",
    });
  });

  it("falls back to the default for an id that is no longer registered, or belongs to another role", async () => {
    repo.findAppearance.mockResolvedValueOnce(
      row({ palette: "retired-palette", font_display: "retired-font", font_body: "zilla-slab" }),
    );
    await expect(settingsService.getAppearance()).resolves.toEqual({
      palette: "sleeve",
      fonts: defaults,
      customPalette: null,
      corners: "square",
      shadows: "on",
    });
  });

  it("saves only the palette when only the palette is given", async () => {
    repo.upsertAppearance.mockResolvedValueOnce(row({ palette: "riso" }));
    await expect(settingsService.updateAppearance({ palette: "riso" })).resolves.toEqual({
      palette: "riso",
      fonts: defaults,
      customPalette: null,
      corners: "square",
      shadows: "on",
    });
    expect(repo.upsertAppearance).toHaveBeenCalledWith({ palette: "riso" }, "sleeve");
  });

  it("reads and saves the corner style, treating an unknown stored one as square", async () => {
    repo.findAppearance.mockResolvedValueOnce(row({ corners: "rounded" }));
    await expect(settingsService.getAppearance()).resolves.toMatchObject({ corners: "rounded" });
    repo.findAppearance.mockResolvedValueOnce(row({ corners: "pill" }));
    await expect(settingsService.getAppearance()).resolves.toMatchObject({ corners: "square" });

    repo.findAppearance.mockResolvedValueOnce(row({ shadows: "off" }));
    await expect(settingsService.getAppearance()).resolves.toMatchObject({ shadows: "off" });
    repo.findAppearance.mockResolvedValueOnce(row({ shadows: "blur" }));
    await expect(settingsService.getAppearance()).resolves.toMatchObject({ shadows: "on" });

    repo.upsertAppearance.mockResolvedValueOnce(row({ shadows: "off" }));
    await settingsService.updateAppearance({ shadows: "off" });
    expect(repo.upsertAppearance).toHaveBeenCalledWith({ shadows: "off" }, "sleeve");

    repo.upsertAppearance.mockResolvedValueOnce(row({ corners: "rounded" }));
    await settingsService.updateAppearance({ corners: "rounded" });
    expect(repo.upsertAppearance).toHaveBeenCalledWith({ corners: "rounded" }, "sleeve");
  });

  it("saves only the fonts given, storing the default as null", async () => {
    repo.upsertAppearance.mockResolvedValueOnce(row({ font_body: "inter" }));
    await settingsService.updateAppearance({ fonts: { body: "inter", label: "default" } });
    expect(repo.upsertAppearance).toHaveBeenCalledWith(
      { font_body: "inter", font_label: null },
      "sleeve",
    );
  });

  it("reads and saves the Data font, with null meaning Same as Labels", async () => {
    repo.findAppearance.mockResolvedValueOnce(row({ font_data: "jetbrains-mono" }));
    await expect(settingsService.getAppearance()).resolves.toMatchObject({
      fonts: { ...defaults, data: "jetbrains-mono" },
    });
    repo.findAppearance.mockResolvedValueOnce(row({ font_data: "retired" }));
    await expect(settingsService.getAppearance()).resolves.toMatchObject({
      fonts: defaults,
    });

    repo.upsertAppearance.mockResolvedValueOnce(row({ font_data: "dm-mono" }));
    await settingsService.updateAppearance({ fonts: { data: "dm-mono" } });
    expect(repo.upsertAppearance).toHaveBeenLastCalledWith({ font_data: "dm-mono" }, "sleeve");

    repo.upsertAppearance.mockResolvedValueOnce(row());
    await settingsService.updateAppearance({ fonts: { data: "default" } });
    expect(repo.upsertAppearance).toHaveBeenLastCalledWith({ font_data: null }, "sleeve");
  });

  describe("custom palette", () => {
    const custom = customFromPreset("riso");

    it("reads a stored custom palette and selects it", async () => {
      repo.findAppearance.mockResolvedValueOnce(row({ palette: "custom", custom_palette: custom }));
      await expect(settingsService.getAppearance()).resolves.toMatchObject({
        palette: "custom",
        customPalette: custom,
      });
    });

    it.each([
      ["corrupted JSON shape", { base: "riso" }],
      ["injected CSS", { ...custom, light: { ...custom.light, ink: "red;}body{display:none" } }],
      ["a string", "not json"],
    ])("falls back to the default palette for %s", async (_name, stored) => {
      repo.findAppearance.mockResolvedValueOnce(row({ palette: "custom", custom_palette: stored }));
      await expect(settingsService.getAppearance()).resolves.toMatchObject({
        palette: "sleeve",
        customPalette: null,
      });
    });

    it("stores the palette as JSON and selects it in the same update", async () => {
      repo.upsertAppearance.mockResolvedValueOnce(
        row({ palette: "custom", custom_palette: custom }),
      );
      const saved = await settingsService.updateAppearance({
        palette: "custom",
        customPalette: custom,
      });
      expect(repo.upsertAppearance).toHaveBeenCalledWith(
        { palette: "custom", custom_palette: JSON.stringify(custom) },
        "sleeve",
      );
      expect(saved).toMatchObject({ palette: "custom", customPalette: custom });
    });

    it("refuses to select custom when none is saved", async () => {
      repo.findAppearance.mockResolvedValueOnce(row());
      await expect(settingsService.updateAppearance({ palette: "custom" })).rejects.toBeInstanceOf(
        AppearanceRequestError,
      );
      expect(repo.upsertAppearance).not.toHaveBeenCalled();
    });

    it("refuses to select custom while deleting it", async () => {
      repo.findAppearance.mockResolvedValueOnce(row({ custom_palette: custom }));
      await expect(
        settingsService.updateAppearance({ palette: "custom", customPalette: null }),
      ).rejects.toBeInstanceOf(AppearanceRequestError);
    });

    it("selects an already saved custom palette", async () => {
      repo.findAppearance.mockResolvedValueOnce(row({ custom_palette: custom }));
      repo.upsertAppearance.mockResolvedValueOnce(
        row({ palette: "custom", custom_palette: custom }),
      );
      await settingsService.updateAppearance({ palette: "custom" });
      expect(repo.upsertAppearance).toHaveBeenCalledWith({ palette: "custom" }, "sleeve");
    });

    it("falls back to the default palette when the one in use is deleted", async () => {
      repo.findAppearance.mockResolvedValueOnce(row({ palette: "custom", custom_palette: custom }));
      repo.upsertAppearance.mockResolvedValueOnce(row());
      await settingsService.updateAppearance({ customPalette: null });
      expect(repo.upsertAppearance).toHaveBeenCalledWith(
        { custom_palette: null, palette: "sleeve" },
        "sleeve",
      );
    });

    it("keeps a preset when the custom palette is deleted", async () => {
      repo.findAppearance.mockResolvedValueOnce(row({ palette: "riso", custom_palette: custom }));
      repo.upsertAppearance.mockResolvedValueOnce(row({ palette: "riso" }));
      await settingsService.updateAppearance({ customPalette: null });
      expect(repo.upsertAppearance).toHaveBeenCalledWith({ custom_palette: null }, "sleeve");
    });

    it("leaves the stored palette alone for a font-only update", async () => {
      repo.upsertAppearance.mockResolvedValueOnce(row());
      await settingsService.updateAppearance({ fonts: { body: "inter" } });
      expect(repo.findAppearance).not.toHaveBeenCalled();
    });
  });

  it("changes nothing for an empty update", async () => {
    repo.upsertAppearance.mockResolvedValueOnce(row());
    await settingsService.updateAppearance({});
    expect(repo.upsertAppearance).toHaveBeenCalledWith({}, "sleeve");
  });
});

// ─── Default library ──────────────────────────────────────────────────────────

describe("SettingsService — default library", () => {
  it("returns the stored default library friend_id", async () => {
    repo.findDefaultLibraryFriendId.mockResolvedValueOnce(5);
    await expect(settingsService.getDefaultLibrary()).resolves.toEqual({ friend_id: 5 });
  });

  it("throws when updating to a non-existent library", async () => {
    mockFindById.mockResolvedValueOnce(null);
    await expect(settingsService.updateDefaultLibrary(9)).rejects.toThrow(/does not exist/);
    expect(repo.upsertDefaultLibraryFriendId).not.toHaveBeenCalled();
  });

  it("upserts the default library when the friend exists", async () => {
    mockFindById.mockResolvedValueOnce({ id: 3, username: "alice" });
    repo.upsertDefaultLibraryFriendId.mockResolvedValueOnce(3);
    await expect(settingsService.updateDefaultLibrary(3)).resolves.toEqual({ friend_id: 3 });
    expect(repo.upsertDefaultLibraryFriendId).toHaveBeenCalledWith(3);
  });
});

// ─── Suggestion scope ─────────────────────────────────────────────────────────

describe("SettingsService — suggestion scope", () => {
  it("defaults a library that never chose to its own library", async () => {
    repo.findRecommendationScope.mockResolvedValueOnce(null);
    await expect(settingsService.getRecommendationSettings(4)).resolves.toEqual({
      friend_id: 4,
      scope: "library",
      isDefault: true,
    });
  });

  it("returns a saved choice", async () => {
    repo.findRecommendationScope.mockResolvedValueOnce("all");
    await expect(settingsService.getRecommendationSettings(4)).resolves.toEqual({
      friend_id: 4,
      scope: "all",
      isDefault: false,
    });
  });

  it("saves a choice for an existing library", async () => {
    mockFindById.mockResolvedValueOnce({ id: 4, username: "dj" });
    repo.upsertRecommendationScope.mockResolvedValueOnce("all");
    await expect(settingsService.updateRecommendationSettings(4, "all")).resolves.toEqual({
      friend_id: 4,
      scope: "all",
      isDefault: false,
    });
    expect(repo.upsertRecommendationScope).toHaveBeenCalledWith(4, "all");
  });

  it("refuses a library that doesn't exist", async () => {
    mockFindById.mockResolvedValueOnce(null);
    await expect(settingsService.updateRecommendationSettings(99, "all")).rejects.toThrow(
      /does not exist/,
    );
    expect(repo.upsertRecommendationScope).not.toHaveBeenCalled();
  });

  it("resolves a request's scope from the saved setting when it names none", async () => {
    repo.findRecommendationScope.mockResolvedValueOnce(null);
    await expect(settingsService.resolveRecommendationScope(4)).resolves.toEqual({
      scope: "library",
      libraryFriendId: 4,
    });

    repo.findRecommendationScope.mockResolvedValueOnce("all");
    await expect(settingsService.resolveRecommendationScope(4)).resolves.toEqual({
      scope: "all",
      libraryFriendId: null,
    });
  });

  it("lets a request's own scope win without reading the setting", async () => {
    await expect(settingsService.resolveRecommendationScope(4, "library")).resolves.toEqual({
      scope: "library",
      libraryFriendId: 4,
    });
    expect(repo.findRecommendationScope).not.toHaveBeenCalled();
  });
});

// ─── AI prompt ──────────────────────────────────────────────────────────────

describe("SettingsService — AI prompt", () => {
  it("returns the default prompt when no friendId is given", async () => {
    const res = await settingsService.getAiPrompt();
    expect(res).toEqual({
      prompt: "DEFAULT_PROMPT",
      defaultPrompt: "DEFAULT_PROMPT",
      isDefault: true,
    });
    expect(repo.findAiPromptByFriendId).not.toHaveBeenCalled();
  });

  it("returns a stored prompt as non-default", async () => {
    repo.findAiPromptByFriendId.mockResolvedValueOnce("CUSTOM");
    const res = await settingsService.getAiPrompt(1);
    expect(res).toEqual({
      prompt: "CUSTOM",
      defaultPrompt: "DEFAULT_PROMPT",
      isDefault: false,
    });
  });

  it("reports a stored copy of the current default as the default (#1588)", async () => {
    repo.findAiPromptByFriendId.mockResolvedValueOnce("  DEFAULT_PROMPT\n");
    const res = await settingsService.getAiPrompt(1);
    expect(res.isDefault).toBe(true);
  });

  it("falls back to the default when the friend has no stored prompt", async () => {
    repo.findAiPromptByFriendId.mockResolvedValueOnce(null);
    const res = await settingsService.getAiPrompt(1);
    expect(res.isDefault).toBe(true);
    expect(res.prompt).toBe("DEFAULT_PROMPT");
  });

  it("deletes the override and returns default when the new prompt is blank", async () => {
    const res = await settingsService.updateAiPrompt(1, "   ");
    expect(repo.deleteAiPrompt).toHaveBeenCalledWith(1);
    expect(repo.upsertAiPrompt).not.toHaveBeenCalled();
    expect(res).toEqual({ prompt: "DEFAULT_PROMPT", isDefault: true });
  });

  it("trims and upserts a non-blank prompt", async () => {
    repo.upsertAiPrompt.mockResolvedValueOnce("saved");
    const res = await settingsService.updateAiPrompt(1, "  hello  ");
    expect(repo.upsertAiPrompt).toHaveBeenCalledWith(1, "hello");
    expect(res).toEqual({ prompt: "saved", isDefault: false });
  });
});

// ─── Gamdl settings ─────────────────────────────────────────────────────────

describe("SettingsService — gamdl settings", () => {
  it("ensures then returns gamdl settings", async () => {
    const settings = { friend_id: 1, cookies_path: "/c" };
    repo.findGamdlSettingsByFriendId.mockResolvedValueOnce(settings);
    await expect(settingsService.getGamdlSettings(1)).resolves.toBe(settings);
    expect(repo.ensureGamdlSettings).toHaveBeenCalledWith(1);
  });

  it("throws if gamdl settings cannot be created/retrieved", async () => {
    repo.findGamdlSettingsByFriendId.mockResolvedValueOnce(null);
    await expect(settingsService.getGamdlSettings(1)).rejects.toThrow(/create or retrieve/);
  });

  it("ensures then applies gamdl updates", async () => {
    repo.updateGamdlSettings.mockResolvedValueOnce({ friend_id: 1 });
    const res = await settingsService.updateGamdlSettings(1, { sample_rate_cap: 96000 });
    expect(repo.ensureGamdlSettings).toHaveBeenCalledWith(1);
    expect(repo.updateGamdlSettings).toHaveBeenCalledWith(1, { sample_rate_cap: 96000 });
    expect(res).toEqual({ friend_id: 1 });
    // The Apple Music provider's settings follow, for the new path (#1677).
    expect(mirrorGamdl).toHaveBeenCalledWith(1, { friend_id: 1 });
  });

  it("does not mirror an update that changed nothing", async () => {
    repo.updateGamdlSettings.mockResolvedValueOnce(null);
    await expect(settingsService.updateGamdlSettings(1, {})).resolves.toBeNull();
    expect(mirrorGamdl).not.toHaveBeenCalled();
  });

  it("throws when reset returns nothing", async () => {
    repo.resetGamdlSettings.mockResolvedValueOnce(null);
    await expect(settingsService.resetGamdlSettings(1)).rejects.toThrow(/reset settings/);
  });

  it("returns the reset settings on success", async () => {
    const reset = { friend_id: 1, cookies_path: null };
    repo.resetGamdlSettings.mockResolvedValueOnce(reset);
    await expect(settingsService.resetGamdlSettings(1)).resolves.toBe(reset);
    expect(mirrorGamdl).toHaveBeenCalledWith(1, reset);
  });
});
