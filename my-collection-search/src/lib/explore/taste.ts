/**
 * Taste within a genre (#1438, epic #584): pure. Each album in the owner's
 * library gets one signal from what the profile did with it (owned, wanted,
 * passed, rated, played, promoted). An artist's, label's or credited
 * person's affinity is the sum of its albums' signals in this genre; the whole
 * library only fills gaps, at half weight, marked `scope: "library"`.
 *
 * Every weight is in a config object and every part is kept, so a pick can say
 * exactly why its link scored what it did.
 */

export type TasteOwnership = "owned" | "wanted" | "passed";

/** One album of the owner's library, with what the taste query found for it. */
export type TasteAlbum = {
  release_id: string;
  ownership: TasteOwnership;
  /** Matches the genre (its filter, subgenres included), else library-wide only. */
  in_genre: boolean;
  /** The album's own rating (0 or null: unrated). */
  album_rating: number | null;
  /** The profile's mean rating of its tracks, 1–5; null when none are rated. */
  track_rating: number | null;
  /** Plays of its tracks: vinyl and digital spins. */
  plays: number;
  /** A wanted album promoted to owned after another pressing was bought (#1387). */
  promoted: boolean;
  master_id: number | null;
  /** Primary credited artists with a Discogs id. */
  artists: { id: number; name: string }[];
  /** Label names, as the album stores them; the build resolves ids for the top few. */
  labels: string[];
  year: number | null;
  country: string | null;
  styles: string[];
  /** Credited people with a Discogs id, in roles that link records (see `isLinkingRole`). */
  credits: { id: number; name: string; role: string }[];
};

/** How much each thing a profile did with an album counts. */
export type TasteWeights = {
  owned: number;
  wanted: number;
  passed: number;
  promoted: number;
  /** Per star above (or below) 3 of the album's rating. */
  rating: number;
  /** Per star above (or below) 3 of the profile's mean track rating. */
  track_rating: number;
  /** Per doubling of plays (log2(1 + plays)), up to `plays_cap`. */
  plays: number;
  plays_cap: number;
  /** The whole library fills gaps at this share of an in-genre signal. */
  library_fill: number;
};

export const DEFAULT_TASTE_WEIGHTS: TasteWeights = {
  owned: 1,
  wanted: 0.5,
  passed: -1,
  promoted: 0.5,
  rating: 0.5,
  track_rating: 0.25,
  plays: 0.25,
  plays_cap: 1,
  library_fill: 0.5,
};

export type SignalParts = {
  ownership: number;
  rating: number;
  track_rating: number;
  plays: number;
  promoted: number;
};

const round = (n: number) => Math.round(n * 1000) / 1000;

/** One album's signal and its parts. */
export function albumSignal(
  album: TasteAlbum,
  w: TasteWeights = DEFAULT_TASTE_WEIGHTS,
): { value: number; parts: SignalParts } {
  const parts: SignalParts = {
    ownership: w[album.ownership],
    rating: album.album_rating ? (album.album_rating - 3) * w.rating : 0,
    track_rating: album.track_rating ? (album.track_rating - 3) * w.track_rating : 0,
    plays: Math.min(w.plays_cap, Math.log2(1 + Math.max(0, album.plays)) * w.plays),
    promoted: album.promoted ? w.promoted : 0,
  };
  const value = Object.values(parts).reduce((a, b) => a + b, 0);
  return { value: round(value), parts };
}

/** Roles that link records through a person: players, singers, producers, arrangers. */
export function isLinkingRole(roleClass: string, role: string): boolean {
  if (roleClass === "instrument" || roleClass === "vocal") return true;
  if (roleClass !== "production") return false;
  return (
    /\b(produc\w*|arrange\w*|conduct\w*|direct\w*)\b/i.test(role) && !/\bexecutive\b/i.test(role)
  );
}

export type Affinity = {
  type: "artist" | "label" | "people";
  /** The Discogs id; null for a label known only by name. */
  id: number | null;
  name: string;
  value: number;
  /** Albums it is on, and how many are owned, wanted, rated 5★. */
  records: number;
  owned: number;
  wanted: number;
  rated5: number;
  /** The people link's most common role ("Drums"). */
  role: string | null;
  scope: "genre" | "library";
};

export type SceneCluster = {
  country: string;
  /** First year of the decade. */
  decade: number;
  value: number;
  records: number;
};

export type Taste = {
  /** Albums with a positive signal in this genre. */
  favourites: number;
  artists: Affinity[];
  labels: Affinity[];
  people: Affinity[];
  /** Favourite styles in this genre, by share of positive signal, strongest first. */
  styles: { style: string; share: number }[];
  scenes: SceneCluster[];
  /** The largest affinity of any link: what affinities are normalised by. */
  max_affinity: number;
};

type Acc = Omit<Affinity, "type" | "scope"> & { roles: Map<string, number> };

function accumulate(
  map: Map<string, Acc>,
  id: number | null,
  name: string,
  album: TasteAlbum,
  value: number,
  role: string | null = null,
) {
  const key = id === null ? `name:${name.trim().toLowerCase()}` : `id:${id}`;
  const acc = map.get(key) ?? {
    id,
    name,
    value: 0,
    records: 0,
    owned: 0,
    wanted: 0,
    rated5: 0,
    role: null,
    roles: new Map<string, number>(),
  };
  acc.value += value;
  acc.records += 1;
  if (album.ownership === "owned") acc.owned += 1;
  if (album.ownership === "wanted") acc.wanted += 1;
  if (album.album_rating === 5 || (album.track_rating ?? 0) >= 4.5) acc.rated5 += 1;
  if (role) acc.roles.set(role, (acc.roles.get(role) ?? 0) + 1);
  map.set(key, acc);
}

