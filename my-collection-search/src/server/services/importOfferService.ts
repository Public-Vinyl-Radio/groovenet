import { promises as fs } from "node:fs";
import path from "node:path";
import {
  fetchResultSchema,
  importOffersBodySchema,
  importResolveBodySchema,
  type ImportAcceptedOffer,
  type ImportNextResponse,
  type ImportOffer,
  type ImportOffersList,
  type ImportOffersResponse,
  type ImportOfferStatus,
  type ProviderResultResponse,
} from "@groovenet/contracts";
import { getHouseholdOwner } from "@/server/auth/currentUser";
import { getRedisConnection } from "@/lib/redis";
import { downloadProviderRepository } from "@/server/repositories/downloadProviderRepository";
import { friendRepository } from "@/server/repositories/friendRepository";
import {
  importOfferRepository,
  type ImportOfferRow,
} from "@/server/repositories/importOfferRepository";
import { audioAttachService } from "@/server/services/audioAttachService";
import { importMatchService } from "@/server/services/importMatchService";
import { incomingRoot, removeIncomingDir } from "@/server/services/providerJobService";

/**
 * Import offers (#1679, design §5.1). An import provider (the watch folder) tells the app
 * about files it found; the app matches them, the owner settles what it could not, and an
 * accepted offer's file is copied by the provider into its incoming directory and attached
 * here. The original in the watched folder is never touched by anything.
 */

export type ServiceResult<T> =
  { ok: true; value: T } | { ok: false; status: 400 | 404 | 409; error: string };

const fail = (
  status: 400 | 404 | 409,
  error: string,
): { ok: false; status: 400 | 404 | 409; error: string } => ({
  ok: false,
  status,
  error,
});

const scanKey = (provider: string) => `import_scan_requested:${provider}`;
const REVIEW_LIMIT = 500;

/** The output directory an accepted offer's file is copied into, under the provider's mount. */
export const offerOutputDir = (id: number) => `offer-${id}`;

/** Imports land in the household owner's library. */
async function libraryFriendId(): Promise<number | null> {
  const owner = await getHouseholdOwner();
  return owner?.discogs_username ? friendRepository.findIdByUsername(owner.discogs_username) : null;
}

async function importProvider(id: string) {
  const row = await downloadProviderRepository.get(id);
  return row && row.kind === "import" ? row : null;
}

function toOffer(row: ImportOfferRow): ImportOffer {
  return {
    id: row.id,
    provider: row.provider,
    status: row.status,
    path: row.file_path,
    sha256: row.sha256,
    size_bytes: Number(row.size_bytes),
    duration_seconds: row.duration_seconds,
    format: row.format,
    tags: row.tags,
    track_id: row.track_id,
    policy: row.policy,
    reason: row.reason,
    candidates: row.candidates,
    error: row.error,
    created_at: new Date(row.created_at).toISOString(),
  };
}

const invalid = (error: { issues: { path: PropertyKey[]; message: string }[] }) =>
  `Invalid body: ${error.issues[0].path.join(".") || "body"} ${error.issues[0].message}`;

