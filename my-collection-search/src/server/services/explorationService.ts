/**
 * The exploration log (#1437, epic #584): every step of a dig, per household
 * profile, in `exploration_events`. Written automatically by the wantlist
 * service (wanted, unwanted) and explicitly through `POST
 * /api/explorations/events` (the Explore tab, the CLI, MCP). Read as recent
 * events, a per-topic summary, and the latest state per Discogs subject, which
 * the Discogs exploration results use to mark what was dismissed.
 *
 * Logging is a side record: a wantlist call never fails because of it
 * (`logExplorationSafely`).
 */
import {
  EXPLORATION_ACTION_KINDS,
  EXPLORATION_DISMISS_KINDS,
  type ExplorationActionKind,
  type ExplorationEvent,
  type ExplorationEventInput,
  type ExplorationKind,
  type ExplorationSource,
  type ExplorationSubjectState,
  type ExplorationSubjectType,
  type ExplorationTopicSummary,
} from "@groovenet/contracts";
import { CLIENT_HEADER } from "@/lib/analytics/server";
import { getHouseholdOwner } from "@/server/auth/currentUser";
import {
  explorationRepository,
  type ExplorationEventRow,
  type SubjectKindRow,
  type TopicKindRow,
} from "@/server/repositories/explorationRepository";
import { friendRepository } from "@/server/repositories/friendRepository";
import type { DismissedLookup, ExploreSubject } from "@/server/services/discogsExploreService";

export type ExplorationDeps = {
  repo: Pick<typeof explorationRepository, "insert" | "list" | "topicKinds" | "subjectKinds">;
  /** The owner's library (`DISCOGS_USERNAME`), the one digs explore against. */
  ownerFriendId: () => Promise<number | null>;
  ownerProfileId: () => Promise<string | null>;
  logError: (message: string, error: unknown) => void;
};

export const defaultExplorationDeps: ExplorationDeps = {
  repo: explorationRepository,
  ownerFriendId: async () => {
    const username = process.env.DISCOGS_USERNAME?.trim();
    return username ? friendRepository.findIdByUsername(username) : null;
  },
  ownerProfileId: async () => (await getHouseholdOwner())?.id ?? null,
  logError: (message, error) => console.error(`[explorations] ${message}`, error),
};

/**
 * Where an event came from when the caller did not say: the CLI and MCP
 * server name themselves in `X-Groovenet-Client`, anything else is `fallback`.
 */
export function sourceFor(
  explicit: ExplorationSource | undefined,
  request: Request | undefined,
  fallback: ExplorationSource,
): ExplorationSource {
  if (explicit) return explicit;
  const client = request?.headers.get(CLIENT_HEADER)?.trim().toLowerCase();
  return client === "cli" || client === "mcp" ? client : fallback;
}

/** An event as stored: the note goes into `evidence.note`. */
export function toRow(
  input: ExplorationEventInput,
  ctx: {
    profileId: string;
    friendId: number | null;
    source: ExplorationSource;
    releaseId?: string | null;
  },
): ExplorationEventRow {
  const evidence = input.note ? { ...input.evidence, note: input.note } : (input.evidence ?? null);
  return {
    profile_id: ctx.profileId,
    friend_id: ctx.friendId,
    topic: input.topic?.trim() || null,
    source: input.source ?? ctx.source,
    kind: input.kind,
    discogs_master_id: input.discogs_master_id ?? null,
    discogs_release_id: input.discogs_release_id ?? null,
    discogs_artist_id: input.discogs_artist_id ?? null,
    discogs_label_id: input.discogs_label_id ?? null,
    release_id: ctx.releaseId ?? null,
    evidence,
  };
}

/** Log a batch for a profile against the owner's library. Returns how many were logged. */
export async function logExplorations(
  profileId: string,
  events: ExplorationEventInput[],
  source: ExplorationSource,
  deps: ExplorationDeps = defaultExplorationDeps,
): Promise<number> {
  const friendId = await deps.ownerFriendId();
  return deps.repo.insert(events.map((e) => toRow(e, { profileId, friendId, source })));
}

/**
 * Log one event and never throw: for automatic logging beside another action
 * (the wantlist). With no profile given, the owner's. A failure is logged to
 * the console and reported as false.
 */
export async function logExplorationSafely(
  event: ExplorationEventInput,
  ctx: { profileId?: string | null; source: ExplorationSource; releaseId?: string | null },
  deps: ExplorationDeps = defaultExplorationDeps,
): Promise<boolean> {
  try {
    const profileId = ctx.profileId ?? (await deps.ownerProfileId());
    if (!profileId) throw new Error("No household profile to log against");
    const friendId = await deps.ownerFriendId();
    const row = toRow(event, { profileId, friendId, source: ctx.source, releaseId: ctx.releaseId });
    await deps.repo.insert([row]);
    return true;
  } catch (error) {
    deps.logError(`could not log a ${event.kind} event`, error);
    return false;
  }
}

