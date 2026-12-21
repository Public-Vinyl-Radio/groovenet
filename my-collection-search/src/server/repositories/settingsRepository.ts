import { CURRENT_TEMPLATE_VERSIONS } from "@/lib/embeddings/templateVersions";
import { dbQuery } from "@/lib/serverDb";
import type { GamdlSettings, GamdlSettingsUpdate } from "@/types/gamdl";
import type { EmbeddingModelKind, EmbeddingModelSettings } from "@/types/embeddings";
import type { RecommendationScope } from "@/types/recommendations";

const GAMDL_ALLOWED_FIELDS = [
  "audio_quality",
  "sample_rate_cap",
  "lossless_fallback",
  "save_cover",
  "cover_format",
  "save_lyrics",
  "lyrics_format",
  "overwrite_existing",
  "skip_music_videos",
  "max_retries",
] as const;

type GamdlField = (typeof GAMDL_ALLOWED_FIELDS)[number];

const APPEARANCE_COLUMNS = [
  "palette",
  "font_display",
  "font_body",
  "font_label",
  "font_data",
  "custom_palette",
  "corners",
  "shadows",
] as const;

type AppearanceColumn = (typeof APPEARANCE_COLUMNS)[number];

export interface AppearanceRow {
  palette: string;
  font_display: string | null;
  font_body: string | null;
  font_label: string | null;
  /** Null until chosen, which means "Same as Labels". */
  font_data: string | null;
  /** Unvalidated JSON; the service parses it. */
  custom_palette: unknown;
  /** Unvalidated; the service resolves it. */
  corners: string;
  /** Null until chosen, which means on; the service resolves it. */
  shadows: string | null;
}

/** Columns to change; undefined leaves one alone, null resets it. `custom_palette` is JSON text. */
export type AppearancePatch = Partial<Record<AppearanceColumn, string | null>>;

export interface BackupPolicyRow {
  /** Unvalidated JSON; the service parses it. */
  policy: unknown;
  updated_at: Date;
}

export class SettingsRepository {
  /** The saved backup policy, or null before anything is saved. */
  async findBackupPolicy(): Promise<BackupPolicyRow | null> {
    const { rows } = await dbQuery<BackupPolicyRow>(
      "SELECT policy, updated_at FROM backup_settings WHERE id = 1",
    );
    return rows[0] ?? null;
  }

  /** Replaces the whole policy (`updated_at` excluded). */
  async upsertBackupPolicy(policy: Record<string, unknown>): Promise<BackupPolicyRow> {
    const { rows } = await dbQuery<BackupPolicyRow>(
      `
      INSERT INTO backup_settings (id, policy, updated_at)
      VALUES (1, $1::jsonb, current_timestamp)
      ON CONFLICT (id)
      DO UPDATE SET policy = EXCLUDED.policy, updated_at = current_timestamp
      RETURNING policy, updated_at
      `,
      [JSON.stringify(policy)],
    );
    return rows[0];
  }

  async findDefaultLibraryFriendId(): Promise<number | null> {
    const { rows } = await dbQuery<{ friend_id: number | null }>(
      "SELECT friend_id FROM default_library_settings WHERE id = 1 LIMIT 1",
    );
    return typeof rows[0]?.friend_id === "number" ? rows[0].friend_id : null;
  }

  async upsertDefaultLibraryFriendId(friendId: number): Promise<number> {
    const { rows } = await dbQuery<{ friend_id: number }>(
      `
      INSERT INTO default_library_settings (id, friend_id, updated_at)
      VALUES (1, $1, current_timestamp)
      ON CONFLICT (id)
      DO UPDATE SET friend_id = EXCLUDED.friend_id, updated_at = current_timestamp
      RETURNING friend_id
      `,
      [friendId],
    );
    return rows[0]?.friend_id ?? friendId;
  }

  /** The saved appearance row, or null when nothing has been chosen. */
  async findAppearance(): Promise<AppearanceRow | null> {
    const { rows } = await dbQuery<AppearanceRow>(
      `SELECT ${APPEARANCE_COLUMNS.join(", ")} FROM appearance_settings WHERE id = 1`,
    );
    return rows[0] ?? null;
  }

