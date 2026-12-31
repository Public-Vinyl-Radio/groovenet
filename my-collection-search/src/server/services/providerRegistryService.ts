import { z } from "zod";
import {
  MAX_SUPPORTED_PROVIDER_CONTRACT,
  PROVIDER_HEARTBEAT_STALE_SECONDS,
  isSupportedProviderContract,
  providerHealthSchema,
  providerHeartbeatSchema,
  providerIdSchema,
  providerManifestSchema,
  type ProviderHealth,
  type ProviderHeartbeatResponse,
  type ProviderState,
  type ProviderStatus,
} from "@groovenet/contracts";
import { getRedisConnection } from "@/lib/redis";
import {
  downloadProviderRepository,
  type DownloadProviderRow,
} from "@/server/repositories/downloadProviderRepository";

/**
 * The download provider registry (#1676, design §3.5). Registration is the
 * heartbeat: a provider PUTs its manifest and health at start and every 30 s,
 * and the app derives what it is from the row and the clock alone. Nothing here
 * calls a provider, and a provider that went away stays listed, as down.
 */

/** The queue a provider's jobs wait on once per-provider queues land (#1677). */
export const providerQueueKey = (id: string) => `download_queue:${id}`;

/**
 * What the app needs from any heartbeat, whatever contract it speaks. A manifest
 * from a contract this release does not know is stored and shown as incompatible,
 * so it only has to be recognisable, not valid v1.
 */
const envelopeSchema = z.looseObject({
  contract: z.number().int().min(1),
  id: providerIdSchema,
  name: z.string().min(1).max(200),
  version: z.string().min(1).max(100),
  kind: z.string().min(1).max(32),
});

export type HeartbeatOutcome =
  { ok: true; response: ProviderHeartbeatResponse } | { ok: false; status: 400; error: string };

const DOWN_HEALTH: ProviderHealth = { state: "down", detail: "Unreadable health report" };

/** What a row says about its provider right now. Pure: `now` and `queueDepth` come in. */
export function toProviderStatus(
  row: DownloadProviderRow,
  now: number,
  queueDepth: number,
): ProviderStatus {
  const supported = isSupportedProviderContract(row.contract);
  const health = providerHealthSchema.safeParse(row.health);
  const reported = health.success ? health.data : DOWN_HEALTH;
  const lastHeartbeat = new Date(row.last_heartbeat_at).getTime();
  const age = Math.max(0, Math.floor((now - lastHeartbeat) / 1000));
  const stale = age > PROVIDER_HEARTBEAT_STALE_SECONDS;

  let state: ProviderState;
  let detail: string | undefined;
  if (!supported) {
    state = "incompatible";
    detail = `Speaks contract ${row.contract}; this app speaks up to ${MAX_SUPPORTED_PROVIDER_CONTRACT}`;
  } else if (stale) {
    state = "down";
    detail = `No heartbeat for ${age} s`;
  } else {
    state = reported.state;
    detail = reported.detail;
  }

  // Only a manifest this release can read has routing and capabilities to show.
  const manifest = supported ? providerManifestSchema.safeParse(row.manifest) : null;
  return {
    id: row.id as ProviderStatus["id"],
    name: row.name,
    version: row.version,
    kind: row.kind as ProviderStatus["kind"],
    contract: row.contract,
    enabled: row.enabled,
    state,
    routable: row.enabled && supported && !stale && reported.state !== "down",
    ...(detail ? { detail } : {}),
    health: reported,
    ...(manifest?.success
      ? {
          accepts: manifest.data.accepts,
          scopes: manifest.data.scopes,
          capabilities: manifest.data.capabilities,
          ...(manifest.data.settings_schema
            ? { settings_schema: manifest.data.settings_schema }
            : {}),
        }
      : {}),
    first_seen_at: new Date(row.first_seen_at).toISOString(),
    last_heartbeat_at: new Date(lastHeartbeat).toISOString(),
    heartbeat_age_seconds: age,
    queue_depth: queueDepth,
  };
}

async function queueDepth(id: string): Promise<number> {
  try {
    return await getRedisConnection().llen(providerQueueKey(id));
  } catch {
    // A Redis blip must not hide the registry; the redis row on the System page says why.
    return 0;
  }
}

export const providerRegistryService = {
  /** Take one heartbeat. `pathId` is the id in the URL, which the body must repeat. */
  async heartbeat(pathId: string, body: unknown, now = Date.now()): Promise<HeartbeatOutcome> {
    const envelope = envelopeSchema.safeParse(body);
    if (!envelope.success) {
      return { ok: false, status: 400, error: "Not a provider heartbeat" };
    }
    if (envelope.data.id !== pathId) {
      return { ok: false, status: 400, error: "The body id does not match the URL" };
    }

    // The contract decides how strictly to read the rest. One this release does not
    // speak is kept as it came, to be listed and never routed.
    const supported = isSupportedProviderContract(envelope.data.contract);
    let health: ProviderHealth = DOWN_HEALTH;
    let manifest: Record<string, unknown> = {};
    if (supported) {
      const full = providerHeartbeatSchema.safeParse(body);
      if (!full.success) {
        const first = full.error.issues[0];
        return {
          ok: false,
          status: 400,
          error: `Invalid heartbeat: ${first.path.join(".") || "body"} ${first.message}`,
        };
      }
      const { health: reported, ...rest } = full.data;
      health = reported;
      manifest = rest;
    } else {
      const reported = providerHealthSchema.safeParse((body as { health?: unknown }).health);
      health = reported.success ? reported.data : DOWN_HEALTH;
      const { health: _health, ...rest } = body as Record<string, unknown>;
      manifest = rest;
    }

    const row = await downloadProviderRepository.upsertHeartbeat({
      id: envelope.data.id,
      name: envelope.data.name,
      version: envelope.data.version,
      kind: envelope.data.kind,
      contract: envelope.data.contract,
      manifest,
      health,
    });
    const status = toProviderStatus(row, now, 0);
    return {
      ok: true,
      response: {
        id: status.id,
        state: status.state,
        routable: status.routable,
        contract_supported: supported,
        supported_contract: MAX_SUPPORTED_PROVIDER_CONTRACT,
      },
    };
  },

  /** Every provider ever registered, with its queue depth. */
  async list(now = Date.now()): Promise<ProviderStatus[]> {
    const rows = await downloadProviderRepository.list();
    return Promise.all(
      rows.map(async (row) => toProviderStatus(row, now, await queueDepth(row.id))),
    );
  },
};
