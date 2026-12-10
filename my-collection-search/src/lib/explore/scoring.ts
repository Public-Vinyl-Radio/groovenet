/**
 * Ranking Explore picks (#1438, epic #584): pure. A build stores candidates
 * with the parts that need Discogs (affinity, fit, novelty); ranking adds
 * significance (wants, ranked within each source), applies what the library
 * and the exploration log say now, and the variety caps. So feedback re-ranks
 * the cached result without a single request.
 *
 *   score = affinity × w.affinity + significance × w.significance
 *         + fit × w.fit + novelty × w.novelty
 *
 * An unknown part (no community counts, no styles yet) counts as 0.5, the
 * middle, and is reported as null: unknown is not zero.
 */
import type {
  ExploreLink,
  ExploreParts,
  ExplorePick,
  ExplorePickKind,
  ExploreWeights,
} from "@groovenet/contracts";
import { reasonFor } from "./reasons";

/**
 * The default weighting: taste first (the epic's principle), then wants, so a
 * well-loved record outranks an obscure one from the same link; style fit
 * tells a label's off-genre releases apart; novelty is small, enough that new
 * artists get a look-in without the lane becoming all discography gaps. Blind
 * review (`scripts/eval/explore-blind-review`) decides; this is the starting point.
 */
export const DEFAULT_EXPLORE_WEIGHTS: ExploreWeights = {
  affinity: 0.4,
  significance: 0.3,
  fit: 0.2,
  novelty: 0.1,
};

/** At most this many picks per artist and per label on one page. */
export const VARIETY_CAPS = { artist: 2, label: 3 } as const;
/** Shown this many times with no action: hidden for `IGNORE_DAYS` since the last showing. */
export const IGNORE_AFTER_SHOWN = 3;
export const IGNORE_DAYS = 30;
/** Each pass of a pick linked to the same artist or label in this topic keeps this share of affinity. */
export const LINK_PASS_DECAY = 0.8;
const UNKNOWN = 0.5;

/** A candidate as a build stores it: Discogs facts plus the build-time parts. */
export type ExploreCandidate = {
  subject: string;
  master_id: number | null;
  release_id: number | null;
  title: string;
  artist: string;
  artist_id: number | null;
  year: number | null;
  /** Null when no listing or master fetch has said yet. */
  styles: string[] | null;
  label: string | null;
  label_id: number | null;
  thumb: string | null;
  community: { have: number | null; want: number | null };
  kind: ExplorePickKind;
  link: ExploreLink;
  /** The link's affinity over the build's largest, 0–1. */
  affinity: number;
  fit: number | null;
  new_artist: boolean;
  evidence: Record<string, unknown>;
};

/** Where a subject stands now: its library status and its exploration-log state. */
export type CandidateState = {
  library: "owned" | "wanted" | "passed" | null;
  /** The latest action in the exploration log, if any. */
  last_action: string | null;
  shown: number;
  last_shown_at: string | null;
};

export type RankContext = {
  weights: ExploreWeights;
  /** By subject; a missing entry is "nothing known". */
  states: Map<string, CandidateState>;
  /** Passes (passed, not interested, unwanted) in this topic, by `artist:id` / `label:id`. */
  linkPasses: Map<string, number>;
  now: Date;
};

export type Excluded = {
  owned: number;
  wanted: number;
  passed: number;
  dismissed: number;
  already_have: number;
  ignored: number;
};

const DISMISS = new Set(["passed", "not_interested", "unwanted"]);
const DAY_MS = 86_400_000;
const round = (n: number) => Math.round(n * 10_000) / 10_000;

/** Why a candidate is hidden now, or null when it is shown. */
export function exclusionOf(state: CandidateState | undefined, now: Date): keyof Excluded | null {
  if (!state) return null;
  if (state.library === "owned") return "owned";
  if (state.library === "wanted" || state.last_action === "wanted") return "wanted";
  if (state.library === "passed") return "passed";
  if (state.last_action && DISMISS.has(state.last_action)) return "dismissed";
  if (state.last_action === "already_have") return "already_have";
  if (
    !state.last_action &&
    state.shown >= IGNORE_AFTER_SHOWN &&
    state.last_shown_at &&
    now.getTime() - new Date(state.last_shown_at).getTime() < IGNORE_DAYS * DAY_MS
  ) {
    return "ignored";
  }
  return null;
}

/**
 * Significance within each source: the share of the source's other candidates
 * with fewer wants (best 1, worst 0, ties share the higher rank, a source of
 * one is 1). Ranked, not scaled, so one hugely wanted classic doesn't flatten
 * the rest. Null when the candidate's want count is unknown.
 */
export function significanceBySubject(candidates: ExploreCandidate[]): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const byKind = new Map<ExplorePickKind, ExploreCandidate[]>();
  for (const c of candidates) byKind.set(c.kind, [...(byKind.get(c.kind) ?? []), c]);
  for (const group of byKind.values()) {
    const known = group.filter((c) => c.community.want !== null);
    for (const c of group) {
      if (c.community.want === null) {
        out.set(c.subject, null);
        continue;
      }
      const others = known.length - 1;
      const below = known.filter((o) => o !== c && o.community.want! <= c.community.want!).length;
      out.set(c.subject, others === 0 ? 1 : round(below / others));
    }
  }
  return out;
}