  /**
   * Writes only the columns in `patch` (a null font clears it back to the
   * default). A first save with no palette in the patch starts from
   * `insertPalette`, because the column is required.
   */
  async upsertAppearance(patch: AppearancePatch, insertPalette: string): Promise<AppearanceRow> {
    const supplied = APPEARANCE_COLUMNS.filter((column) => patch[column] !== undefined);
    const columns: AppearanceColumn[] = [
      "palette",
      ...supplied.filter((column) => column !== "palette"),
    ];
    const values = columns.map((column) =>
      column === "palette" ? (patch.palette ?? insertPalette) : patch[column],
    );
    const update = supplied.map((column) => `${column} = EXCLUDED.${column}`);
    const { rows } = await dbQuery<AppearanceRow>(
      `
      INSERT INTO appearance_settings (id, ${columns.join(", ")}, updated_at)
      VALUES (1, ${columns.map((_, i) => `$${i + 1}`).join(", ")}, current_timestamp)
      ON CONFLICT (id)
      DO UPDATE SET ${[...update, "updated_at = current_timestamp"].join(", ")}
      RETURNING ${APPEARANCE_COLUMNS.join(", ")}
      `,
      values,
    );
    return rows[0];
  }

  async findAiPromptByFriendId(friendId: number): Promise<string | null> {
    const { rows } = await dbQuery<{ prompt: string | null }>(
      "SELECT prompt FROM ai_prompt_settings WHERE friend_id = $1 LIMIT 1",
      [friendId],
    );
    return typeof rows[0]?.prompt === "string" ? rows[0].prompt : null;
  }

  async upsertAiPrompt(friendId: number, prompt: string): Promise<string> {
    const { rows } = await dbQuery<{ prompt: string }>(
      `
      INSERT INTO ai_prompt_settings (friend_id, prompt, updated_at)
      VALUES ($1, $2, current_timestamp)
      ON CONFLICT (friend_id)
      DO UPDATE SET prompt = EXCLUDED.prompt, updated_at = current_timestamp
      RETURNING prompt
      `,
      [friendId, prompt],
    );
    return rows[0]?.prompt ?? prompt;
  }

  async deleteAiPrompt(friendId: number): Promise<void> {
    await dbQuery("DELETE FROM ai_prompt_settings WHERE friend_id = $1", [friendId]);
  }

  async findRecommendationScope(friendId: number): Promise<RecommendationScope | null> {
    const { rows } = await dbQuery<{ scope: RecommendationScope }>(
      "SELECT scope FROM recommendation_settings WHERE friend_id = $1",
      [friendId],
    );
    return rows[0]?.scope ?? null;
  }

  async upsertRecommendationScope(
    friendId: number,
    scope: RecommendationScope,
  ): Promise<RecommendationScope> {
    const { rows } = await dbQuery<{ scope: RecommendationScope }>(
      `
      INSERT INTO recommendation_settings (friend_id, scope, updated_at)
      VALUES ($1, $2, current_timestamp)
      ON CONFLICT (friend_id)
      DO UPDATE SET scope = EXCLUDED.scope, updated_at = current_timestamp
      RETURNING scope
      `,
      [friendId, scope],
    );
    return rows[0]?.scope ?? scope;
  }

  async ensureGamdlSettings(friendId: number): Promise<void> {
    await dbQuery(
      `
      INSERT INTO gamdl_settings (friend_id)
      VALUES ($1)
      ON CONFLICT (friend_id) DO NOTHING
      `,
      [friendId],
    );
  }

  async findGamdlSettingsByFriendId(friendId: number): Promise<GamdlSettings | null> {
    const { rows } = await dbQuery<GamdlSettings>(
      "SELECT * FROM gamdl_settings WHERE friend_id = $1 LIMIT 1",
      [friendId],
    );
    return rows[0] ?? null;
  }

