/**
 * Which Discogs genres and styles a taxonomy genre covers (#1418), so a Discogs
 * style search can start from a genre page. Pure: the caller loads the
 * taxonomy.
 *
 * The taxonomy (#368) keeps Discogs genres (roots, `source = 'discogs'`) and
 * styles (their children, `source = 'discogs'`) under their own names, beside
 * custom genres. So:
 *
 * - a Discogs genre maps to itself as a Discogs genre; a search on it already
 *   covers its styles, so they are not listed;
 * - a Discogs style maps to itself, plus every Discogs style filed below it;
 * - a custom genre maps to the Discogs styles filed below it;
 * - an alias that spells a Discogs genre or style (a merged one, for example:
 *   merging leaves the old name as an alias) adds that name.
 *
 * Anything else has no Discogs counterpart: both lists are empty and the
 * caller says so instead of searching.
 */
import { normalizeGenreName } from "./normalization";

export type TaxonomyNode = {
  id: string;
  name: string;
  slug: string;
  parent_id: string | null;
  source: "discogs" | "custom";
  aliases: string[];
};

/** The Discogs names a search can use, by normalised name. */
export type DiscogsVocabulary = {
  genres: Map<string, string>;
  styles: Map<string, string>;
};

export type DiscogsNamesForGenre = {
  genre: { id: string; name: string; slug: string; source: "discogs" | "custom" };
  /** Discogs genre names (`genre=`). */
  discogs_genres: string[];
  /** Discogs style names (`style=`). */
  discogs_styles: string[];
};

/** The Discogs vocabulary from seed lists of `{ name, parentName? }`: roots are genres, children styles. */
export function discogsVocabulary(
  genres: readonly { name: string }[],
  styles: readonly { name: string }[],
): DiscogsVocabulary {
  return {
    genres: new Map(genres.map((g) => [normalizeGenreName(g.name), g.name])),
    styles: new Map(styles.map((s) => [normalizeGenreName(s.name), s.name])),
  };
}

export function discogsNamesForGenre(
  genreId: string,
  nodes: readonly TaxonomyNode[],
  vocabulary: DiscogsVocabulary,
): DiscogsNamesForGenre | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const genre = byId.get(genreId);
  if (!genre) return null;
  const children = new Map<string, TaxonomyNode[]>();
  for (const node of nodes) {
    if (!node.parent_id) continue;
    children.set(node.parent_id, [...(children.get(node.parent_id) ?? []), node]);
  }

  const genres = new Set<string>();
  const styles = new Set<string>();
  const addAliases = (node: TaxonomyNode) => {
    for (const alias of node.aliases) {
      const key = normalizeGenreName(alias);
      const asGenre = vocabulary.genres.get(key);
      const asStyle = vocabulary.styles.get(key);
      if (asGenre) genres.add(asGenre);
      else if (asStyle) styles.add(asStyle);
    }
  };

  const isDiscogsRoot = genre.source === "discogs" && genre.parent_id === null;
  if (isDiscogsRoot) {
    genres.add(genre.name);
    addAliases(genre);
  } else {
    // The genre and everything below it; a cycle can't happen (the admin
    // refuses one) but `seen` keeps a bad row from looping.
    const seen = new Set<string>();
    const stack = [genre];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      if (node.source === "discogs") styles.add(node.name);
      addAliases(node);
      stack.push(...(children.get(node.id) ?? []));
    }
  }

  const sorted = (set: Set<string>) => [...set].sort((a, b) => a.localeCompare(b));
  return {
    genre: { id: genre.id, name: genre.name, slug: genre.slug, source: genre.source },
    discogs_genres: sorted(genres),
    discogs_styles: sorted(styles),
  };
}