/** The link's passes in this topic, as a multiplier on affinity. */
export function passDecay(c: ExploreCandidate, linkPasses: Map<string, number>): number {
  const keys = [
    c.artist_id ? `artist:${c.artist_id}` : null,
    c.link.type === "label" && c.link.id ? `label:${c.link.id}` : null,
    c.link.type === "people" && c.link.id ? `artist:${c.link.id}` : null,
  ].filter((k): k is string => k !== null);
  const passes = [...new Set(keys)].reduce((n, k) => n + (linkPasses.get(k) ?? 0), 0);
  return LINK_PASS_DECAY ** passes;
}

export function scoreParts(
  c: ExploreCandidate,
  significance: number | null,
  ctx: Pick<RankContext, "weights" | "linkPasses">,
): { parts: ExploreParts; score: number } {
  const parts: ExploreParts = {
    affinity: round(c.affinity * passDecay(c, ctx.linkPasses)),
    significance,
    fit: c.fit,
    novelty: c.new_artist ? 1 : 0,
  };
  return { parts, score: weightedScore(parts, ctx.weights) };
}

/** The weighted sum of a pick's parts, an unknown part counting as the middle (0.5). */
export function weightedScore(parts: ExploreParts, w: ExploreWeights): number {
  return round(
    parts.affinity * w.affinity +
      (parts.significance ?? UNKNOWN) * w.significance +
      (parts.fit ?? UNKNOWN) * w.fit +
      parts.novelty * w.novelty,
  );
}

const artistKey = (c: { artist_id: number | null; artist: string }) =>
  c.artist_id ? `id:${c.artist_id}` : `name:${c.artist.trim().toLowerCase()}`;
const labelKey = (c: { label: string | null }) => c.label?.trim().toLowerCase() || null;

/**
 * Order with the variety caps: each page of `pageSize` takes at most 2 per
 * artist and 3 per label, in score order; what a cap holds back leads the next
 * page. Deterministic for a given input order.
 */
export function applyVarietyCaps<
  T extends { artist_id: number | null; artist: string; label: string | null },
>(sorted: T[], pageSize: number): T[] {
  const out: T[] = [];
  let rest = [...sorted];
  while (rest.length > 0) {
    const artists = new Map<string, number>();
    const labels = new Map<string, number>();
    const page: T[] = [];
    const held: T[] = [];
    for (const item of rest) {
      const a = artistKey(item);
      const l = labelKey(item);
      if (
        page.length >= pageSize ||
        (artists.get(a) ?? 0) >= VARIETY_CAPS.artist ||
        (l && (labels.get(l) ?? 0) >= VARIETY_CAPS.label)
      ) {
        held.push(item);
        continue;
      }
      page.push(item);
      artists.set(a, (artists.get(a) ?? 0) + 1);
      if (l) labels.set(l, (labels.get(l) ?? 0) + 1);
    }
    // The first item always fits an empty page, so every pass makes progress.
    out.push(...page);
    rest = held;
  }
  return out;
}

export const discogsUrl = (c: { master_id: number | null; release_id: number | null }) =>
  c.master_id
    ? `https://www.discogs.com/master/${c.master_id}`
    : `https://www.discogs.com/release/${c.release_id}`;

/** Rank a stored pool now: exclusions, scores, caps, reasons. Every page, in order. */
export function rankCandidates(
  candidates: ExploreCandidate[],
  ctx: RankContext,
  pageSize: number,
): { picks: ExplorePick[]; excluded: Excluded } {
  const excluded: Excluded = {
    owned: 0,
    wanted: 0,
    passed: 0,
    dismissed: 0,
    already_have: 0,
    ignored: 0,
  };
  const significance = significanceBySubject(candidates);
  const visible = candidates.filter((c) => {
    const why = exclusionOf(ctx.states.get(c.subject), ctx.now);
    if (why) excluded[why] += 1;
    return why === null;
  });
  const scored = visible
    .map((c) => ({ c, ...scoreParts(c, significance.get(c.subject) ?? null, ctx) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.c.community.want ?? -1) - (a.c.community.want ?? -1) ||
        a.c.subject.localeCompare(b.c.subject),
    );
  // "Most wanted you don't have" is judged among what is still shown.
  const topWant = new Map<string, number>();
  for (const { c } of scored) {
    const key = artistKey(c);
    topWant.set(key, Math.max(topWant.get(key) ?? -1, c.community.want ?? -1));
  }
  const ordered = applyVarietyCaps(
    scored.map((s) => ({ ...s, artist_id: s.c.artist_id, artist: s.c.artist, label: s.c.label })),
    pageSize,
  );
  const picks = ordered.map(({ c, parts, score }): ExplorePick => {
    const mostWanted =
      c.community.want !== null &&
      c.community.want > 0 &&
      topWant.get(artistKey(c)) === c.community.want;
    return {
      subject: c.subject,
      master_id: c.master_id,
      release_id: c.release_id,
      title: c.title,
      artist: c.artist,
      artist_id: c.artist_id,
      year: c.year,
      styles: c.styles ?? [],
      label: c.label,
      thumb: c.thumb,
      community: c.community,
      kind: c.kind,
      link: c.link,
      reason: reasonFor(c, { mostWanted }),
      evidence: { ...c.evidence, most_wanted: mostWanted },
      parts,
      score,
      discogs_url: discogsUrl(c),
    };
  });
  return { picks, excluded };
}
