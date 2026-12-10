import type {
  ExplorationEvent,
  ExplorationEventInput,
  ExplorationKind,
  ExploreResponse,
  GroovenetClient,
} from "@groovenet/client";

// The exploration log (#1437, epic #584): every step of a dig, per profile.
// A model digging with the Discogs tools reads it first, so a dig carries on
// where the last one stopped and never re-suggests what was dismissed, and
// logs what it showed and what the user decided as it goes.

const KINDS: ExplorationKind[] = [
  "shown",
  "viewed",
  "wanted",
  "unwanted",
  "passed",
  "not_interested",
  "already_have",
  "note",
];

export const explorationTools = [
  {
    name: "get_explorations",
    description:
      "What has already happened in a dig: call this FIRST when starting or resuming a dig on a " +
      "topic (a genre, style, label or scene), before suggesting anything, so you don't " +
      "re-suggest records the user passed on or said they're not interested in, and can pick " +
      "up where the last dig stopped. Summarised per record: how often it was shown, the latest " +
      "decision (wanted, passed, not_interested, unwanted, already_have) and the dig's notes. " +
      "Without a topic: recent activity across all digs.",
    inputSchema: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          description: 'The dig, e.g. "Afrobeat" (case-insensitive). Omit for recent activity.',
        },
        kind: {
          type: "array",
          items: { type: "string", enum: KINDS },
          description: "Only these kinds of event",
        },
        since: { type: "string", description: "ISO 8601 time; only events at or after it" },
        limit: {
          type: "number",
          description: "Events to read at most (default 200, max 500), newest first",
        },
      },
    },
  },
  {
    name: "get_exploration_topics",
    description:
      "Every dig explored so far, with counts by kind (shown, wanted, passed, ...) and when it " +
      "was last active. Use it when the user asks what they've been digging into, or to find " +
      "the exact topic name to pass to get_explorations.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "log_exploration",
    description:
      "Record a step of a dig in the exploration log, so later digs (and taste suggestions) " +
      "learn from it. Log `shown` for records you suggested, and the user's reaction when they " +
      "give one: `passed` (skip for now), `not_interested` (never again), `already_have`, " +
      "`viewed`; `note` for anything worth remembering about the dig (no subject needed). " +
      "Wants and removals are logged by add_to_wantlist / remove_from_wantlist themselves: " +
      "pass them the same topic instead of logging `wanted`. Use Discogs ids from the Discogs " +
      "tools. Owner profile only.",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: 'The dig, e.g. "Afrobeat"' },
        kind: { type: "string", enum: KINDS },
        subjects: {
          type: "array",
          description:
            "One event per subject. Each names a Discogs master, release, artist and/or label id",
          items: {
            type: "object",
            properties: {
              master_id: { type: "number" },
              release_id: { type: "number" },
              artist_id: { type: "number" },
              label_id: { type: "number" },
            },
          },
        },
        note: {
          type: "string",
          description: "Free text: the note itself, or why (e.g. why it was passed)",
        },
        reason: {
          type: "string",
          description: "Why a record was shown (stored as evidence), e.g. 'same label as X'",
        },
      },
      required: ["kind"],
    },
  },
  {
    name: "explore_genre",
    description:
      "Albums the user doesn't have in a genre or Discogs style, by artists they like or new " +
      "artists linked to records they love (same label, same players or producer, same " +
      "scene), ranked by their taste in that genre. Every pick comes from real Discogs data " +
      "and carries its reason and score parts: quote the reason, never invent one. Prefer " +
      "this over suggesting records from memory when the user asks what to dig for in a " +
      "genre. Owned, wanted, passed and dismissed records are already left out, and the " +
      "picks returned are logged as shown. Want one with add_to_wantlist (its release_id) " +
      "and the same topic. The first call for a genre builds from Discogs (capped, cached; " +
      "may take a minute); later calls re-rank the cache unless refresh. Owner profile only.",
    inputSchema: {
      type: "object",
      properties: {
        genre: { type: "string", description: 'A genre slug or id, e.g. "afrobeat"' },
        style: {
          type: "string",
          description: 'A Discogs style instead of a genre, e.g. "Highlife"',
        },
        limit: { type: "number", description: "Picks to return (default 12, max 100)" },
        offset: { type: "number", description: "Picks to skip, for the next page" },
        refresh: {
          type: "boolean",
          description: "Rebuild from Discogs (what is cached is re-used); only when asked",
        },
      },
    },
  },
];

export const EXPLORATION_TOOL_NAMES = explorationTools.map((t) => t.name);

type Args = Record<string, unknown>;

function optText(args: Args, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`${key} must be text`);
  return value.trim() || undefined;
}

function optId(value: unknown, key: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) value = Number(value.trim());
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new Error(`${key} must be a Discogs id`);
  }
  return value;
}

