import { z } from "zod";
import {
  aiPromptSettingsGetResponseSchema,
  aiPromptSettingsPutBodySchema,
  aiPromptSettingsPutResponseSchema,
  aiPromptSettingsQuerySchema,
  appearanceSettingsPutBodySchema,
  appearanceSettingsResponseSchema,
  defaultLibrarySettingsGetResponseSchema,
  defaultLibrarySettingsPutBodySchema,
  defaultLibrarySettingsPutResponseSchema,
  gamdlConnectionTestResponseSchema,
  gamdlSettingsGetResponseSchema,
  gamdlSettingsPutBodySchema,
  gamdlSettingsPutResponseSchema,
  gamdlSettingsResetBodySchema,
  gamdlSettingsResetResponseSchema,
  gamdlSettingsSchema,
  recommendationSettingsPutBodySchema,
  recommendationSettingsResponseSchema,
} from "@/api-contract/schemas";
import type { IntegrationStatus } from "@/lib/integrationKeys";
import { http } from "@/services/http";
import type {
  BackupPolicyGetResponse,
  BackupPolicyUpdate,
  BackupPolicyPutResponse,
  BackupStatusGetResponse,
} from "@groovenet/client";
export type { BackupPolicy, BackupStatus, BackupMetrics } from "@groovenet/client";

export type AiPromptSettingsQuery = z.input<typeof aiPromptSettingsQuerySchema>;
export type AiPromptSettingsResponse = z.infer<typeof aiPromptSettingsGetResponseSchema>;
export type UpdateAiPromptSettingsBody = z.input<typeof aiPromptSettingsPutBodySchema>;
export type UpdateAiPromptSettingsResponse = z.infer<typeof aiPromptSettingsPutResponseSchema>;
export type GamdlSettings = z.infer<typeof gamdlSettingsSchema>;
export type GamdlSettingsResponse = z.infer<typeof gamdlSettingsGetResponseSchema>;
export type UpdateGamdlSettingsBody = z.input<typeof gamdlSettingsPutBodySchema>;
export type UpdateGamdlSettingsResponse = z.infer<typeof gamdlSettingsPutResponseSchema>;
export type ResetGamdlSettingsBody = z.input<typeof gamdlSettingsResetBodySchema>;
export type ResetGamdlSettingsResponse = z.infer<typeof gamdlSettingsResetResponseSchema>;
export type GamdlConnectionTestResponse = z.infer<typeof gamdlConnectionTestResponseSchema>;
export type BackupPolicyResponse = BackupPolicyGetResponse;
export type UpdateBackupPolicyBody = BackupPolicyUpdate;
export type UpdateBackupPolicyResponse = BackupPolicyPutResponse;
export type BackupStatusResponse = BackupStatusGetResponse;
export type DefaultLibrarySettingsResponse = z.infer<
  typeof defaultLibrarySettingsGetResponseSchema
>;
export type UpdateDefaultLibrarySettingsBody = z.input<typeof defaultLibrarySettingsPutBodySchema>;
export type UpdateDefaultLibrarySettingsResponse = z.infer<
  typeof defaultLibrarySettingsPutResponseSchema
>;

export async function fetchDefaultLibrarySettings(): Promise<DefaultLibrarySettingsResponse> {
  return await http<DefaultLibrarySettingsResponse>("/api/settings/default-library", {
    method: "GET",
    cache: "no-store",
  });
}

