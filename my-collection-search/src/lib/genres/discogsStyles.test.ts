import { describe, expect, it } from "vitest";
import { genreSeed, genreStyleSeed } from "@/server/genres/taxonomySeed";
import { discogsNamesForGenre, discogsVocabulary, type TaxonomyNode } from "./discogsStyles";

const vocabulary = discogsVocabulary(genreSeed, genreStyleSeed);

const node = (
  id: string,
  name: string,
  parent_id: string | null,
  source: "discogs" | "custom" = "discogs",
  aliases: string[] = [],
): TaxonomyNode => ({ id, name, slug: id, parent_id, source, aliases });

const nodes: TaxonomyNode[] = [
  node("jazz", "Jazz", null),
  node("funk-soul", "Funk / Soul", null),
  node("afrobeat", "Afrobeat", "funk-soul"),
  node("highlife", "Highlife", "afrobeat"),
  node("afro-house", "Afro House", "afrobeat", "custom"),
  node("african", "African Grooves", null, "custom", ["afro-cuban jazz"]),
  node("afro-jazz", "Afro-Jazz", "african"),
  node("deep", "Deep Cuts", "african", "custom"),
  node("bossa", "Bossa Nova", "jazz", "discogs", ["bossanova"]),
  node("dj-tools", "DJ Tools", null, "custom", ["tools"]),
  node("electronic", "Electronic", null, "discogs", ["electronic music"]),
  node("loop-a", "Loop A", "loop-b", "custom"),
  node("loop-b", "Loop B", "loop-a", "custom"),
];

const names = (id: string) => {
  const result = discogsNamesForGenre(id, nodes, vocabulary);
  return result && { genres: result.discogs_genres, styles: result.discogs_styles };
};

describe("discogsNamesForGenre", () => {
  it("maps a Discogs genre to itself, not to each of its styles", () => {
    expect(names("funk-soul")).toEqual({ genres: ["Funk / Soul"], styles: [] });
  });

  it("maps a Discogs style to itself and the Discogs styles filed below it", () => {
    expect(names("afrobeat")).toEqual({ genres: [], styles: ["Afrobeat", "Highlife"] });
  });

  it("maps a custom genre to the Discogs styles below it and to aliases that spell one", () => {
    expect(names("african")).toEqual({ genres: [], styles: ["Afro-Cuban Jazz", "Afro-Jazz"] });
  });

  it("returns no names for a custom genre with no Discogs counterpart", () => {
    expect(names("dj-tools")).toEqual({ genres: [], styles: [] });
    expect(names("deep")).toEqual({ genres: [], styles: [] });
  });

  it("searches a merged Discogs style too, ignores other aliases, and survives a cycle", () => {
    // Discogs has both "Bossa Nova" (Jazz) and "Bossanova" (Latin); the seed merged them.
    expect(names("bossa")).toEqual({ genres: [], styles: ["Bossa Nova", "Bossanova"] });
    expect(names("electronic")).toEqual({ genres: ["Electronic"], styles: [] });
    expect(names("loop-a")).toEqual({ genres: [], styles: [] });
  });

  it("adds a Discogs genre spelled by an alias, and is null for an unknown genre", () => {
    const merged = [...nodes, node("roots", "Roots", null, "custom", ["reggae"])];
    expect(discogsNamesForGenre("roots", merged, vocabulary)).toMatchObject({
      genre: { id: "roots", name: "Roots", source: "custom" },
      discogs_genres: ["Reggae"],
      discogs_styles: [],
    });
    expect(discogsNamesForGenre("nope", nodes, vocabulary)).toBeNull();
  });
});
