import { describe, expect, it, vi } from "vitest";
import { LocalModelUnavailableError, OllamaClient } from "@/server/services/ollamaClient";
import type { Candidate } from "../candidates";
import type { EngineContext } from "../engines";
import { neverSpunEngine, rediscoveryEngine } from "../engines";
import {
  MAX_REASON_CHARS,
  SHORTLIST_SIZE,
  buildShortlist,
  checkAnswer,
  ollamaEngine,
  ollamaTimeoutMs,
  recentPlays,
  seasonOf,
  tidyReason,
  toText,
  type AlbumText,
} from "../ollamaEngine";
import { computePicks, slotEngines } from "../picker";
import { randomEngine } from "../engines";
import { candidate, daysAgo, NOW } from "./fixtures";

const ctx = (over: Partial<EngineContext> = {}): EngineContext => ({
  date: "2026-12-22",
  weekday: 2,
  now: NOW,
  timeZone: "UTC",
  rng: () => 0,
  library: [],
  ...over,
});

const scorers = [rediscoveryEngine, neverSpunEngine];

/** Six records: three spun long ago, three never spun, each by its own artist. */
const pool = () => [
  ...[1, 2, 3].map((albumId) =>
    candidate({ albumId, rating: 4, lastSpunAt: daysAgo(100 * albumId), title: `Spun ${albumId}` }),
  ),
  ...[4, 5, 6].map((albumId) => candidate({ albumId, rating: 3, title: `Fresh ${albumId}` })),
];

const reply = (content: unknown) => ({
  content: typeof content === "string" ? content : JSON.stringify(content),
  duration_ms: 5,
  prompt_tokens: 1,
  output_tokens: 1,
});

function stub(answer: unknown, over: { text?: Map<number, AlbumText> } = {}) {
  const chat = vi.fn().mockResolvedValue(reply(answer));
  const engine = ollamaEngine(scorers, {
    createClient: () => ({ chat, model: "test-model" }),
    loadText: async () => over.text ?? new Map(),
    unavailableReason: async () => null,
  });
  return { chat, engine };
}

describe("shortlist (#1628)", () => {
  it("takes the top 20 by each engine's score, scaled to the engine's best", async () => {
    const albums = [
      ...Array.from({ length: 15 }, (_, i) =>
        candidate({ albumId: i + 1, rating: 5, lastSpunAt: daysAgo(30 + i) }),
      ),
      ...Array.from({ length: 15 }, (_, i) => candidate({ albumId: i + 100, rating: 3 })),
    ];
    const shortlist = await buildShortlist(albums, ctx(), scorers);
    expect(shortlist).toHaveLength(SHORTLIST_SIZE);
    // Each engine's best album scores 1, so both kinds of record make the list.
    expect(shortlist[0].score).toBe(1);
    expect(shortlist.some((s) => s.albumId < 100)).toBe(true);
    expect(shortlist.some((s) => s.albumId >= 100)).toBe(true);
    expect(shortlist.map((s) => s.score)).toEqual(
      [...shortlist.map((s) => s.score)].sort((a, b) => b - a),
    );
    expect(await buildShortlist(albums, ctx(), scorers, 3)).toHaveLength(3);
  });

  it("keeps an album's higher score when two engines both score it", async () => {
    const both = (id: string, scores: Record<number, number>) => ({
      id,
      label: id,
      score: (c: Candidate[]) =>
        c.map((x) => ({ albumId: x.albumId, sides: [], reason: id, score: scores[x.albumId] })),
    });
    const a = both("a", { 1: 1, 2: 0.5 });
    const b = both("b", { 1: 0.1, 2: 2 });
    const shortlist = await buildShortlist(
      [candidate({ albumId: 1 }), candidate({ albumId: 2 })],
      ctx(),
      [a, b],
    );
    expect(shortlist.map((s) => [s.albumId, s.reason, s.score])).toEqual([
      [1, "a", 1],
      [2, "b", 1],
    ]);
  });

  it("is empty without candidates, and an engine scoring zero adds zeros", async () => {
    expect(await buildShortlist([], ctx(), scorers)).toEqual([]);
    const zero = {
      id: "z",
      label: "Z",
      score: (c: Candidate[]) =>
        c.map((x) => ({ albumId: x.albumId, sides: [], reason: "r", score: 0 })),
    };
    const [only] = await buildShortlist([candidate({ albumId: 1 })], ctx(), [zero]);
    expect(only.score).toBe(0);
  });
});

