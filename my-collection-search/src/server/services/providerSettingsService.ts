import type { ProviderSettingsField, ProviderSettingsSchema } from "@groovenet/contracts";
import { providerSettingsSchemaSchema } from "@groovenet/contracts";
import { downloadProviderRepository } from "@/server/repositories/downloadProviderRepository";
import { providerSettingsRepository } from "@/server/repositories/providerSettingsRepository";
import { settingsRepository } from "@/server/repositories/settingsRepository";
import type { GamdlSettings } from "@/types/gamdl";

/**
 * Provider settings (#1677, design §3.6). The core keeps no provider-specific
 * knowledge beyond the one built-in: the Apple Music provider's settings are the
 * old gamdl ones, kept in `gamdl_settings` for the previous release and mirrored
 * into `provider_settings`, which is what jobs carry as `options`.
 */

export const APPLE_MUSIC_PROVIDER_ID = "apple-music";

/** The gamdl row as the job fields the worker reads. */
export function gamdlToOptions(settings: GamdlSettings): Record<string, unknown> {
  return {
    quality: settings.audio_quality,
    sample_rate_cap: settings.sample_rate_cap,
    lossless_fallback: settings.lossless_fallback,
    save_cover: settings.save_cover,
    cover_format: settings.cover_format,
    save_lyrics: settings.save_lyrics,
    lyrics_format: settings.lyrics_format,
    overwrite_existing: settings.overwrite_existing,
    skip_music_videos: settings.skip_music_videos,
    max_retries: settings.max_retries,
  };
}

function clean(field: ProviderSettingsField, value: unknown): unknown {
  switch (field.type) {
    case "boolean":
      return typeof value === "boolean" ? value : field.default;
    case "enum":
      return typeof value === "string" && field.options.some((o) => o.value === value)
        ? value
        : field.default;
    case "integer": {
      if (typeof value !== "number" || !Number.isInteger(value)) return field.default;
      if (field.min !== undefined && value < field.min) return field.default;
      if (field.max !== undefined && value > field.max) return field.default;
      return value;
    }
  }
}

/** Keep only the schema's fields, each valid or at its default. */
export function applySettingsSchema(
  schema: ProviderSettingsSchema,
  values: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(schema.fields.map((f) => [f.key, clean(f, values[f.key])]));
}

export const providerSettingsService = {
  /** The `options` a job for this provider and library carries. */
  async optionsFor(providerId: string, friendId: number): Promise<Record<string, unknown>> {
    let values = await providerSettingsRepository.get(providerId, friendId);
    if (!values && providerId === APPLE_MUSIC_PROVIDER_ID) {
      // Nothing copied yet (a library added since the migration, or a write by the
      // previous release): the gamdl row is still the source of truth.
      await settingsRepository.ensureGamdlSettings(friendId);
      const gamdl = await settingsRepository.findGamdlSettingsByFriendId(friendId);
      if (gamdl) values = gamdlToOptions(gamdl);
    }
    values ??= {};
    const row = await downloadProviderRepository.get(providerId);
    const schema = providerSettingsSchemaSchema.safeParse(row?.manifest?.settings_schema);
    return schema.success ? applySettingsSchema(schema.data, values) : values;
  },

  /** Mirror a gamdl write into the Apple Music provider's settings. */
  async mirrorGamdl(friendId: number, settings: GamdlSettings): Promise<void> {
    await providerSettingsRepository.put(
      APPLE_MUSIC_PROVIDER_ID,
      friendId,
      gamdlToOptions(settings),
    );
  },
};