export const importOfferService = {
  /** `POST /api/providers/{id}/offers`: match each file and record what the app decided. */
  async offer(providerId: string, body: unknown): Promise<ServiceResult<ImportOffersResponse>> {
    if (!(await importProvider(providerId))) return fail(404, "No such import provider");
    const parsed = importOffersBodySchema.safeParse(body);
    if (!parsed.success) return fail(400, invalid(parsed.error));
    const friendId = await libraryFriendId();
    if (friendId === null) return fail(409, "The household owner has no library to import into");

    const offers: ImportOffersResponse["offers"] = [];
    for (const file of parsed.data.files) {
      const match = await importMatchService.match(friendId, file);
      const row = await importOfferRepository.insertIfNew({
        provider: providerId,
        friend_id: friendId,
        sha256: file.sha256,
        file_path: file.path,
        size_bytes: file.size_bytes,
        duration_seconds: file.duration_seconds,
        format: file.format,
        tags: file.tags,
        status: match.status,
        match_method: match.method,
        reason: match.reason,
        track_id: match.track_id,
        candidates: match.candidates,
      });
      offers.push({ sha256: file.sha256, status: row ? match.status : "known" });
    }
    return { ok: true, value: { offers } };
  },

  /** `POST /api/providers/{id}/offers/next`: what to copy, and whether to scan now. */
  async next(providerId: string): Promise<ServiceResult<ImportNextResponse>> {
    if (!(await importProvider(providerId))) return fail(404, "No such import provider");
    const requested = await getRedisConnection().getdel(scanKey(providerId));
    const rows = await importOfferRepository.listAccepted(providerId);
    const accepted: ImportAcceptedOffer[] = rows.map((row) => ({
      offer_id: row.id,
      sha256: row.sha256,
      path: row.file_path,
      output_dir: offerOutputDir(row.id),
    }));
    return { ok: true, value: { scan_requested: requested !== null, accepted } };
  },

  /** `POST /api/providers/{id}/offers/{offerId}/result`: the provider copied the file, or could not. */
  async result(
    providerId: string,
    offerId: number,
    body: unknown,
    request?: Request,
  ): Promise<ServiceResult<ProviderResultResponse>> {
    const offer = await importOfferRepository.get(offerId);
    if (!offer || offer.provider !== providerId) return fail(404, "No such offer");
    const parsed = fetchResultSchema.safeParse(body);
    if (!parsed.success) return fail(400, invalid(parsed.error));
    const result = parsed.data;
    const dir = offerOutputDir(offer.id);

    // Only the caller that moves it out of `accepted` attaches, so a repeat cannot attach twice.
    const finish = async (to: ImportOfferStatus, error: string | null) => {
      if (!(await importOfferRepository.transition(offer.id, ["accepted"], to, { error }))) {
        return fail(409, "The offer is no longer waiting for a file");
      }
      await removeIncomingDir(providerId, dir);
      return { ok: true, value: { outcome: to === "attached" ? "completed" : "failed" } } as const;
    };

    if (result.status === "failed")
      return finish("failed", result.error?.message ?? "The provider failed");
    const file = result.files[0];
    if (!file || !offer.track_id) return finish("failed", "The provider reported no file");

    const base = path.resolve(incomingRoot(providerId), dir);
    const absolute = path.resolve(base, file.path);
    const notAFile = `${file.path} is not a file in the output directory`;
    // The path is the provider's word: it must stay inside this offer's output directory.
    if (!absolute.startsWith(base + path.sep)) return finish("failed", notAFile);
    const stat = await fs.lstat(absolute).catch(() => null);
    if (!stat?.isFile()) return finish("failed", notAFile);

    const attach = await audioAttachService.attach({
      friend_id: offer.friend_id,
      track_id: offer.track_id,
      file: absolute,
      // The write schema has no `import` value yet (expand, then contract: #1477), so the
      // provider column and the provenance say where it came from.
      source: "unknown",
      provider: providerId,
      provenance: {
        import: { path: offer.file_path, sha256: offer.sha256, match_method: offer.match_method },
      },
      policy: offer.policy,
      request,
    });
    if (attach.status === "attached") return finish("attached", null);
    return finish(
      attach.status === "skipped" ? "skipped" : "failed",
      attach.status === "skipped" ? "The track already has audio" : attach.message,
    );
  },

  /** `GET /api/imports`: the Imports page. Review first, then what happened to the rest. */
  async list(): Promise<ImportOffersList> {
    const [rows, counts, providers] = await Promise.all([
      importOfferRepository.list(["review", "accepted", "failed"], REVIEW_LIMIT),
      importOfferRepository.counts(),
      downloadProviderRepository.list(),
    ]);
    return {
      results: rows.map(toOffer),
      counts,
      provider_registered: providers.some((p) => p.kind === "import"),
    };
  },

  /** `POST /api/imports/{id}`: the owner attaches a file to a track, or skips it. */
  async resolve(offerId: number, body: unknown): Promise<ServiceResult<ImportOffer>> {
    const parsed = importResolveBodySchema.safeParse(body);
    if (!parsed.success) return fail(400, invalid(parsed.error));
    const offer = await importOfferRepository.get(offerId);
    if (!offer) return fail(404, "No such offer");
    const action = parsed.data;
    // A failed file may be tried again, so it can be resolved like one in review.
    const from: ImportOfferStatus[] = ["review", "failed"];
    if (action.action === "skip") {
      if (!(await importOfferRepository.transition(offerId, from, "skipped", {}))) {
        return fail(409, "The offer was already settled");
      }
    } else {
      const track = await importOfferRepository.findTrack(offer.friend_id, action.track_id);
      if (!track) return fail(404, "No such track");
      const moved = await importOfferRepository.transition(offerId, from, "accepted", {
        track_id: track.track_id,
        policy: action.policy,
        match_method: "manual",
      });
      if (!moved) return fail(409, "The offer was already settled");
    }
    const updated = await importOfferRepository.get(offerId);
    return { ok: true, value: toOffer(updated!) };
  },

  /** `POST /api/imports/scan`: ask every import provider to scan at its next poll. */
  async requestScan(): Promise<boolean> {
    const providers = (await downloadProviderRepository.list()).filter((p) => p.kind === "import");
    const redis = getRedisConnection();
    await Promise.all(providers.map((p) => redis.set(scanKey(p.id), "1", "EX", 3600)));
    return providers.length > 0;
  },
};
