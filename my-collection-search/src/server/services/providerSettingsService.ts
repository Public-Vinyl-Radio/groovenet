import type {
  ProviderSecretFileInfo,
  ProviderSettingsResponse,
  ProviderSettingsSchema,
  ProviderValueField,
} from "@groovenet/contracts";
import { SECRET_FILE_MAX_BYTES, providerSettingsSchemaSchema } from "@groovenet/contracts";
import { downloadProviderRepository } from "@/server/repositories/downloadProviderRepository";
import { providerSecretFileRepository } from "@/server/repositories/providerSecretFileRepository";
import { providerSettingsRepository } from "@/server/repositories/providerSettingsRepository";
import { settingsRepository } from "@/server/repositories/settingsRepository";
import type { GamdlSettings, GamdlSettingsUpdate } from "@/types/gamdl";

/**
 * Provider settings (#1677, design §3.6). The form, the values and the secret files
 * all come from the provider's own `settings_schema` (#1724). The one thing the core
 * still knows by name is the Apple Music provider's old home for its settings: they
 * are kept in `gamdl_settings` for the previous release and mirrored into
 * `provider_settings`, which is what jobs carry as `options`. That mirror, and the
 * fallback in `optionsFor`, go with `gamdl_settings` at the contract step.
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

function clean(field: ProviderValueField, value: unknown): unknown {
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
  // A secret file is not a value: it has its own store and never rides on a job.
  return Object.fromEntries(
    schema.fields.flatMap((f) =>
      f.type === "secret_file" ? [] : [[f.key, clean(f, values[f.key])]],
    ),
  );
}

/**
 * The inverse of `gamdlToOptions`, for the previous release (#1477): while it can still run
 * (a colour swap, a rollback) it reads `gamdl_settings`, so a change made through the
 * generic form is written there too. Drops with `gamdl_settings` at the contract step.
 */
export function optionsToGamdl(options: Record<string, unknown>): GamdlSettingsUpdate {
  const { quality, ...rest } = options;
  return {
    ...(quality === undefined ? {} : { audio_quality: quality }),
    ...rest,
  } as GamdlSettingsUpdate;
}

/** Why a secret file was refused: the route answers 400 with the message, 404 for `not_found`. */
export class ProviderSettingsError extends Error {
  constructor(
    readonly code: "not_found" | "invalid",
    message: string,
  ) {
    super(message);
  }
}

async function schemaOf(providerId: string): Promise<ProviderSettingsSchema | null> {
  const row = await downloadProviderRepository.get(providerId);
  const parsed = providerSettingsSchemaSchema.safeParse(row?.manifest?.settings_schema);
  return parsed.success ? parsed.data : null;
}

const fileInfo = (
  meta?: { filename: string; size_bytes: number; updated_at: Date | string } | null,
): ProviderSecretFileInfo => ({
  present: Boolean(meta),
  filename: meta?.filename ?? null,
  size_bytes: meta?.size_bytes ?? null,
  updated_at: meta ? new Date(meta.updated_at).toISOString() : null,
});

/** The secret-file field a key names, or a `not_found` error. */
async function secretField(providerId: string, key: string) {
  const field = (await schemaOf(providerId))?.fields.find(
    (f) => f.type === "secret_file" && f.key === key,
  );
  if (!field || field.type !== "secret_file") {
    throw new ProviderSettingsError("not_found", "This provider declares no such file");
  }
  return field;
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
    const schema = await schemaOf(providerId);
    return schema ? applySettingsSchema(schema, values) : values;
  },

  /** What the generic Settings form needs for one provider and library, or null without a schema. */
  async describe(providerId: string, friendId: number): Promise<ProviderSettingsResponse | null> {
    const schema = await schemaOf(providerId);
    if (!schema) return null;
    const [values, files] = await Promise.all([
      this.optionsFor(providerId, friendId),
      providerSecretFileRepository.list(providerId),
    ]);
    return {
      provider_id: providerId as ProviderSettingsResponse["provider_id"],
      friend_id: friendId,
      schema,
      values,
      files: Object.fromEntries(
        schema.fields
          .filter((f) => f.type === "secret_file")
          .map((f) => [f.key, fileInfo(files.find((file) => file.key === f.key))]),
      ),
    };
  },

  /**
   * Keep the values the owner chose, each checked against the schema. Returns what was
   * stored, or null when the provider declares no schema.
   */
  async save(
    providerId: string,
    friendId: number,
    values: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    const schema = await schemaOf(providerId);
    if (!schema) return null;
    // Merge over what is stored, so a form that sends one field keeps the rest.
    const merged = applySettingsSchema(schema, {
      ...(await this.optionsFor(providerId, friendId)),
      ...values,
    });
    await providerSettingsRepository.put(providerId, friendId, merged);
    if (providerId === APPLE_MUSIC_PROVIDER_ID) {
      await settingsRepository.ensureGamdlSettings(friendId);
      await settingsRepository.updateGamdlSettings(friendId, optionsToGamdl(merged));
    }
    return merged;
  },

  /** Store an uploaded secret file under the field that declares it. */
  async putFile(
    providerId: string,
    key: string,
    filename: string,
    content: Buffer,
  ): Promise<ProviderSecretFileInfo> {
    const field = await secretField(providerId, key);
    if (content.length === 0) throw new ProviderSettingsError("invalid", "The file is empty");
    const limit = Math.min(field.max_bytes ?? SECRET_FILE_MAX_BYTES, SECRET_FILE_MAX_BYTES);
    if (content.length > limit) {
      throw new ProviderSettingsError("invalid", `The file is larger than ${limit} bytes`);
    }
    const extension = /\.[^.]+$/.exec(filename)?.[0].toLowerCase();
    if (field.accept?.length && !field.accept.some((a) => a.toLowerCase() === extension)) {
      throw new ProviderSettingsError(
        "invalid",
        `Please upload a ${field.accept.join(" or ")} file`,
      );
    }
    const stored = await providerSecretFileRepository.put(
      providerId,
      key,
      filename.slice(0, 200),
      content,
    );
    return fileInfo(stored);
  },

  async deleteFile(providerId: string, key: string): Promise<ProviderSecretFileInfo> {
    await secretField(providerId, key);
    await providerSecretFileRepository.delete(providerId, key);
    return fileInfo(null);
  },

  /** The file as the provider fetches it, or null while none is uploaded. */
  async readFile(providerId: string, key: string) {
    await secretField(providerId, key);
    return providerSecretFileRepository.get(providerId, key);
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
