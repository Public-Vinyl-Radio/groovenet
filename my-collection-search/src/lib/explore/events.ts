import type { ExplorationEventInput, ExplorePick } from "@groovenet/contracts";

type PickIds = Pick<
  ExplorePick,
  "master_id" | "release_id" | "artist_id" | "link" | "kind" | "parts" | "score" | "reason"
>;

/**
 * An exploration event about an Explore pick (#1438): every Discogs id it has,
 * and why it was shown (its link and score parts) as evidence. Shared by the
 * server (MCP, CLI) and the genre page, so the log reads the same from both.
 */
export function pickEvent(
  kind: ExplorationEventInput["kind"],
  topic: string,
  p: PickIds,
): ExplorationEventInput {
  return {
    kind,
    topic,
    ...(p.master_id ? { discogs_master_id: p.master_id } : {}),
    ...(p.release_id ? { discogs_release_id: p.release_id } : {}),
    ...(p.artist_id ? { discogs_artist_id: p.artist_id } : {}),
    ...(p.link.type === "label" && p.link.id ? { discogs_label_id: p.link.id } : {}),
    evidence: { pick_kind: p.kind, link: p.link, parts: p.parts, score: p.score, reason: p.reason },
  };
}

/** The `shown` events for one page, one batch. */
export function shownEvents(topic: string, picks: PickIds[]): ExplorationEventInput[] {
  return picks.map((p) => pickEvent("shown", topic, p));
}