describe("the Ollama engine (#1628)", () => {
  it("returns the model's pick first, with its reason, and no fallback", async () => {
    const { engine, chat } = stub({
      album_id: 5,
      sides: [],
      reason: "  A quiet one\nfor a Tuesday.  ",
    });
    const scored = await engine.score(pool(), ctx());
    expect(scored[0]).toMatchObject({
      albumId: 5,
      sides: [],
      reason: "A quiet one for a Tuesday.",
    });
    expect(scored[0].fallback).toBeUndefined();
    // The rest of the shortlist follows, without the chosen record.
    expect(scored.filter((s) => s.albumId === 5)).toHaveLength(1);
    expect(scored).toHaveLength(6);
    const body = chat.mock.calls[0][0];
    expect(body).toMatchObject({ model: "test-model", stream: false, think: false });
    expect(body.format.properties.album_id.enum.sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(chat.mock.calls[0][1]).toBe("album_of_the_day.pick");
  });

  it("sends the shortlist, stored text and facts, the last week's spins, weekday and season", async () => {
    const text = new Map<number, AlbumText>([
      [
        4,
        {
          genres: ["Jazz"],
          styles: ["Modal"],
          year: "1972",
          originalYear: 1971,
          text: `${"A long summary. ".repeat(60)}END`,
          facts: ["scene: Spiritual jazz", "region: Detroit"],
        },
      ],
    ]);
    const part = candidate({
      albumId: 7,
      title: "Part played",
      sides: ["A", "B", "C", "D"],
      freeSides: ["C", "D"],
      recentSides: [{ key: "A", at: daysAgo(10) }],
      lastSpunAt: daysAgo(10),
    });
    const library = [
      candidate({
        albumId: 90,
        artist: "Played Lately",
        title: "Last Night",
        lastSpunAt: daysAgo(1),
        recentSides: [
          { key: "A", at: daysAgo(1) },
          { key: "B", at: daysAgo(1) },
        ],
      }),
      candidate({ albumId: 91, artist: "Long Ago", lastSpunAt: daysAgo(40) }),
    ];
    text.set(5, {
      genres: [],
      styles: [],
      year: "0",
      originalYear: null,
      text: "Short text.",
      facts: [],
    });
    const { engine, chat } = stub({ album_id: 4, sides: [], reason: "ok" }, { text });
    await engine.score([...pool(), part], ctx({ library }));
    const prompt: string = chat.mock.calls[0][0].messages[1].content;
    expect(prompt).toContain("Tuesday 2026-12-22, winter");
    expect(prompt).toContain("- Played Lately – Last Night (A–B)");
    expect(prompt).not.toContain("Long Ago");
    expect(prompt).toContain("[4] Artist 4 – Fresh 4");
    expect(prompt).toContain("year 1971 / 1972 · genres Jazz, Modal · rated 3/5 · never played");
    expect(prompt).toContain("facts: scene: Spiritual jazz; region: Detroit");
    expect(prompt).toContain("about: A long summary.");
    expect(prompt).not.toContain("END");
    expect(prompt).toContain("about: Short text.\n");
    expect(prompt).toContain("sides waiting: C, D");
    expect(prompt).toContain("last played 3 months ago");
    expect(chat.mock.calls[0][0].messages[0].content).toContain("Never add facts");
  });

  it("says nothing was played when the last week was quiet", async () => {
    const { engine, chat } = stub({ album_id: 1, sides: [], reason: "ok" });
    await engine.score(pool(), ctx());
    expect(chat.mock.calls[0][0].messages[1].content).toContain("last 7 days:\n- nothing");
  });

  it.each([
    ["an id that is not on the shortlist", { album_id: 999, sides: [], reason: "x" }],
    ["malformed JSON", "{album_id: 3"],
    ["a JSON list", "[1,2]"],
    ["null", "null"],
    ["no reason", { album_id: 3, sides: [], reason: "  " }],
    ["a non-text reason", { album_id: 3, sides: [], reason: 7 }],
    ["sides that is not a list", { album_id: 3, sides: "A", reason: "x" }],
    ["a side the record doesn't have", { album_id: 3, sides: ["Z"], reason: "x" }],
    ["a non-text side", { album_id: 3, sides: [1], reason: "x" }],
  ])("falls back to the rule-based top pick, recorded as invalid, on %s", async (_name, answer) => {
    const { engine } = stub(answer);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const scored = await engine.score(pool(), ctx());
    const rule = await buildShortlist(pool(), ctx(), scorers);
    expect(scored[0]).toMatchObject({
      albumId: rule[0].albumId,
      reason: rule[0].reason,
      fallback: "invalid",
    });
    expect(scored).toHaveLength(6);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("records a timeout or an unreachable model as unavailable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const chat = vi
      .fn()
      .mockRejectedValue(
        new LocalModelUnavailableError(
          "Ollama is not reachable: The operation was aborted due to timeout",
        ),
      );
    const engine = ollamaEngine(scorers, {
      createClient: () => ({ chat, model: "m" }),
      loadText: async () => new Map(),
    });
    expect((await engine.score(pool(), ctx()))[0].fallback).toBe("unavailable");
    warn.mockRestore();
  });

  it("records any other failure as an error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const chat = vi.fn().mockRejectedValue(new Error("Ollama error: model not found"));
    const engine = ollamaEngine(scorers, {
      createClient: () => ({ chat, model: "m" }),
      loadText: async () => new Map(),
    });
    expect((await engine.score(pool(), ctx()))[0].fallback).toBe("error");
    warn.mockRestore();
    // A non-Error rejection is still logged and recorded.
    const odd = vi.spyOn(console, "warn").mockImplementation(() => {});
    const strange = ollamaEngine(scorers, {
      createClient: () => ({ chat: vi.fn().mockRejectedValue("boom"), model: "m" }),
      loadText: async () => new Map(),
    });
    expect((await strange.score(pool(), ctx()))[0].fallback).toBe("error");
    odd.mockRestore();
  });

  it("falls back, without a network call, when OLLAMA_URL is unset", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchFn = vi.fn();
    const engine = ollamaEngine(scorers, {
      createClient: () => new OllamaClient({ env: {}, fetchFn: fetchFn as never }),
      loadText: async () => new Map(),
    });
    const scored = await engine.score(pool(), ctx());
    expect(scored[0].fallback).toBe("unavailable");
    expect(fetchFn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("joins the rotation only while a model is configured", async () => {
    const withUrl = ollamaEngine(scorers, { unavailableReason: async () => null });
    const without = ollamaEngine(scorers, {
      unavailableReason: async () => "OLLAMA_URL is not set",
    });
    expect(await withUrl.available!()).toBe(true);
    expect(await without.available!()).toBe(false);
    expect(withUrl.id).toBe("ollama");
  });

  it("returns nothing for an empty pool, and carries on when the stored text can't be read", async () => {
    const { engine } = stub({ album_id: 1, sides: [], reason: "ok" });
    expect(await engine.score([], ctx())).toEqual([]);
    const chat = vi.fn().mockResolvedValue(reply({ album_id: 2, sides: [], reason: "ok" }));
    const broken = ollamaEngine(scorers, {
      createClient: () => ({ chat, model: "m" }),
      loadText: async () => {
        throw new Error("db down");
      },
    });
    expect((await broken.score(pool(), ctx()))[0]).toMatchObject({ albumId: 2 });
  });

  it("reads the model's availability and the stored text from the environment and the repository", async () => {
    const { albumOfTheDayRepository } =
      await import("@/server/repositories/albumOfTheDayRepository");
    const read = vi.spyOn(albumOfTheDayRepository, "listAlbumText").mockResolvedValue([
      {
        album_id: 2,
        genres: ["Soul"],
        styles: null,
        year: "1970",
        original_year: null,
        notes_text: "n",
        wiki_extract: null,
        facts: ["f"],
      },
    ]);
    const prior = process.env.OLLAMA_URL;
    delete process.env.OLLAMA_URL;
    const chat = vi.fn().mockResolvedValue(reply({ album_id: 2, sides: [], reason: "ok" }));
    const engine = ollamaEngine(scorers, { createClient: () => ({ chat, model: "m" }) });
    expect(await engine.available!()).toBe(false);
    await engine.score(pool(), ctx());
    expect(read).toHaveBeenCalledOnce();
    expect(chat.mock.calls[0][0].messages[1].content).toContain("facts: f");
    if (prior !== undefined) process.env.OLLAMA_URL = prior;
    read.mockRestore();
  });

  it("builds its client from the timeout setting by default", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const engine = ollamaEngine(scorers, { loadText: async () => new Map() });
    // No OLLAMA_URL in the test environment: the real client refuses, so it falls back.
    const prior = process.env.OLLAMA_URL;
    delete process.env.OLLAMA_URL;
    expect((await engine.score(pool(), ctx()))[0].fallback).toBe("unavailable");
    if (prior !== undefined) process.env.OLLAMA_URL = prior;
    warn.mockRestore();
  });
});

describe("checking the model's answer", () => {
  const partPlayed = candidate({
    albumId: 7,
    sides: ["A", "B", "C", "D"],
    freeSides: ["C", "D"],
    recentSides: [{ key: "A", at: daysAgo(1) }],
  });
  const whole = candidate({ albumId: 8, sides: ["A", "B"], freeSides: ["A", "B"] });
  const albumLevel = candidate({ albumId: 9, sideLevel: false, sides: [], freeSides: [] });
  const byId = new Map([partPlayed, whole, albumLevel].map((c) => [c.albumId, c]));
  const list = [partPlayed, whole, albumLevel].map((c) => ({
    albumId: c.albumId,
    sides: [],
    reason: "rule",
    score: 0.5,
  }));
  const check = (answer: unknown) => checkAnswer(JSON.stringify(answer), list, byId);

  it("takes the free sides of a part-played record, case and spacing aside", () => {
    expect(check({ album_id: 7, sides: [" c "], reason: "r" }).sides).toEqual(["C"]);
    expect(check({ album_id: 7, sides: ["C", "D", "d"], reason: "r" }).sides).toEqual(["C", "D"]);
    // Naming none means all of the waiting sides.
    expect(check({ album_id: 7, sides: [], reason: "r" }).sides).toEqual(["C", "D"]);
    expect(check({ album_id: 7, reason: "r" }).sides).toEqual(["C", "D"]);
  });

  it("rejects a side that has been played, or that isn't free", () => {
    expect(() => check({ album_id: 7, sides: ["A"], reason: "r" })).toThrow(/not free/);
    expect(() => check({ album_id: 7, sides: ["C", "A"], reason: "r" })).toThrow(/not free/);
  });

  it("keeps a whole record whole, unless the model names part of it", () => {
    expect(check({ album_id: 8, sides: [], reason: "r" }).sides).toEqual([]);
    expect(check({ album_id: 8, sides: ["A", "B"], reason: "r" }).sides).toEqual([]);
    expect(check({ album_id: 8, sides: ["B"], reason: "r" }).sides).toEqual(["B"]);
  });

  it("accepts no sides on a record tracked as a whole, and nothing else", () => {
    expect(check({ album_id: 9, sides: [], reason: "r" }).sides).toEqual([]);
    expect(() => check({ album_id: 9, sides: ["A"], reason: "r" })).toThrow(/not free/);
  });

  it("accepts a numeric id sent as text, and refuses an unknown one", () => {
    expect(check({ album_id: "8", sides: [], reason: "r" }).albumId).toBe(8);
    expect(() => check({ album_id: "eight", sides: [], reason: "r" })).toThrow(/shortlist/);
    expect(() => check({ album_id: 8.5, sides: [], reason: "r" })).toThrow(/shortlist/);
  });

  it("rejects an id on the shortlist whose candidate is gone", () => {
    const orphan = [{ albumId: 55, sides: [], reason: "r", score: 1 }];
    expect(() =>
      checkAnswer(JSON.stringify({ album_id: 55, sides: [], reason: "r" }), orphan, byId),
    ).toThrow(/shortlist/);
  });
});

describe("reason lines", () => {
  it("collapses whitespace and cuts a long reason at a word with an ellipsis", () => {
    expect(tidyReason("a  b\n c")).toBe("a b c");
    const long = tidyReason(`${"word ".repeat(80)}`)!;
    expect(long.length).toBeLessThanOrEqual(MAX_REASON_CHARS);
    expect(long.endsWith("…")).toBe(true);
    expect(long).not.toMatch(/\s…$/);
    // No spaces to cut at: a hard cut.
    expect(tidyReason("x".repeat(300))!.length).toBe(MAX_REASON_CHARS);
    expect(tidyReason("")).toBeNull();
    expect(tidyReason(undefined)).toBeNull();
  });
});

describe("context helpers", () => {
  it("names the season by month", () => {
    expect(
      ["2026-01-05", "2026-04-05", "2026-07-05", "2026-10-05", "2026-12-05"].map(seasonOf),
    ).toEqual(["winter", "spring", "summer", "autumn", "winter"]);
  });

  it("lists the week's plays newest first, with the sides when known", () => {
    const library = [
      candidate({ artist: "Old", title: "Then", lastSpunAt: daysAgo(6) }),
      candidate({
        artist: "New",
        title: "Now",
        lastSpunAt: daysAgo(1),
        recentSides: [
          { key: "C", at: daysAgo(1) },
          { key: "A", at: daysAgo(20) },
        ],
      }),
      candidate({ artist: "Past", title: "Gone", lastSpunAt: daysAgo(8) }),
      candidate({ artist: "Never", title: "None", lastSpunAt: null }),
    ];
    expect(recentPlays(library, NOW)).toEqual(["New – Now (C)", "Old – Then"]);
  });

  it("reads the timeout setting, with a default for anything unusable", () => {
    expect(ollamaTimeoutMs()).toBeGreaterThanOrEqual(5_000);
    expect(ollamaTimeoutMs({})).toBe(120_000);
    expect(ollamaTimeoutMs({ ALBUM_OF_THE_DAY_OLLAMA_TIMEOUT_MS: "30000" })).toBe(30_000);
    expect(ollamaTimeoutMs({ ALBUM_OF_THE_DAY_OLLAMA_TIMEOUT_MS: "5" })).toBe(120_000);
    expect(ollamaTimeoutMs({ ALBUM_OF_THE_DAY_OLLAMA_TIMEOUT_MS: "soon" })).toBe(120_000);
  });

  it("prefers the album's summary over the Discogs notes", () => {
    const row = {
      album_id: 1,
      genres: null,
      styles: null,
      year: null,
      original_year: null,
      notes_text: " notes ",
      wiki_extract: " wiki ",
      facts: null,
    };
    expect(toText(row)).toMatchObject({ text: "wiki", genres: [], facts: [] });
    expect(toText({ ...row, wiki_extract: null }).text).toBe("notes");
    expect(toText({ ...row, wiki_extract: null, notes_text: null }).text).toBeNull();
  });
});

describe("in a day's picks", () => {
  const config = {
    engines: [
      { id: "ollama", weight: 1 },
      { id: "random", weight: 1 },
    ],
    picks: 2,
    timeZone: "UTC",
  };
  const input = (date: string, engines: Record<string, never>) => ({
    config,
    pool: [
      candidate({ albumId: 1, artist: "Same" }),
      candidate({ albumId: 2, artist: "Same" }),
      candidate({ albumId: 3, artist: "Other" }),
    ],
    date,
    weekday: 2,
    now: NOW,
    userId: "u",
    recentArtists: new Set<string>(),
    engines,
  });
  const dateWhere = (first: string) => {
    for (let d = 1; d <= 28; d++) {
      const date = `2026-12-${String(d).padStart(2, "0")}`;
      if (slotEngines(config.engines, 2, date, "u").slots[0] === first) return date;
    }
    throw new Error("no date");
  };

  it("takes a valid pick and stores no fallback", async () => {
    const { engine } = stub({ album_id: 1, sides: [], reason: "Your pick" });
    const picks = await computePicks(
      input(dateWhere("ollama"), { ollama: engine, random: randomEngine } as never),
    );
    expect(picks[0]).toMatchObject({
      engine: "ollama",
      albumId: 1,
      reason: "Your pick",
      fallback: null,
    });
    // The artist is taken, so the baseline can't pick album 2.
    expect(picks[1]).toMatchObject({ engine: "random", albumId: 3 });
  });

  it("refuses an album by an artist already picked that day, and records the fallback", async () => {
    const { engine } = stub({ album_id: 1, sides: [], reason: "Your pick" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const date = dateWhere("random");
    const picks = await computePicks(
      input(date, { ollama: engine, random: randomEngine } as never),
    );
    expect(picks[0].engine).toBe("random");
    const ollama = picks[1];
    // Album 3 is the only one left whatever random chose, or the model's choice was refused.
    expect(ollama.engine).toBe("ollama");
    if (picks[0].artist === "Same") {
      expect(ollama).toMatchObject({ albumId: 3, fallback: "invalid" });
    } else {
      expect(ollama.fallback).toBeNull();
    }
    warn.mockRestore();
  });

  it("refuses an album that is already picked", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { engine } = stub({ album_id: 3, sides: [], reason: "again" });
    const date = dateWhere("random");
    const alone = input(date, {
      ollama: engine,
      random: {
        ...randomEngine,
        score: (c: Candidate[]) =>
          c
            .filter((x) => x.albumId === 3)
            .map((x) => ({ albumId: x.albumId, sides: [], reason: "r", score: 1 })),
      },
    } as never);
    const picks = await computePicks(alone);
    expect(picks.map((p) => p.albumId)).toContain(3);
    expect(picks.find((p) => p.engine === "ollama")).toMatchObject({ fallback: "invalid" });
    warn.mockRestore();
  });

  it("leaves the engine out of the rotation when no model is configured", async () => {
    const off = {
      ...stub({ album_id: 1, sides: [], reason: "x" }).engine,
      available: async () => false,
    };
    const picks = await computePicks(
      input("2026-12-22", { ollama: off, random: randomEngine } as never),
    );
    expect(picks.map((p) => p.engine)).toEqual(["random"]);
  });
});