function kindOf(value: unknown): ExplorationKind {
  if (typeof value !== "string" || !KINDS.includes(value as ExplorationKind)) {
    throw new Error(`kind must be one of: ${KINDS.join(", ")}`);
  }
  return value as ExplorationKind;
}

/** The events a log_exploration call sends: one per subject, or one bare note. */
export function eventsFromArgs(args: Args): ExplorationEventInput[] {
  const kind = kindOf(args.kind);
  const topic = optText(args, "topic");
  const note = optText(args, "note");
  const reason = optText(args, "reason");
  const subjects = args.subjects ?? [];
  if (!Array.isArray(subjects)) throw new Error("subjects must be a list");
  const base: ExplorationEventInput = {
    kind,
    ...(topic ? { topic } : {}),
    ...(note ? { note } : {}),
    ...(reason ? { evidence: { reason } } : {}),
  };
  if (subjects.length === 0) {
    if (kind !== "note") throw new Error("Name at least one subject (a Discogs id) for this kind");
    if (!note) throw new Error("A note needs its text");
    return [base];
  }
  return subjects.map((raw, i) => {
    const s = (raw ?? {}) as Args;
    const ids = {
      discogs_master_id: optId(s.master_id, `subjects[${i}].master_id`),
      discogs_release_id: optId(s.release_id, `subjects[${i}].release_id`),
      discogs_artist_id: optId(s.artist_id, `subjects[${i}].artist_id`),
      discogs_label_id: optId(s.label_id, `subjects[${i}].label_id`),
    };
    const defined = Object.fromEntries(Object.entries(ids).filter(([, v]) => v !== undefined));
    if (Object.keys(defined).length === 0) {
      throw new Error(`subjects[${i}] needs a master_id, release_id, artist_id or label_id`);
    }
    return { ...base, ...defined };
  });
}

/** `master 12 · release 34`: every id an event names. */
export function subjectLabel(e: ExplorationEvent): string {
  return [
    e.discogs_master_id ? `master ${e.discogs_master_id}` : null,
    e.discogs_release_id ? `release ${e.discogs_release_id}` : null,
    e.discogs_artist_id ? `artist ${e.discogs_artist_id}` : null,
    e.discogs_label_id ? `label ${e.discogs_label_id}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

const ACTIONS = new Set<ExplorationKind>([
  "wanted",
  "unwanted",
  "passed",
  "not_interested",
  "already_have",
]);

const day = (iso: string) => iso.slice(0, 10);
const noteOf = (e: ExplorationEvent) =>
  typeof e.evidence?.note === "string" ? (e.evidence.note as string) : null;

/**
 * Readable in chat: one line per subject (events newest first in, the
 * latest decision and how often it was shown), then the dig's notes.
 */
export function summariseEvents(events: ExplorationEvent[], topic?: string): string {
  const heading = topic ? `Dig "${topic}"` : "Recent exploration activity";
  if (events.length === 0) {
    return topic
      ? `${heading}: nothing logged yet. This is a fresh dig.`
      : `${heading}: nothing logged yet.`;
  }
  type SubjectSummary = {
    counts: Map<ExplorationKind, number>;
    decision?: ExplorationEvent;
    notes: string[];
    topics: Set<string>;
  };
  const subjects = new Map<string, SubjectSummary>();
  const notes: ExplorationEvent[] = [];
  for (const e of events) {
    const key = subjectLabel(e);
    if (!key) {
      notes.push(e);
      continue;
    }
    const entry: SubjectSummary = subjects.get(key) ?? {
      counts: new Map(),
      notes: [],
      topics: new Set<string>(),
    };
    entry.counts.set(e.kind, (entry.counts.get(e.kind) ?? 0) + 1);
    // Events arrive newest first, so the first action seen is the latest.
    if (!entry.decision && ACTIONS.has(e.kind)) entry.decision = e;
    const note = noteOf(e);
    if (note) entry.notes.push(note);
    if (e.topic) entry.topics.add(e.topic);
    subjects.set(key, entry);
  }
  const lines = [
    `${heading}: ${events.length} event(s), ${subjects.size} record(s)/artist(s)/label(s), newest first.`,
  ];
  for (const [key, s] of subjects) {
    const shown = s.counts.get("shown") ?? 0;
    const viewed = s.counts.get("viewed") ?? 0;
    const exposure = [shown ? `shown ×${shown}` : null, viewed ? `viewed ×${viewed}` : null]
      .filter(Boolean)
      .join(", ");
    const decision = s.decision
      ? `${s.decision.kind.toUpperCase()} ${day(s.decision.created_at)}`
      : "no decision yet";
    const where = !topic && s.topics.size ? ` [${[...s.topics].join(", ")}]` : "";
    const said = s.notes.length ? ` — "${s.notes.join('"; "')}"` : "";
    lines.push(`- ${key}: ${decision}${exposure ? `; ${exposure}` : ""}${where}${said}`);
  }
  if (notes.length) {
    lines.push("", "Notes:");
    for (const n of notes) {
      lines.push(
        `- ${day(n.created_at)}${!topic && n.topic ? ` [${n.topic}]` : ""}: ${noteOf(n) ?? ""}`,
      );
    }
  }
  lines.push(
    "",
    "Don't suggest records marked PASSED, NOT_INTERESTED, UNWANTED or ALREADY_HAVE again unless the user asks.",
  );
  return lines.join("\n");
}

const EMPTY_EXPLORE: Record<Exclude<ExploreResponse["state"], "ready">, string> = {
  not_built: "Nothing built yet. Call again with refresh: true.",
  no_style:
    "This genre has no Discogs style to explore. Ask the user for a Discogs style and pass it as style.",
  no_taste:
    "The user owns or rates too few records in this genre to judge their taste. Say so; don't guess.",
};

/** Readable in chat: one block per pick, its reason, ids for the wantlist. */
export function summariseExplore(r: ExploreResponse): string {
  const head = `Explore "${r.topic}" (Discogs styles: ${r.styles.join(", ") || "none"})`;
  if (r.state !== "ready") return `${head}: ${EMPTY_EXPLORE[r.state]}`;
  const hidden = Object.entries(r.excluded)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${k}`)
    .join(", ");
  const lines = [
    `${head}: picks ${r.offset + 1}–${r.offset + r.picks.length} of ${r.total}` +
      (hidden ? ` (left out: ${hidden})` : "") +
      ".",
  ];
  if (r.build && !r.build.complete) {
    lines.push(
      `Build stopped at its Discogs request cap (${r.build.requests}/${r.build.request_cap}); refresh continues it.`,
    );
  }
  if (r.picks.length === 0) lines.push("No picks left in this genre.");
  for (const p of r.picks) {
    const ids = [
      p.release_id ? `release_id ${p.release_id}` : null,
      p.master_id ? `master_id ${p.master_id}` : null,
    ]
      .filter(Boolean)
      .join(", ");
    lines.push(
      "",
      `- ${p.artist} — ${p.title}${p.year ? ` (${p.year})` : ""} [${p.kind}; score ${p.score.toFixed(2)}]`,
      `  ${p.reason}`,
      `  ${[p.styles.slice(0, 3).join(", "), p.label, ids].filter(Boolean).join(" · ")}`,
      `  ${p.discogs_url}`,
    );
  }
  if (r.has_more) lines.push("", `More: offset ${r.offset + r.picks.length}.`);
  return lines.join("\n");
}