function ranked(
  map: Map<string, Acc>,
  type: Affinity["type"],
  scope: Affinity["scope"],
  scale = 1,
): Affinity[] {
  return [...map.values()]
    .filter((a) => a.value > 0)
    .map(({ roles, ...a }) => ({
      ...a,
      type,
      scope,
      value: round(a.value * scale),
      role: [...roles].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0]?.[0] ?? null,
    }))
    .sort((a, b) => b.value - a.value || b.records - a.records || a.name.localeCompare(b.name));
}

function linksOf(albums: TasteAlbum[], w: TasteWeights) {
  const artists = new Map<string, Acc>();
  const labels = new Map<string, Acc>();
  const people = new Map<string, Acc>();
  for (const album of albums) {
    const { value } = albumSignal(album, w);
    const own = new Set(album.artists.map((a) => a.id));
    for (const a of album.artists) accumulate(artists, a.id, a.name, album, value);
    for (const name of new Set(album.labels)) accumulate(labels, null, name, album, value);
    const credited = new Set<number>();
    for (const c of album.credits) {
      if (own.has(c.id) || credited.has(c.id)) continue;
      credited.add(c.id);
      accumulate(people, c.id, c.name, album, value, c.role);
    }
  }
  return { artists, labels, people };
}

const linkKey = (a: Affinity) => (a.id === null ? `name:${a.name.toLowerCase()}` : `id:${a.id}`);

/** Top `n`, filled from `fill` (links not already there) when the genre has fewer. */
function withFill(primary: Affinity[], fill: Affinity[], n: number): Affinity[] {
  if (primary.length >= n) return primary;
  const have = new Set(primary.map(linkKey));
  return [...primary, ...fill.filter((a) => !have.has(linkKey(a))).slice(0, n - primary.length)];
}

export type TasteOptions = {
  weights?: TasteWeights;
  /** Links wanted per kind; the library fills up to this many. */
  fillTo?: { artists: number; labels: number };
};

/** The profile's taste in one genre, from its library albums. */
export function buildTaste(albums: TasteAlbum[], opts: TasteOptions = {}): Taste {
  const w = opts.weights ?? DEFAULT_TASTE_WEIGHTS;
  const fillTo = opts.fillTo ?? { artists: 6, labels: 4 };
  const inGenre = albums.filter((a) => a.in_genre);
  const elsewhere = albums.filter((a) => !a.in_genre);
  const genre = linksOf(inGenre, w);
  const library = linksOf(elsewhere, w);

  const artists = withFill(
    ranked(genre.artists, "artist", "genre"),
    ranked(library.artists, "artist", "library", w.library_fill),
    fillTo.artists,
  );
  const labels = withFill(
    ranked(genre.labels, "label", "genre"),
    ranked(library.labels, "label", "library", w.library_fill),
    fillTo.labels,
  );
  const people = ranked(genre.people, "people", "genre");

  const styleWeight = new Map<string, number>();
  const scenes = new Map<string, SceneCluster>();
  let total = 0;
  let favourites = 0;
  for (const album of inGenre) {
    const { value } = albumSignal(album, w);
    if (value <= 0) continue;
    favourites += 1;
    total += value;
    for (const s of new Set(album.styles)) styleWeight.set(s, (styleWeight.get(s) ?? 0) + value);
    if (album.country && album.year) {
      const decade = Math.floor(album.year / 10) * 10;
      const key = `${album.country}|${decade}`;
      const c = scenes.get(key) ?? { country: album.country, decade, value: 0, records: 0 };
      c.value += value;
      c.records += 1;
      scenes.set(key, c);
    }
  }
  const all = [...artists, ...labels, ...people];
  return {
    favourites,
    artists,
    labels,
    people,
    styles: [...styleWeight]
      .map(([style, v]) => ({ style, share: round(v / total) }))
      .sort((a, b) => b.share - a.share || a.style.localeCompare(b.style)),
    scenes: [...scenes.values()]
      .filter((c) => c.records >= 2)
      .map((c) => ({ ...c, value: round(c.value) }))
      .sort((a, b) => b.value - a.value || a.country.localeCompare(b.country)),
    max_affinity: Math.max(0, ...all.map((a) => a.value)),
  };
}

/** Favourite styles that count for fit: the top `n` by share. */
export const favouriteStyles = (taste: Pick<Taste, "styles">, n = 8): string[] =>
  taste.styles.slice(0, n).map((s) => s.style);

/**
 * Style fit, 0–1: the share of a candidate's styles that are among the
 * favourites. Null when its styles are unknown (a listing that carries none,
 * not yet settled by a master fetch).
 */
export function styleFit(styles: string[] | null, favourites: string[]): number | null {
  if (!styles || styles.length === 0) return null;
  const fav = new Set(favourites.map((s) => s.toLowerCase()));
  const hits = styles.filter((s) => fav.has(s.toLowerCase())).length;
  return round(hits / styles.length);
}

/** Whether a candidate's known styles touch the topic's Discogs styles; unknown passes. */
export function inTopicStyles(styles: string[] | null, topicStyles: string[]): boolean {
  if (!styles || styles.length === 0 || topicStyles.length === 0) return true;
  const topic = new Set(topicStyles.map((s) => s.toLowerCase()));
  return styles.some((s) => topic.has(s.toLowerCase()));
}
