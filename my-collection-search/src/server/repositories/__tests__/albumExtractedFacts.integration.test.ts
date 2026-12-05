import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import abraxas from "@/lib/localModel/__tests__/fixtures/release_1065960.json";
import type { AlbumFactInputs } from "@/lib/localModel/albumFactPrompt";
import type { OllamaChatResult } from "@/server/services/ollamaClient";
import { AlbumExtractedFactsRepository } from "../albumExtractedFactsRepository";
import {
  AlbumExtractedFactsService,
  extractAlbumFacts,
} from "@/server/services/albumExtractedFactsService";

/**
 * Local-model album facts against real Postgres (#1334), in
 * `just album-extracted-facts-test` and CI. The model reply is the recorded one.
 */
const enabled = process.env.RUN_ALBUM_EXTRACTED_FACTS_TESTS === "1";
const repo = new AlbumExtractedFactsRepository();
const RELEASE = "99133401";
const NO_TEXT = "99133402";
const info = {
  model: "qwen3.5:9b-q4_K_M",
  digest: abraxas.digest,
  quantization: null,
  parameter_size: null,
};
const notes = (abraxas.inputs as AlbumFactInputs).sources[0].text;

describe.skipIf(!enabled)("Album extracted facts (Postgres)", () => {
  const friends: number[] = [];
  let artist = 0;
  beforeAll(async () => {
    for (const name of ["extracted-facts-1334-a", "extracted-facts-1334-b"])
      friends.push(
        (
          await dbQuery<{ id: number }>("INSERT INTO friends (username) VALUES ($1) RETURNING id", [
            name,
          ])
        ).rows[0].id,
      );
    artist = (
      await dbQuery<{ id: number }>(
        "INSERT INTO artists (name, sort_name, slug) VALUES ('Santana 1334', 'Santana 1334', 'santana-1334') RETURNING id",
      )
    ).rows[0].id;
    const wiki = (abraxas.inputs as AlbumFactInputs).sources[2];
    await dbQuery(
      `INSERT INTO artist_wiki_summaries (artist_id, lang, title, extract, article_url, revision_id, license, license_url)
      VALUES ($1, 'en', 'Santana (band)', $2, $3, 1, 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/')`,
      [artist, wiki.text, wiki.url],
    );
    // One release in two libraries, and one with no text at all.
    for (const [release, friend, withNotes] of [
      [RELEASE, friends[0], true],
      [RELEASE, friends[1], true],
      [NO_TEXT, friends[0], false],
    ] as const) {
      const id = (
        await dbQuery<{ id: number }>(
          `INSERT INTO albums (release_id, friend_id, title, artist, year, genres, styles, label, country)
          VALUES ($1, $2, 'Abraxas', 'Santana', '1970', '{Rock,Latin}', '{Fusion}', 'Columbia', 'US') RETURNING id`,
          [release, friend],
        )
      ).rows[0].id;
      await dbQuery(
        `INSERT INTO album_release_facts (album_id, master_id, notes_text, source_hash) VALUES ($1, 99133499, $2, 'h')`,
        [id, withNotes ? notes : null],
      );
      if (withNotes)
        await dbQuery(
          "INSERT INTO album_artists (album_id, artist_id, role, position, credited_as, source) VALUES ($1, $2, 'primary', 0, 'Santana', 'discogs')",
          [id, artist],
        );
      await dbQuery(
        `INSERT INTO album_credits (album_id, ordinal, name, credited_as, role, role_raw, role_class)
        VALUES ($1, 0, 'Mike Carabello', '', 'Congas', 'Congas', 'instrument')`,
        [id],
      );
    }
  });
  afterAll(async () => {
    await dbQuery("DELETE FROM album_fact_extractions WHERE discogs_release_id IN ($1, $2)", [
      RELEASE,
      NO_TEXT,
    ]);
    await dbQuery("DELETE FROM albums WHERE friend_id = ANY($1)", [friends]);
    await dbQuery("DELETE FROM friends WHERE id = ANY($1)", [friends]);
    await dbQuery("DELETE FROM artists WHERE id = $1", [artist]);
    await dbPool.end();
  });

  const candidate = async () =>
    (await repo.candidates({ friendId: friends[0], releaseId: RELEASE }))[0];
  const chat = vi.fn<(body: Record<string, unknown>) => Promise<OllamaChatResult>>(async () => ({
    content: abraxas.content,
    duration_ms: 11792,
    prompt_tokens: null,
    output_tokens: null,
  }));

  it("is off by default and switches", async () => {
    expect(await repo.isEnabled()).toBe(false);
    expect(await repo.setEnabled(true)).toBe(true);
    expect(await repo.setEnabled(false)).toBe(false);
  });

  it("gathers the notes, the artist summary and what is known, once per release", async () => {
    const all = (await repo.candidates()).filter((c) =>
      [RELEASE, NO_TEXT].includes(String(c.release_id)),
    );
    expect(all.map((c) => c.release_id)).toEqual([Number(RELEASE)]); // no text, never extracted: left out
    const c = await candidate();
    expect(c.inputs.sources.map((s) => s.id)).toEqual(["notes", "artist_wikipedia_1"]);
    expect(c.inputs.known).toMatchObject({
      genres: ["Rock", "Latin"],
      styles: ["Fusion"],
      label: "Columbia",
      credits: [{ name: "Mike Carabello", role: "Congas" }],
    });
    expect(c.previous).toBeNull();
    expect(await repo.keyFor(RELEASE, friends[1])).toBe(Number(RELEASE));
    expect(await repo.keyFor("nope", friends[1])).toBeUndefined();
  });

  it("stores facts with what made them, shared by both libraries, and reruns as a no-op", async () => {
    const outcome = await extractAlbumFacts(await candidate(), { chat }, info, repo);
    expect(outcome).toMatchObject({ kind: "extracted", facts: 2, dropped: 3 }); // San Mateo (one region), and the album summary's two, unknown here
    const ext = await repo.extraction(Number(RELEASE));
    expect(ext).toMatchObject({
      status: "extracted",
      model_digest: abraxas.digest,
      duration_ms: 11792,
    });
    expect(ext!.options).toEqual({ temperature: 0, seed: 0, num_ctx: 8192, think: false });
    const service = new AlbumExtractedFactsService(repo, async () => null);
    const a = await service.read(RELEASE, friends[0]);
    const b = await service.read(RELEASE, friends[1]);
    expect(b.facts).toEqual(a.facts);
    expect(a.facts.map((f) => [f.field, f.source, f.status])).toEqual([
      ["region", "discogs_notes", "extracted"],
      ["notable", "discogs_notes", "extracted"],
    ]);
    chat.mockClear();
    expect(await extractAlbumFacts(await candidate(), { chat }, info, repo)).toEqual({
      kind: "unchanged",
    });
    expect(chat).not.toHaveBeenCalled();
    await expect(timing()).resolves.toEqual({ ms: 11792, n: 1 });
  });
  const timing = () => repo.timing(info.model);

  it("keeps the owner's edit and hide through a forced re-extraction", async () => {
    const service = new AlbumExtractedFactsService(repo, async () => null);
    const [region, poster] = (await service.read(RELEASE, friends[0])).facts;
    await service.update(RELEASE, friends[1], region.id, { value: "San Francisco Bay Area" });
    await service.update(RELEASE, friends[0], poster.id, { hidden: true });
    await extractAlbumFacts(await candidate(), { chat }, info, repo, true);
    const after = (await service.read(RELEASE, friends[0])).facts;
    expect(after).toHaveLength(2);
    expect(after.find((f) => f.id === region.id)).toMatchObject({
      value: "San Francisco Bay Area",
      extracted_value: "San Francisco",
      status: "edited",
    });
    expect(after.find((f) => f.id === poster.id)).toMatchObject({ status: "hidden" });
    // Unhide returns to the edit; resetting the edit returns to the extracted value.
    await service.update(RELEASE, friends[0], region.id, { hidden: true });
    let f = (await service.update(RELEASE, friends[0], region.id, { hidden: false })).facts;
    expect(f.find((x) => x.id === region.id)).toMatchObject({ status: "edited" });
    f = (await service.update(RELEASE, friends[0], region.id, { value: null })).facts;
    expect(f.find((x) => x.id === region.id)).toMatchObject({
      status: "extracted",
      value: "San Francisco",
    });
    f = (await service.update(RELEASE, friends[0], region.id, { value: "San Francisco" })).facts;
    expect(f.find((x) => x.id === region.id)).toMatchObject({ status: "extracted" });
    await expect(service.update(RELEASE, friends[0], 2147483000, { hidden: true })).rejects.toThrow(
      "Fact not found",
    );
  });

  it("keeps the last success when a later run fails, and clears model facts when the text goes", async () => {
    chat.mockResolvedValueOnce({
      content: "not json",
      duration_ms: 5,
      prompt_tokens: null,
      output_tokens: null,
    });
    await extractAlbumFacts(await candidate(), { chat }, info, repo, true);
    expect(await repo.extraction(Number(RELEASE))).toMatchObject({
      status: "extracted",
      error: null,
    });
    await dbQuery(
      "UPDATE album_release_facts f SET notes_text = NULL FROM albums a WHERE a.id = f.album_id AND a.release_id = $1",
      [RELEASE],
    );
    await dbQuery("UPDATE artist_wiki_summaries SET hidden = true WHERE artist_id = $1", [artist]);
    const c = await candidate();
    expect(c.inputs.sources).toEqual([]);
    expect(await extractAlbumFacts(c, { chat }, info, repo)).toEqual({ kind: "no_input" });
    const facts = await repo.facts(Number(RELEASE));
    // Model rows go; the owner's hidden one stays (the edit was reset above).
    expect(facts.map((f) => f.status)).toEqual(["hidden"]);
    expect(await repo.extraction(Number(RELEASE))).toMatchObject({
      status: "no_input",
      model: null,
    });
  });

  it("records a first failure, and refuses a result without its model", async () => {
    const save = {
      input_hash: "h",
      model: "m",
      model_digest: "d",
      prompt_hash: "p",
      options: {},
      dropped: 0,
      duration_ms: 1,
      error: "bad",
    };
    await repo.save(Number(NO_TEXT), { ...save, status: "failed" }, []);
    expect(await repo.extraction(Number(NO_TEXT))).toMatchObject({
      status: "failed",
      error: "bad",
    });
    await expect(
      repo.save(Number(NO_TEXT), { ...save, status: "extracted", model: null }, []),
    ).rejects.toThrow(/album_fact_extractions_recorded/);
  });
});