function optCount(args: Args, key: string, min: number, max: number): number | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${key} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

const textResult = (text: string) => ({ content: [{ type: "text" as const, text }] });

export async function handleExplorationTool(
  name: string,
  args: Args,
  client: Pick<
    GroovenetClient,
    "logExplorations" | "getExplorations" | "getExplorationTopics" | "exploreGenre"
  >,
) {
  switch (name) {
    case "get_explorations": {
      const topic = optText(args, "topic");
      const since = optText(args, "since");
      const kinds =
        args.kind === undefined ? [] : Array.isArray(args.kind) ? args.kind : [args.kind];
      const limit = args.limit === undefined ? 200 : Number(args.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
        throw new Error("limit must be a whole number from 1 to 500");
      }
      const { events } = await client.getExplorations({
        ...(topic ? { topic } : {}),
        ...(kinds.length ? { kind: kinds.map(kindOf) } : {}),
        ...(since ? { since } : {}),
        limit,
      });
      return textResult(summariseEvents(events, topic));
    }
    case "get_exploration_topics": {
      const { topics } = await client.getExplorationTopics();
      if (topics.length === 0) return textResult("No digs explored yet.");
      return textResult(
        topics
          .map((t) => {
            const counts = Object.entries(t.counts)
              .map(([kind, n]) => `${n} ${kind}`)
              .join(", ");
            return `- ${t.topic}: ${counts} (last active ${day(t.last_at)})`;
          })
          .join("\n"),
      );
    }
    case "log_exploration": {
      const events = eventsFromArgs(args);
      const { logged } = await client.logExplorations(events);
      return textResult(`✓ Logged ${logged} ${events[0].kind} event(s).`);
    }
    case "explore_genre": {
      const genre = optText(args, "genre");
      const style = optText(args, "style");
      if (!genre === !style) throw new Error("Give genre or style, not both");
      const limit = optCount(args, "limit", 1, 100) ?? 12;
      const offset = optCount(args, "offset", 0, 10_000);
      const result = await client.exploreGenre(genre ? { genre } : { style: style! }, {
        limit,
        ...(offset !== undefined ? { offset } : {}),
        ...(args.refresh === true ? { refresh: true } : {}),
      });
      return textResult(summariseExplore(result));
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
