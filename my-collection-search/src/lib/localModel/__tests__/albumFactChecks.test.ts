import { describe, expect, it } from "vitest";
import abraxas from "./fixtures/release_1065960.json";
import ruidoTovar from "./fixtures/release_37417227.json";
import electricEye from "./fixtures/release_7369539.json";
import eternamente from "./fixtures/release_28308157.json";
import {
  MalformedModelOutputError,
  checkFacts,
  knownPhrases,
  normalise,
  parseModelOutput,
  passageInSource,
  restates,
} from "../albumFactChecks";
import { SYSTEM_PROMPT, inputHash, sha256, type AlbumFactInputs } from "../albumFactPrompt";

type Recorded = {
  inputs: unknown;
  content: string;
  input_hash: string;
  system_prompt_sha256: string;
};
const inputsOf = (f: Recorded) => f.inputs as AlbumFactInputs;
const reply = (f: Recorded) => JSON.parse(f.content) as { facts: Record<string, string>[] };
const summary = (facts: { field: string; value: string }[]) =>
  facts.map((f) => `${f.field}: ${f.value}`);

describe("recorded replies (#1334)", () => {
  it("were recorded with today's prompt and inputs", () => {
    for (const f of [abraxas, ruidoTovar, electricEye, eternamente] as Recorded[]) {
      expect(f.system_prompt_sha256).toBe(sha256(SYSTEM_PROMPT));
      expect(f.input_hash).toBe(inputHash(inputsOf(f)));
    }
  });

  it("keeps Abraxas's cited facts from all three kinds of source, one region only", () => {
    const result = checkFacts(abraxas.content, inputsOf(abraxas));
    expect(summary(result.facts)).toEqual([
      "region: San Francisco",
      "notable: The band's first album to top the Billboard 200 in the United States.",
      'notable: Ranked number 334 on Rolling Stone magazine\'s list of the "500 Greatest Albums of All Time" in 2020.',
      "notable: Some copies feature a 'hype sticker' with a Time Magazine quote applied to the front cover.",
    ]);
    expect(result.dropped).toEqual([{ field: "region", value: "San Mateo", reason: "too_many" }]);
    expect(result.facts[1]).toMatchObject({
      source: "wikipedia_album",
      source_url: "https://en.wikipedia.org/wiki/Abraxas_(album)",
      value_key: "the band s first album to top the billboard 200 in the united states",
    });
  });

  it("drops restated metadata, pressing lines and studios: the recorded Abraxas reply with facts added from its real passages", () => {
    const edited = reply(abraxas as Recorded);
    edited.facts = [
      {
        field: "region",
        value: "United States",
        source: "album_wikipedia",
        passage: "became the band's first album to top the Billboard 200 in the United States",
      },
      {
        field: "notable",
        value: "Released in 1970 by Columbia Records",
        source: "album_wikipedia",
        passage: "It was released on September 23, 1970, by Columbia Records",
      },
      {
        field: "region",
        value: "Santa Maria",
        source: "notes",
        passage: "Columbia Records Pressing Plant, Santa Maria pressing",
      },
      {
        field: "instrumentation",
        value: "Wally Heider Recording Studio",
        source: "notes",
        passage: "Recorded at: Wally Heider Recording Studio, San Francisco.",
      },
      ...edited.facts,
    ];
    const result = checkFacts(edited, inputsOf(abraxas));
    expect(result.dropped.slice(0, 4).map((d) => [d.value, d.reason])).toEqual([
      ["United States", "restates_known"],
      ["Released in 1970 by Columbia Records", "restates_known"],
      ["Santa Maria", "manufacturing_line"],
      ["Wally Heider Recording Studio", "not_an_instrument"],
    ]);
    expect(result.facts.map((f) => f.value)).toContain("San Francisco");
  });

  it("returns nothing when the model found nothing (Electric Eye, Eternamente)", () => {
    for (const f of [electricEye, eternamente] as Recorded[])
      expect(checkFacts(f.content, inputsOf(f))).toEqual({ facts: [], dropped: [] });
  });

  it("keeps one region and drops numbered 'instruments' (Ruido Tovar)", () => {
    const result = checkFacts(ruidoTovar.content, inputsOf(ruidoTovar));
    expect(result.facts.filter((f) => f.field === "region").map((f) => f.value)).toEqual([
      "Mexico City",
    ]);
    expect(result.facts.filter((f) => f.field === "instrumentation").map((f) => f.value)).toEqual([
      "Drums",
      "Keyboards/Organs",
    ]);
    expect(result.dropped.map((d) => d.reason).sort()).toEqual([
      "malformed",
      "malformed",
      "too_many",
      "too_many",
    ]);
  });

  it("drops a fabricated passage: the recorded Abraxas reply with one passage the text doesn't have", () => {
    const edited = reply(abraxas as Recorded);
    edited.facts.push({
      field: "scene",
      value: "San Francisco Latin rock scene",
      source: "artist_wikipedia_1",
      passage: "Santana were central to the San Francisco Latin rock scene of the late 1960s.",
    });
    const result = checkFacts(edited, inputsOf(abraxas));
    expect(result.facts.map((f) => f.field)).not.toContain("scene");
    expect(result.dropped).toContainEqual({
      field: "scene",
      value: "San Francisco Latin rock scene",
      reason: "passage_not_found",
    });
  });

  it("drops a real passage cited from the wrong source", () => {
    const edited = reply(abraxas as Recorded);
    edited.facts = [{ ...edited.facts[4], source: "album_wikipedia" }];
    expect(checkFacts(edited, inputsOf(abraxas)).dropped[0].reason).toBe("passage_not_found");
  });
});

