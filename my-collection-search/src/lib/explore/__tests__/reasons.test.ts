import { describe, expect, it } from "vitest";
import type { ExploreLink, ExplorePickKind } from "@groovenet/contracts";
import { reasonFor } from "../reasons";

const pick = (
  kind: ExplorePickKind,
  link: Partial<ExploreLink>,
  evidence: Record<string, unknown>,
  want: number | null = null,
) => ({
  kind,
  link: { type: kind, id: 1, name: "X", scope: "genre" as const, ...link },
  evidence,
  community: { want },
});

describe("reasonFor", () => {
  it("artist: owned and rated, wanted, or only on records, in or outside the genre", () => {
    expect(
      reasonFor(pick("artist", { name: "Ebo Taylor" }, { owned: 4, rated5: 2 }), {
        mostWanted: true,
      }),
    ).toBe(
      "You own 4 Ebo Taylor records (2 rated 5★). This is the most-wanted one you don't have.",
    );
    expect(reasonFor(pick("artist", { name: "Ebo Taylor" }, { owned: 1 }, 1838))).toBe(
      "You own 1 Ebo Taylor record. Wanted by 1,838 on Discogs.",
    );
    expect(
      reasonFor(pick("artist", { name: "Fela Kuti", scope: "library" }, { owned: 0, wanted: 2 })),
    ).toBe("You want 2 Fela Kuti records (outside this genre).");
    expect(reasonFor(pick("artist", { name: "Fela Kuti" }, { records: 3 }))).toBe(
      "Fela Kuti is on 3 of your records.",
    );
    expect(reasonFor(pick("artist", { name: "Fela Kuti" }, {}))).toBe(
      "Fela Kuti is on 0 of your records.",
    );
  });

  it("label, people and scene", () => {
    expect(reasonFor(pick("label", { name: "Nigerphone" }, { records: 3 }))).toBe(
      "On Nigerphone, like 3 of your records.",
    );
    expect(reasonFor(pick("label", { name: "Nigerphone" }, {}, 0))).toBe(
      "On Nigerphone, like 0 of your records.",
    );
    expect(
      reasonFor(pick("people", { name: "Tony Allen" }, { records: 6, role: "Drums" }, 12)),
    ).toBe(
      "Tony Allen (drums) is on 6 of your records. This is their own record. Wanted by 12 on Discogs.",
    );
    expect(reasonFor(pick("people", { name: "Tony Allen" }, { records: 1 }))).toBe(
      "Tony Allen is on 1 of your records. This is their own record.",
    );
    expect(
      reasonFor(
        pick(
          "scene",
          {},
          { records: 5, style: "Afrobeat", country: "Nigeria", decade: 1970 },
          2000,
        ),
      ),
    ).toBe(
      "Afrobeat from Nigeria in the 1970s, like 5 of your favourites. Wanted by 2,000 on Discogs.",
    );
    expect(reasonFor(pick("scene", {}, { records: 1, style: "Afrobeat" }))).toBe(
      "Afrobeat, like 1 of your favourites.",
    );
  });
});
