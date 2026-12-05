import { describe, expect, it } from "vitest";
import abraxas from "./fixtures/release_1065960.json";
import {
  MAX_SOURCE_CHARS,
  PROMPT_HASH,
  chatRequest,
  hasNoText,
  inputHash,
  promptText,
  userMessage,
  type AlbumFactInputs,
} from "../albumFactPrompt";

const inputs = abraxas.inputs as AlbumFactInputs;

describe("album fact prompt (#1334)", () => {
  it("asks for schema-constrained, deterministic output citing only the given sources", () => {
    const body = chatRequest("qwen3.5:9b-q4_K_M", inputs);
    expect(body).toMatchObject({
      model: "qwen3.5:9b-q4_K_M",
      stream: false,
      think: false,
      options: { temperature: 0, seed: 0, num_ctx: 8192 },
    });
    const item = body.format.properties.facts.items.properties;
    expect(item.source.enum).toEqual(["notes", "album_wikipedia", "artist_wikipedia_1"]);
    expect(item.field.enum).toEqual(["scene", "region", "vocals", "instrumentation", "notable"]);
    expect(body.messages[0].content).toContain("Never add anything from your own knowledge");
  });

  it("lists what is known so the model can avoid it, and each source under its id", () => {
    const text = userMessage(inputs);
    expect(text).toContain("Already known (do not restate):");
    expect(text).toContain("- Styles: Fusion, Hard Rock, Psychedelic Rock");
    expect(text).toContain("- Year: 1970");
    expect(text).toContain("- Companies: Petra Music, Murbo Music Publishers Inc.");
    expect(text).toMatch(/- Credits: .*Congas: /);
    expect(text).toContain("[notes] Discogs release notes:");
    expect(text).toContain("[album_wikipedia] Wikipedia, about the album:");
    expect(text).toContain("[artist_wikipedia_1] Wikipedia, about the artist Santana:");
    const bare: AlbumFactInputs = {
      ...inputs,
      known: {
        genres: [],
        styles: [],
        year: "0",
        original_year: null,
        label: null,
        country: null,
        format: null,
        credits: [],
        companies: [],
      },
    };
    expect(userMessage(bare)).toContain("- nothing");
    const unnamed: AlbumFactInputs = {
      ...inputs,
      sources: [{ ...inputs.sources[2], name: null }],
    };
    expect(userMessage(unnamed)).toContain("[artist_wikipedia_1] Wikipedia, about the artist:");
  });

  it("hashes inputs, so any change to text or metadata is a new extraction", () => {
    const same = inputHash(structuredClone(inputs));
    expect(same).toBe(inputHash(inputs));
    const changed = structuredClone(inputs);
    changed.known.styles.push("Latin Rock");
    expect(inputHash(changed)).not.toBe(same);
    expect(PROMPT_HASH).toMatch(/^[0-9a-f]{64}$/);
  });

  it("tidies and cuts long text, and sees an album without text as empty", () => {
    expect(promptText("a\r\n\r\n\r\n\r\nb   c")).toBe("a\n\nb c");
    expect(promptText("x".repeat(MAX_SOURCE_CHARS + 10))).toHaveLength(MAX_SOURCE_CHARS);
    expect(hasNoText({ ...inputs, sources: [] })).toBe(true);
    expect(hasNoText({ ...inputs, sources: [{ ...inputs.sources[0], text: "  \n " }] })).toBe(true);
    expect(hasNoText(inputs)).toBe(false);
  });
});
