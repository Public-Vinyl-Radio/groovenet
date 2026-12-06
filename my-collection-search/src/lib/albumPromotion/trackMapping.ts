/**
 * Track mapping for a wanted-album promotion (#1387): which track of the
 * wanted pressing becomes which track of the owned one. Pure, so the preview
 * and the promote compute the same pairs.
 *
 * Passes, each over the tracks the earlier ones left:
 * 1. the owner's fixes (`overrides`), as given;
 * 2. same position and same title;
 * 3. same title, when it is unique on both sides (full title, then without
 *    bracketed parts such as "(Original Mix)");
 * 4. same position alone, flagged `titles_differ` for the preview to call out.
 *
 * What is left on either side is unmatched: the wanted album's unmatched
 * tracks keep their data, the owned album's are simply new.
 */

export type MappingTrack = {
  track_id: string;
  position: string | null;
  title: string;
};

export type PairMethod = "manual" | "position" | "title" | "position_only";

export type TrackPair<T extends MappingTrack = MappingTrack> = {
  from: T;
  to: T;
  method: PairMethod;
};

export type TrackMapping<T extends MappingTrack = MappingTrack> = {
  pairs: TrackPair<T>[];
  unmatched_wanted: T[];
  unmatched_owned: T[];
};

/** An owner fix: map `from` to `to`, or with `to: null` leave `from` unmatched. */
export type PairOverride = { from: string; to: string | null };

export class InvalidPairOverrideError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPairOverrideError";
  }
}

/** "a01" → "A1", "1." → "1", "" → null. */
export function normalisePosition(position: string | null | undefined): string | null {
  if (!position) return null;
  const compact = position
    .toUpperCase()
    .replace(/[\s.]+/g, "")
    .replace(/(^|[^0-9])0+(?=[0-9])/g, "$1");
  return compact || null;
}

/** Case, accents, punctuation and "&" folded; "" when nothing is left. */
export function normaliseTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** The title without bracketed parts: "Track (Original Mix) [Edit]" → "track". */
export function baseTitle(title: string): string {
  return normaliseTitle(title.replace(/\([^)]*\)|\[[^\]]*\]/g, " "));
}

/** Pair the remaining tracks whose key is equal and unique on both sides. */
function pairUnique<T extends MappingTrack>(
  wanted: T[],
  owned: T[],
  key: (t: MappingTrack) => string | null,
): Array<[T, T]> {
  const index = (tracks: T[]) => {
    const byKey = new Map<string, T[]>();
    for (const track of tracks) {
      const k = key(track);
      if (!k) continue;
      byKey.set(k, [...(byKey.get(k) ?? []), track]);
    }
    return byKey;
  };
  const ownedByKey = index(owned);
  const pairs: Array<[T, T]> = [];
  for (const [k, from] of index(wanted)) {
    const to = ownedByKey.get(k);
    if (from.length === 1 && to?.length === 1) pairs.push([from[0], to[0]]);
  }
  return pairs;
}

export function mapTracks<T extends MappingTrack>(
  wanted: T[],
  owned: T[],
  overrides: PairOverride[] = [],
): TrackMapping<T> {
  const wantedById = new Map(wanted.map((t) => [t.track_id, t]));
  const ownedById = new Map(owned.map((t) => [t.track_id, t]));
  const usedFrom = new Set<string>();
  const usedTo = new Set<string>();
  const pinned = new Set<string>();
  const pairs: TrackPair<T>[] = [];

  const add = (from: T, to: T, method: PairMethod) => {
    usedFrom.add(from.track_id);
    usedTo.add(to.track_id);
    pairs.push({ from, to, method });
  };

  for (const override of overrides) {
    const from = wantedById.get(override.from);
    if (!from) throw new InvalidPairOverrideError(`${override.from} is not on the wanted album`);
    if (usedFrom.has(from.track_id)) {
      throw new InvalidPairOverrideError(`${override.from} is mapped twice`);
    }
    usedFrom.add(from.track_id);
    if (override.to === null) {
      pinned.add(from.track_id);
      continue;
    }
    const to = ownedById.get(override.to);
    if (!to) throw new InvalidPairOverrideError(`${override.to} is not on the owned album`);
    if (usedTo.has(to.track_id)) {
      throw new InvalidPairOverrideError(`${override.to} is mapped twice`);
    }
    add(from, to, "manual");
  }

  const remaining = (withPinned = false) => ({
    w: wanted.filter((t) => !usedFrom.has(t.track_id) || (withPinned && pinned.has(t.track_id))),
    o: owned.filter((t) => !usedTo.has(t.track_id)),
  });
  const pass = (key: (t: MappingTrack) => string | null, method: PairMethod) => {
    const { w, o } = remaining();
    for (const [from, to] of pairUnique(w, o, key)) add(from, to, method);
  };

  pass((t) => {
    const position = normalisePosition(t.position);
    const title = normaliseTitle(t.title);
    return position && title ? `${position}\u0000${title}` : null;
  }, "position");
  pass((t) => normaliseTitle(t.title) || null, "title");
  pass((t) => baseTitle(t.title) || null, "title");
  pass((t) => normalisePosition(t.position), "position_only");

  const order = new Map(wanted.map((t, i) => [t.track_id, i]));
  pairs.sort((a, b) => order.get(a.from.track_id)! - order.get(b.from.track_id)!);
  const { w, o } = remaining(true);
  return { pairs, unmatched_wanted: w, unmatched_owned: o };
}

export type AudioTrack = MappingTrack & { has_audio: boolean };
export type PairAudio = "moves" | "stays" | "none";

/**
 * `mapTracks`, with what a promote does to each pair's audio: it `moves` to a
 * bought track with none, `stays` when both have some, `none` without any.
 * The preview and the promote both use it.
 */
export function mapTracksWithAudio<T extends AudioTrack>(
  wanted: T[],
  owned: T[],
  overrides: PairOverride[] = [],
): Omit<TrackMapping<T>, "pairs"> & { pairs: Array<TrackPair<T> & { audio: PairAudio }> } {
  const mapping = mapTracks(wanted, owned, overrides);
  return {
    ...mapping,
    pairs: mapping.pairs.map((pair) => ({
      ...pair,
      audio: !pair.from.has_audio ? "none" : pair.to.has_audio ? "stays" : "moves",
    })),
  };
}
