import { describe, expect, it } from "vitest";
import {
  DEFAULT_EXPLORE_WEIGHTS,
  IGNORE_DAYS,
  applyVarietyCaps,
  discogsUrl,
  exclusionOf,
  passDecay,
  rankCandidates,
  scoreParts,
  significanceBySubject,
  type CandidateState,
  type ExploreCandidate,
} from "../scoring";

const NOW = new Date("2026-12-09T12:00:00Z");

export function candidate(overrides: Partial<ExploreCandidate> = {}): ExploreCandidate {
  return {
    subject: "master:1",
    master_id: 1,
    release_id: 11,
    title: "My Love",
    artist: "Ebo Taylor",
    artist_id: 10,
    year: 1977,
    styles: ["Afrobeat"],
    label: "Essiebons",
    label_id: null,
    thumb: null,
    community: { have: 100, want: 500 },
    kind: "artist",
    link: { type: "artist", id: 10, name: "Ebo Taylor", scope: "genre" },
    affinity: 1,
    fit: 1,
    new_artist: false,
    evidence: { records: 4, owned: 4, rated5: 2 },
    ...overrides,
  };
}

const state = (overrides: Partial<CandidateState> = {}): CandidateState => ({
  library: null,
  last_action: null,
  shown: 0,
  last_shown_at: null,
  ...overrides,
});

const ctx = (overrides = {}) => ({
  weights: DEFAULT_EXPLORE_WEIGHTS,
  states: new Map<string, CandidateState>(),
  linkPasses: new Map<string, number>(),
  now: NOW,
  ...overrides,
});

describe("exclusionOf", () => {
  it("hides owned, wanted, passed, dismissed and already have", () => {
    expect(exclusionOf(undefined, NOW)).toBeNull();
    expect(exclusionOf(state(), NOW)).toBeNull();
    expect(exclusionOf(state({ library: "owned" }), NOW)).toBe("owned");
    expect(exclusionOf(state({ library: "wanted" }), NOW)).toBe("wanted");
    expect(exclusionOf(state({ last_action: "wanted" }), NOW)).toBe("wanted");
    expect(exclusionOf(state({ library: "passed" }), NOW)).toBe("passed");
    for (const action of ["passed", "not_interested", "unwanted"]) {
      expect(exclusionOf(state({ last_action: action }), NOW)).toBe("dismissed");
    }
    expect(exclusionOf(state({ last_action: "already_have" }), NOW)).toBe("already_have");
  });

  it("hides one shown 3+ times without an action, until it decays", () => {
    const recent = new Date(NOW.getTime() - 86_400_000).toISOString();
    const old = new Date(NOW.getTime() - (IGNORE_DAYS + 1) * 86_400_000).toISOString();
    expect(exclusionOf(state({ shown: 3, last_shown_at: recent }), NOW)).toBe("ignored");
    expect(exclusionOf(state({ shown: 2, last_shown_at: recent }), NOW)).toBeNull();
    expect(exclusionOf(state({ shown: 5, last_shown_at: old }), NOW)).toBeNull();
    expect(exclusionOf(state({ shown: 5, last_shown_at: null }), NOW)).toBeNull();
  });
});

describe("significanceBySubject", () => {
  it("ranks wants within each source; unknown stays null", () => {
    const sig = significanceBySubject([
      candidate({ subject: "a", community: { have: 1, want: 10 } }),
      candidate({ subject: "b", community: { have: 1, want: 30 } }),
      candidate({ subject: "c", community: { have: 1, want: 30 } }),
      candidate({ subject: "d", community: { have: null, want: null } }),
      candidate({ subject: "e", kind: "scene", community: { have: 1, want: 1 } }),
    ]);
    expect(sig.get("a")).toBe(0);
    expect(sig.get("b")).toBe(1);
    expect(sig.get("c")).toBe(1);
    expect(sig.get("d")).toBeNull();
    // A source of one is the best of its source.
    expect(sig.get("e")).toBe(1);
  });
});

