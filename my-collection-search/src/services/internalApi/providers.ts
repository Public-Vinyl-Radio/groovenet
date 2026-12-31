import type {
  ProviderSecretFileResponse,
  ProviderSettingsResponse,
  ProvidersListResponse,
} from "@groovenet/contracts";
import { http } from "@/services/http";

/** Every registered download provider, with its health and what it can do (#1676, #1724). */
export async function fetchDownloadProviders(): Promise<ProvidersListResponse> {
  return await http<ProvidersListResponse>("/api/providers", { cache: "no-store" });
}

export async function fetchProviderSettings(
  providerId: string,
  friendId: number,
): Promise<ProviderSettingsResponse> {
  return await http<ProviderSettingsResponse>(
    `/api/providers/${providerId}/settings?friend_id=${friendId}`,
    { cache: "no-store" },
  );
}

export async function saveProviderSettings(
  providerId: string,
  friendId: number,
  values: Record<string, unknown>,
): Promise<ProviderSettingsResponse> {
  return await http<ProviderSettingsResponse>(`/api/providers/${providerId}/settings`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ friend_id: friendId, values }),
  });
}

export async function uploadProviderFile(
  providerId: string,
  key: string,
  file: File,
): Promise<ProviderSecretFileResponse> {
  const form = new FormData();
  form.append("file", file);
  return await http<ProviderSecretFileResponse>(`/api/providers/${providerId}/files/${key}`, {
    method: "PUT",
    body: form,
  });
}

export async function deleteProviderFile(
  providerId: string,
  key: string,
): Promise<ProviderSecretFileResponse> {
  return await http<ProviderSecretFileResponse>(`/api/providers/${providerId}/files/${key}`, {
    method: "DELETE",
  });
}