export async function updateDefaultLibrarySettings(
  body: UpdateDefaultLibrarySettingsBody,
): Promise<UpdateDefaultLibrarySettingsResponse> {
  return await http<UpdateDefaultLibrarySettingsResponse>("/api/settings/default-library", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function fetchAiPromptSettings(
  query: AiPromptSettingsQuery = {},
): Promise<AiPromptSettingsResponse> {
  const params = new URLSearchParams();
  if (typeof query.friend_id === "number") {
    params.set("friend_id", String(query.friend_id));
  }
  const search = params.toString();
  const path = search ? `/api/settings/ai-prompt?${search}` : "/api/settings/ai-prompt";
  return await http<AiPromptSettingsResponse>(path, {
    method: "GET",
    cache: "no-store",
  });
}

export async function updateAiPromptSettings(
  body: UpdateAiPromptSettingsBody,
): Promise<UpdateAiPromptSettingsResponse> {
  return await http<UpdateAiPromptSettingsResponse>("/api/settings/ai-prompt", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export type RecommendationSettingsResponse = z.infer<typeof recommendationSettingsResponseSchema>;
export type UpdateRecommendationSettingsBody = z.input<typeof recommendationSettingsPutBodySchema>;

/** Whether a library's suggestions stay in that library or search every library. */
export async function fetchRecommendationSettings(
  friendId: number,
): Promise<RecommendationSettingsResponse> {
  return await http<RecommendationSettingsResponse>(
    `/api/settings/recommendations?friend_id=${encodeURIComponent(String(friendId))}`,
    { method: "GET", cache: "no-store" },
  );
}

export async function updateRecommendationSettings(
  body: UpdateRecommendationSettingsBody,
): Promise<RecommendationSettingsResponse> {
  return await http<RecommendationSettingsResponse>("/api/settings/recommendations", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function fetchGamdlSettings(friendId: number): Promise<GamdlSettingsResponse> {
  const params = new URLSearchParams({
    friend_id: String(friendId),
  });
  return await http<GamdlSettingsResponse>(`/api/settings/gamdl?${params.toString()}`, {
    method: "GET",
    cache: "no-store",
  });
}

export async function updateGamdlSettings(
  body: UpdateGamdlSettingsBody,
): Promise<UpdateGamdlSettingsResponse> {
  return await http<UpdateGamdlSettingsResponse>("/api/settings/gamdl", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function resetGamdlSettings(
  body: ResetGamdlSettingsBody,
): Promise<ResetGamdlSettingsResponse> {
  return await http<ResetGamdlSettingsResponse>("/api/settings/gamdl/actions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "reset_settings", ...body }),
  });
}

export async function testGamdlConnection(): Promise<GamdlConnectionTestResponse> {
  return await http<GamdlConnectionTestResponse>("/api/settings/gamdl/actions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "test_connection" }),
  });
}

export async function fetchBackupPolicy(): Promise<BackupPolicyResponse> {
  return await http<BackupPolicyResponse>("/api/settings/backup", {
    method: "GET",
    cache: "no-store",
  });
}

export async function fetchBackupStatus(): Promise<BackupStatusResponse> {
  return await http<BackupStatusResponse>("/api/settings/backup/status", {
    method: "GET",
    cache: "no-store",
  });
}

export async function runBackupNow(): Promise<BackupStatusResponse> {
  return await http<BackupStatusResponse>("/api/settings/backup/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
}

export async function updateBackupPolicy(
  body: UpdateBackupPolicyBody,
): Promise<UpdateBackupPolicyResponse> {
  return await http<UpdateBackupPolicyResponse>("/api/settings/backup", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export type AppearanceSettingsResponse = z.infer<typeof appearanceSettingsResponseSchema>;
export type UpdateAppearanceSettingsBody = z.input<typeof appearanceSettingsPutBodySchema>;

export async function fetchAppearanceSettings(): Promise<AppearanceSettingsResponse> {
  return await http<AppearanceSettingsResponse>("/api/settings/appearance", {
    method: "GET",
    cache: "no-store",
  });
}

export async function updateAppearanceSettings(
  body: UpdateAppearanceSettingsBody,
): Promise<AppearanceSettingsResponse> {
  return await http<AppearanceSettingsResponse>("/api/settings/appearance", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Which optional keys are configured (owner only). Presence, never values (#1279). */
export async function fetchIntegrationStatus(): Promise<IntegrationStatus> {
  return await http<IntegrationStatus>("/api/settings/integrations", {
    method: "GET",
    cache: "no-store",
  });
}

/** Open-data sources for artist context (#1333): off by default, owner switches them. */
export async function fetchOpenDataSettings(): Promise<
  import("@groovenet/contracts").OpenDataSettings
> {
  return http("/api/settings/open-data");
}
export async function updateOpenDataSettings(
  enabled: boolean,
): Promise<import("@groovenet/contracts").OpenDataSettings> {
  return http("/api/settings/open-data", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

/** Banner categories the current profile receives (#1579). */
export async function fetchNotificationPreferences(): Promise<
  import("@groovenet/contracts").NotificationPreferencesResponse
> {
  return http("/api/notifications/preferences", { cache: "no-store" });
}
export async function updateNotificationPreference(
  category: string,
  enabled: boolean,
): Promise<import("@groovenet/contracts").NotificationPreferencesResponse> {
  return http("/api/notifications/preferences", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ preferences: [{ category, enabled }] }),
  });
}

/** Local-model fact extraction (#1334): the setting, the model, and why it can't run. */
export async function fetchLocalModelSettings(): Promise<
  import("@groovenet/contracts").LocalModelSettings
> {
  return http("/api/settings/local-model");
}
export async function updateLocalModelSettings(
  enabled: boolean,
): Promise<import("@groovenet/contracts").LocalModelSettings> {
  return http("/api/settings/local-model", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}