describe("scoreParts", () => {
  it("is the weighted sum, with unknown parts at the middle", () => {
    expect(scoreParts(candidate(), 1, ctx())).toEqual({
      parts: { affinity: 1, significance: 1, fit: 1, novelty: 0 },
      score: 0.9,
    });
    const unknown = scoreParts(
      candidate({ fit: null, new_artist: true, affinity: 0.5 }),
      null,
      ctx(),
    );
    expect(unknown.parts).toEqual({ affinity: 0.5, significance: null, fit: null, novelty: 1 });
    expect(unknown.score).toBeCloseTo(0.55);
  });

  it("lowers affinity for each pass of the same artist or label in the topic", () => {
    const passes = new Map([
      ["artist:10", 1],
      ["label:7", 2],
    ]);
    expect(passDecay(candidate(), passes)).toBeCloseTo(0.8);
    const label = candidate({
      artist_id: null,
      kind: "label",
      link: { type: "label", id: 7, name: "Agoro", scope: "genre" },
    });
    expect(passDecay(label, passes)).toBeCloseTo(0.64);
    const person = candidate({
      artist_id: 10,
      kind: "people",
      link: { type: "people", id: 10, name: "Ebo Taylor", scope: "genre" },
    });
    // The same artist counted once.
    expect(passDecay(person, passes)).toBeCloseTo(0.8);
    expect(scoreParts(candidate(), 1, ctx({ linkPasses: passes })).parts.affinity).toBe(0.8);
  });
});

describe("applyVarietyCaps", () => {
  const row = (artist: string, label: string | null, id: string) => ({
    id,
    artist,
    artist_id: null,
    label,
  });

  it("takes at most 2 per artist and 3 per label per page, carrying the rest over", () => {
    const sorted = [
      row("A", "L1", "1"),
      row("A", "L1", "2"),
      row("A", "L1", "3"),
      row("B", "L1", "4"),
      row("C", "L1", "5"),
      row("D", null, "6"),
    ];
    expect(applyVarietyCaps(sorted, 4).map((r) => r.id)).toEqual(["1", "2", "4", "6", "3", "5"]);
  });

  it("keys artists by id when there is one", () => {
    const sorted = [
      { artist: "Fela", artist_id: 1, label: null },
      { artist: "Fela Kuti", artist_id: 1, label: null },
      { artist: "Fela Ransome", artist_id: 1, label: null },
    ];
    expect(applyVarietyCaps(sorted, 10).map((r) => r.artist)).toEqual([
      "Fela",
      "Fela Kuti",
      "Fela Ransome",
    ]);
  });
});

describe("rankCandidates", () => {
  it("excludes, scores, caps and explains", () => {
    const pool = [
      candidate({ subject: "master:1", community: { have: 1, want: 900 } }),
      candidate({ subject: "master:2", master_id: 2, community: { have: 1, want: 50 } }),
      candidate({ subject: "master:3", master_id: 3, community: { have: 1, want: 10 } }),
      candidate({ subject: "master:4", master_id: 4 }),
      candidate({
        subject: "release:5",
        master_id: null,
        release_id: 5,
        kind: "scene",
        artist: "X",
        artist_id: null,
        new_artist: true,
        link: { type: "scene", id: null, name: "Afrobeat · Ghana · 1970s", scope: "genre" },
        evidence: { records: 3, style: "Afrobeat", country: "Ghana", decade: 1970 },
      }),
    ];
    const states = new Map([["master:4", state({ library: "owned" })]]);
    const { picks, excluded } = rankCandidates(pool, ctx({ states }), 2);
    expect(excluded.owned).toBe(1);
    // A new artist from the scene, alone in its source, leads; then the artist's two by wants.
    expect(picks.map((p) => p.subject)).toEqual(["release:5", "master:1", "master:2", "master:3"]);
    expect(picks[1].reason).toBe(
      "You own 4 Ebo Taylor records (2 rated 5★). This is the most-wanted one you don't have.",
    );
    expect(picks[1].evidence.most_wanted).toBe(true);
    expect(picks[2].reason).toBe(
      "You own 4 Ebo Taylor records (2 rated 5★). Wanted by 50 on Discogs.",
    );
    expect(picks[1].discogs_url).toBe("https://www.discogs.com/master/1");
    expect(picks[0].discogs_url).toBe("https://www.discogs.com/release/5");
    expect(picks[0].reason).toBe(
      "Afrobeat from Ghana in the 1970s, like 3 of your favourites. Wanted by 500 on Discogs.",
    );
  });

  it("breaks score ties by wants, then subject", () => {
    const pool = [
      candidate({ subject: "master:b", community: { have: null, want: null } }),
      candidate({ subject: "master:a", community: { have: null, want: null } }),
      candidate({
        subject: "master:c",
        artist_id: 2,
        styles: null,
        community: { have: null, want: null },
      }),
    ];
    const { picks } = rankCandidates(pool, ctx(), 10);
    expect(picks.map((p) => p.subject)).toEqual(["master:a", "master:b", "master:c"]);
    expect(picks[2].styles).toEqual([]);
  });

  it("is a URL for a release-only pick", () => {
    expect(discogsUrl({ master_id: null, release_id: 3 })).toBe(
      "https://www.discogs.com/release/3",
    );
  });
});