  async updateGamdlSettings(
    friendId: number,
    updates: GamdlSettingsUpdate,
  ): Promise<GamdlSettings | null> {
    const entries = Object.entries(updates).filter(
      ([key, value]) => value !== undefined && GAMDL_ALLOWED_FIELDS.includes(key as GamdlField),
    );

    if (entries.length === 0) {
      return null;
    }

    const setClause = entries.map(([field], index) => `${field} = $${index + 2}`).join(", ");
    const values = [friendId, ...entries.map(([, value]) => value)];

    const { rows } = await dbQuery<GamdlSettings>(
      `
      UPDATE gamdl_settings
      SET ${setClause}, updated_at = CURRENT_TIMESTAMP
      WHERE friend_id = $1
      RETURNING *
      `,
      values,
    );

    return rows[0] ?? null;
  }

  async resetGamdlSettings(friendId: number): Promise<GamdlSettings | null> {
    await dbQuery("DELETE FROM gamdl_settings WHERE friend_id = $1", [friendId]);
    const { rows } = await dbQuery<GamdlSettings>(
      `
      INSERT INTO gamdl_settings (friend_id)
      VALUES ($1)
      RETURNING *
      `,
      [friendId],
    );
    return rows[0] ?? null;
  }

  /** Initialize once in the app, where the key is available (the migrator has no keys).
   * The migration marks only untouched, empty default sets as uninitialized.
   * A later key must never silently cut reads over to an unbuilt model.
   */
  async seedEmbeddingModelDefaults(model: string, dims: number): Promise<void> {
    await dbQuery(
      `
      UPDATE embedding_model_settings
      SET target_model = $1, target_dims = $2, serving_model = $1, serving_dims = $2,
          serving_template_version = CASE embedding_type WHEN 'identity' THEN $3::int WHEN 'audio_vibe' THEN $4::int ELSE $5::int END,
          default_initialized = true
      WHERE NOT default_initialized
    `,
      [
        model,
        dims,
        CURRENT_TEMPLATE_VERSIONS.identity,
        CURRENT_TEMPLATE_VERSIONS.audio_vibe,
        CURRENT_TEMPLATE_VERSIONS.context,
      ],
    );
  }

  /** Global, not per-friend: the active model is an infra choice, not a user preference (#386). */
  async findEmbeddingModelSettings(
    embeddingType: EmbeddingModelKind,
  ): Promise<EmbeddingModelSettings | null> {
    const { rows } = await dbQuery<EmbeddingModelSettings>(
      "SELECT * FROM embedding_model_settings WHERE embedding_type = $1 LIMIT 1",
      [embeddingType],
    );
    return rows[0] ?? null;
  }

  async listEmbeddingModelSettings(): Promise<EmbeddingModelSettings[]> {
    const { rows } = await dbQuery<EmbeddingModelSettings>(
      "SELECT * FROM embedding_model_settings ORDER BY embedding_type",
    );
    return rows;
  }

  /** What new embedding jobs embed with. Changing this alone doesn't move reads. */
  async updateTargetModel(
    embeddingType: EmbeddingModelKind,
    model: string,
    dims: number,
  ): Promise<EmbeddingModelSettings | null> {
    const { rows } = await dbQuery<EmbeddingModelSettings>(
      `
      UPDATE embedding_model_settings
      SET target_model = $2, target_dims = $3, updated_at = CURRENT_TIMESTAMP
      WHERE embedding_type = $1
      RETURNING *
      `,
      [embeddingType, model, dims],
    );
    return rows[0] ?? null;
  }

  /**
   * What similarity queries read. The cutover step of a model switch (#386)
   * or a template bump (#407); a null `templateVersion` keeps the current one.
   */
  async updateServingModel(
    embeddingType: EmbeddingModelKind,
    model: string,
    dims: number,
    templateVersion?: number,
  ): Promise<EmbeddingModelSettings | null> {
    const { rows } = await dbQuery<EmbeddingModelSettings>(
      `
      UPDATE embedding_model_settings
      SET serving_model = $2,
          serving_dims = $3,
          serving_template_version = COALESCE($4, serving_template_version),
          updated_at = CURRENT_TIMESTAMP
      WHERE embedding_type = $1
      RETURNING *
      `,
      [embeddingType, model, dims, templateVersion ?? null],
    );
    return rows[0] ?? null;
  }
}

export const settingsRepository = new SettingsRepository();
