import { describe, expect, it } from "vitest";
import {
  groupCredits,
  referencedArtistIds,
  referencedReleaseIds,
  renderNoteSegments,
  type CreditInput,
} from "../albumAbout";
import type { NoteSegment } from "../releaseFacts";

const credit = (patch: Partial<CreditInput>): CreditInput => ({
  discogs_artist_id: null,
  name: "Someone",
  role: "Bass",
  role_detail: null,
  role_class: "instrument",
  tracks: null,
  track_position: null,
  ...patch,
  credited_as: patch.credited_as ?? patch.name ?? "Someone",
});

describe("groupCredits", () => {
  it("groups by class in a fixed order, then by person, then by role", () => {
    const groups = groupCredits([
      credit({
        discogs_artist_id: 1,
        name: "Producer P",
        role: "Producer",
        role_class: "production",
      }),
      credit({ discogs_artist_id: 2, name: "Airto", role: "Congas", track_position: "A1" }),
      credit({ discogs_artist_id: 2, name: "Airto", role: "Congas", track_position: "B2" }),
      credit({ discogs_artist_id: 2, name: "Airto", role: "Congas", track_position: "A1" }),
      credit({ discogs_artist_id: 2, name: "Airto", role: "Percussion", tracks: "A1 to A3, B1" }),
      credit({ name: "Singer", role: "Vocals", role_detail: "Backing", role_class: "vocal" }),
      credit({ name: "singer", role: "Vocals", role_detail: "Lead", role_class: "vocal" }),
    ]);
    expect(groups.map((g) => g.class)).toEqual(["instrument", "vocal", "production"]);
    expect(groups[0].people).toEqual([
      {
        name: "Airto",
        credited_as: "Airto",
        discogs_artist_id: 2,
        artist: null,
        roles: [
          { role: "Congas", detail: null, tracks: ["A1", "B2"] },
          { role: "Percussion", detail: null, tracks: ["A1 to A3", "B1"] },
        ],
      },
    ]);
    // Same name without an id is one person; two details are two roles.
    expect(groups[1].people).toHaveLength(1);
    expect(groups[1].people[0].roles.map((r) => r.detail)).toEqual(["Backing", "Lead"]);
  });

  it("makes a role whole-record once any of its credits covers the record", () => {
    const [group] = groupCredits([
      credit({ discogs_artist_id: 3, role: "Guitar", track_position: "A1" }),
      credit({ discogs_artist_id: 3, role: "Guitar" }),
      credit({ discogs_artist_id: 3, role: "Guitar", track_position: "B1" }),
    ]);
    expect(group.people[0].roles[0].tracks).toBeNull();
  });

  it("links a credit only to a reconciled artist", () => {
    const groups = groupCredits(
      [
        credit({ discogs_artist_id: 9, name: "Linked" }),
        credit({ discogs_artist_id: 10, name: "Not linked" }),
      ],
      new Map([[9, { slug: "linked", name: "Linked" }]]),
    );
    expect(groups[0].people.map((p) => p.artist)).toEqual([
      { slug: "linked", name: "Linked" },
      null,
    ]);
  });

  it("is empty for no credits", () => {
    expect(groupCredits([])).toEqual([]);
  });
});

describe("renderNoteSegments", () => {
  const segments: NoteSegment[] = [
    { kind: "text", text: "By " },
    { kind: "artist", discogs_id: 9, text: null },
    { kind: "artist", discogs_id: 10, text: null },
    { kind: "artist", discogs_id: 11, text: "Named" },
    { kind: "artist", discogs_id: null, text: "No id" },
    { kind: "label", discogs_id: 4, text: null },
    { kind: "label", discogs_id: null, text: "Capitol" },
    { kind: "release", discogs_id: 100, text: null },
    { kind: "release", discogs_id: 101, text: null },
    { kind: "master", discogs_id: 7, text: null },
    { kind: "url", text: "site", url: "https://example.com/" },
  ];

  it("links what the library has internally and the rest to Discogs", () => {
    const out = renderNoteSegments(segments, {
      friendId: 6,
      artists: new Map([[9, { slug: "airto", name: "Airto Moreira" }]]),
      releases: new Map([[100, "Abraxas"]]),
    });
    expect(out).toEqual([
      { kind: "text", text: "By ", href: null, internal: false },
      { kind: "artist", text: "Airto Moreira", href: "/artists/airto", internal: true },
      {
        kind: "artist",
        text: "artist 10",
        href: "https://www.discogs.com/artist/10",
        internal: false,
      },
      { kind: "artist", text: "Named", href: null, internal: false },
      { kind: "artist", text: "No id", href: null, internal: false },
      { kind: "label", text: "label 4", href: "https://www.discogs.com/label/4", internal: false },
      { kind: "label", text: "Capitol", href: null, internal: false },
      { kind: "release", text: "Abraxas", href: "/albums/100?friend_id=6", internal: true },
      {
        kind: "release",
        text: "release 101",
        href: "https://www.discogs.com/release/101",
        internal: false,
      },
      {
        kind: "master",
        text: "master 7",
        href: "https://www.discogs.com/master/7",
        internal: false,
      },
      { kind: "url", text: "site", href: "https://example.com/", internal: false },
    ]);
  });

  it("lists the ids worth looking up", () => {
    expect(referencedArtistIds([credit({ discogs_artist_id: 9 }), credit({})], segments)).toEqual([
      9, 10, 11,
    ]);
    expect(referencedReleaseIds(segments)).toEqual([100, 101]);
  });
});
