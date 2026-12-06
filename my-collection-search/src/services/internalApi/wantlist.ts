import type { WantlistAddResponse, WantlistRemoveResponse } from "@groovenet/contracts";
import { http } from "@/services/http";

/**
 * Add a release to the owner's Discogs wantlist (#1416). Owner profile only: it
 * changes the real Discogs account. The album is wanted here as soon as it
 * returns, unless `outcome` is `not_imported` (see `error`).
 */
export async function addToWantlist(
  releaseId: string,
  notes?: string,
): Promise<WantlistAddResponse> {
  return await http<WantlistAddResponse>("/api/wantlist", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ release_id: releaseId, ...(notes ? { notes } : {}) }),
  });
}

/** Take a release off the owner's Discogs wantlist; its album becomes passed. */
export async function removeFromWantlist(releaseId: string): Promise<WantlistRemoveResponse> {
  return await http<WantlistRemoveResponse>(`/api/wantlist/${encodeURIComponent(releaseId)}`, {
    method: "DELETE",
  });
}