describe("parseModelOutput", () => {
  it("throws on malformed JSON or a missing facts list", () => {
    expect(() => parseModelOutput("{not json")).toThrow(MalformedModelOutputError);
    expect(() => parseModelOutput('{"facts": {}}')).toThrow(MalformedModelOutputError);
    expect(() => parseModelOutput("null")).toThrow(MalformedModelOutputError);
    expect(() => parseModelOutput(42)).toThrow(MalformedModelOutputError);
    expect(parseModelOutput({ facts: [] })).toEqual([]);
  });
});

describe("checkFacts edge cases", () => {
  const inputs: AlbumFactInputs = {
    title: "T",
    artist: "A",
    sources: [
      {
        id: "notes",
        source: "discogs_notes",
        name: null,
        url: null,
        text: "Sung entirely in Yoruba. Recorded in Lagos with a kalimba and talking drum. Mixed for the dancefloor.",
      },
      {
        id: "artist_wikipedia_1",
        source: "wikipedia_artist",
        name: "A",
        url: "https://en.wikipedia.org/wiki/A",
        text: "A is a band from Lagos, part of the Afrobeat scene.",
      },
    ],
    known: {
      genres: ["Funk / Soul"],
      styles: ["Afrobeat"],
      year: "1975",
      original_year: null,
      label: "Decca",
      country: "Nigeria",
      format: "Vinyl",
      credits: [{ name: "Fela", role: "Talking Drum" }],
      companies: ["Phonogram Studios"],
    },
  };
  const fact = (field: string, value: string, passage: string, source = "notes") => ({
    field,
    value,
    source,
    passage,
  });

  it("checks each item on its own", () => {
    const result = checkFacts(
      {
        facts: [
          fact("vocals", "Yoruba", "Sung entirely in Yoruba"),
          fact("vocals", "English", "Sung entirely in Yoruba"),
          fact("region", "Lagos", "a band from Lagos", "artist_wikipedia_1"),
          fact("region", "Lagos", "Recorded in Lagos with"),
          fact("scene", "Afrobeat scene", "part of the Afrobeat scene", "artist_wikipedia_1"),
          fact("instrumentation", "kalimba", "with a kalimba and talking drum"),
          fact("instrumentation", "talking drums", "with a kalimba and talking drum"),
          fact("instrumentation", "kalimba", "with a kalimba and talking drum"),
          fact("notable", "Mixed for the dancefloor", "Mixed for the dancefloor."),
          fact("notable", "Released in 1975 on Decca", "Recorded in Lagos with a kalimba"),
          fact("notable", "x", "Lagos"),
          fact("tempo", "fast", "Recorded in Lagos"),
          fact("region", "Lagos", "Recorded in Lagos", "wikipedia"),
          { field: "notable" },
          null,
        ],
      },
      inputs,
    );
    expect(summary(result.facts)).toEqual([
      "vocals: Yoruba",
      "region: Lagos",
      "instrumentation: kalimba",
    ]);
    expect(result.dropped.map((d) => d.reason)).toEqual([
      "value_not_in_passage", // English, not in the passage
      "duplicate", // Lagos again, from another source
      "restates_known", // the Afrobeat style
      "restates_known", // talking drum is credited
      "duplicate",
      "advice",
      "restates_known",
      "passage_too_short",
      "malformed",
      "unknown_source",
      "malformed",
      "malformed",
    ]);
  });

  it("never takes a region from a copyright line", () => {
    const withLabel: AlbumFactInputs = {
      ...inputs,
      sources: [{ ...inputs.sources[0], text: "℗ & © 2012 Modular Recordings, New York, NY." }],
    };
    const result = checkFacts(
      { facts: [fact("region", "New York", "Modular Recordings, New York, NY")] },
      withLabel,
    );
    expect(result.dropped[0].reason).toBe("manufacturing_line"); // the line has the mark
    const marked = checkFacts(
      { facts: [fact("region", "New York", "© 2012 Modular Recordings, New York, NY.")] },
      withLabel,
    );
    expect(marked.dropped[0].reason).toBe("manufacturing_line");
  });

  it("refuses a passage that is too long", () => {
    const long = "word ".repeat(120);
    const result = checkFacts({ facts: [fact("notable", "Long", long)] }, inputs);
    expect(result.dropped[0].reason).toBe("passage_too_short");
  });
});

describe("matching helpers", () => {
  it("normalises case, accents, quotes and spacing", () => {
    expect(normalise("  Danzón’s   “Cha-Cha”! ")).toBe("danzon s cha cha");
    expect(passageInSource("RECORDED  in lagos", "It was recorded in Lagos, 1975.")).toBe(true);
    expect(passageInSource("in lag", "recorded in lagos")).toBe(false);
    expect(passageInSource("!!", "anything")).toBe(false);
  });

  it("treats country aliases and known words as restatements", () => {
    const known = knownPhrases({
      genres: ["Rock"],
      styles: [],
      year: "0",
      original_year: 1984,
      label: null,
      country: "US",
      format: null,
      credits: [{ name: "Francisco Lopez", role: "Bass Guitar" }],
      companies: ["GZ Media"],
    });
    expect(restates("instrumentation", "GZ Media", known)).toBe(true);
    expect(restates("region", "United States", known)).toBe(true);
    expect(restates("region", "San Francisco", known)).toBe(false);
    expect(restates("notable", "Francisco Lopez plays bass", known)).toBe(false);
    expect(restates("notable", "Francisco Lopez bass", known)).toBe(true);
    expect(restates("notable", "Released in 1984", known)).toBe(true);
    expect(restates("instrumentation", "bass", known)).toBe(true);
    expect(restates("instrumentation", "guitars", known)).toBe(true);
    expect(restates("instrumentation", "sitar", known)).toBe(false);
    expect(restates("scene", "rock scene", known)).toBe(true);
    expect(restates("notable", "!!", known)).toBe(true);
  });
});