export async function listExplorations(
  profileId: string,
  query: { topic?: string; kind?: ExplorationKind[]; since?: string; limit?: number },
  deps: ExplorationDeps = defaultExplorationDeps,
): Promise<ExplorationEvent[]> {
  return deps.repo.list(profileId, {
    topic: query.topic,
    kinds: query.kind,
    since: query.since,
    limit: query.limit ?? 50,
  });
}

/** Per-topic counts by kind, most recently active first. Pure. */
export function summariseTopics(rows: TopicKindRow[]): ExplorationTopicSummary[] {
  const byTopic = new Map<string, ExplorationTopicSummary & { last: number; first: number }>();
  for (const row of rows) {
    const entry = byTopic.get(row.topic) ?? {
      topic: row.topic,
      counts: {},
      total: 0,
      first_at: "",
      last_at: "",
      first: Infinity,
      last: -Infinity,
    };
    entry.counts[row.kind] = (entry.counts[row.kind] ?? 0) + row.n;
    entry.total += row.n;
    entry.first = Math.min(entry.first, row.first_at.getTime());
    entry.last = Math.max(entry.last, row.last_at.getTime());
    byTopic.set(row.topic, entry);
  }
  return [...byTopic.values()]
    .sort((a, b) => b.last - a.last || a.topic.localeCompare(b.topic))
    .map(({ first, last, ...summary }) => ({
      ...summary,
      first_at: new Date(first).toISOString(),
      last_at: new Date(last).toISOString(),
    }));
}

export async function explorationTopics(
  profileId: string,
  deps: ExplorationDeps = defaultExplorationDeps,
): Promise<ExplorationTopicSummary[]> {
  return summariseTopics(await deps.repo.topicKinds(profileId));
}

const ACTIONS = new Set<ExplorationKind>(EXPLORATION_ACTION_KINDS);
const DISMISSALS = new Set<ExplorationKind>(EXPLORATION_DISMISS_KINDS);

export type SubjectRef = { type: ExplorationSubjectType; id: number };

export const parseSubjectRef = (ref: string): SubjectRef => {
  const [type, id] = ref.split(":");
  return { type: type as ExplorationSubjectType, id: Number(id) };
};

/**
 * The latest state of each subject, from its per-kind, per-topic counts. Pure.
 * The latest action decides `dismissed`: a pass that a later want overrode is
 * not a dismissal. Subjects with no events are left out; the order is the
 * order asked.
 */
export function summariseSubjects(
  asked: SubjectRef[],
  rows: SubjectKindRow[],
): ExplorationSubjectState[] {
  const out: ExplorationSubjectState[] = [];
  for (const { type, id } of asked) {
    const mine = rows.filter((r) => r.type === type && r.id === id);
    if (mine.length === 0) continue;
    const counts: ExplorationSubjectState["counts"] = {};
    let last: SubjectKindRow = mine[0];
    let lastAction: SubjectKindRow | null = null;
    const topics = new Map<string, { topic: string; at: number }>();
    for (const row of mine) {
      counts[row.kind] = (counts[row.kind] ?? 0) + row.n;
      if (row.last_at > last.last_at) last = row;
      if (ACTIONS.has(row.kind) && (!lastAction || row.last_at > lastAction.last_at)) {
        lastAction = row;
      }
      if (row.topic) {
        const key = row.topic.trim().toLowerCase();
        const at = row.last_at.getTime();
        if ((topics.get(key)?.at ?? -Infinity) < at) topics.set(key, { topic: row.topic, at });
      }
    }
    out.push({
      subject: `${type}:${id}`,
      type,
      id,
      counts,
      last_kind: last.kind,
      last_at: last.last_at.toISOString(),
      last_action: (lastAction?.kind as ExplorationActionKind | undefined) ?? null,
      last_action_at: lastAction?.last_at.toISOString() ?? null,
      dismissed: lastAction ? DISMISSALS.has(lastAction.kind) : false,
      topics: [...topics.values()].sort((a, b) => b.at - a.at).map((t) => t.topic),
    });
  }
  return out;
}

export async function explorationSubjects(
  profileId: string,
  refs: string[],
  deps: ExplorationDeps = defaultExplorationDeps,
): Promise<ExplorationSubjectState[]> {
  const asked = [...new Set(refs)].map(parseSubjectRef);
  return summariseSubjects(asked, await deps.repo.subjectKinds(profileId, asked));
}

/**
 * The Discogs exploration results' dismissed lookup (#1418's hook): the
 * owner profile's dismissals, since exploring is owner-only for now. The
 * library is not part of a dismissal: "not interested" is about the record.
 */
export function explorationDismissedLookup(
  deps: ExplorationDeps = defaultExplorationDeps,
): DismissedLookup {
  return async (subjects: ExploreSubject[]) => {
    if (subjects.length === 0) return new Set();
    const profileId = await deps.ownerProfileId();
    if (!profileId) return new Set();
    const asked = subjects.map((s) => ({ type: s.kind, id: s.id }));
    const states = summariseSubjects(asked, await deps.repo.subjectKinds(profileId, asked));
    return new Set(states.filter((s) => s.dismissed).map((s) => s.subject));
  };
}
