/**
 * Shapes stored album facts for the reader (#1331): credits grouped by role
 * class and by person ("who played what"), and notes with their references
 * resolved to app links where the library has the artist or the release.
 * Pure: the service loads the rows and the lookups.
 */
import type { AlbumCreditGroup, AlbumCreditPerson, AlbumNoteSegment } from "@groovenet/contracts";
import { ROLE_CLASSES, type RoleClass } from "@/lib/discogs/credits";
import { fallbackSegmentText, type NoteSegment } from "@/lib/discogs/releaseFacts";

export type CreditInput = {
  discogs_artist_id: number | null;
  name: string;
  credited_as: string;
  role: string;
  role_detail: string | null;
  role_class: RoleClass;
  tracks: string | null;
  track_position: string | null;
};

export type ArtistLinkInfo = { slug: string; name: string };

/** A credit's tracks: its track's position, or a release credit's list split on commas. */
function creditTracks(c: CreditInput): string[] | null {
  if (c.track_position) return [c.track_position];
  const parts = (c.tracks ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  return parts.length ? parts : null;
}

/**
 * Group credits by class, then by person within the class (in the order the
 * release first credits them), then by role. A role's tracks are the union of
 * its credits' tracks; a release-wide credit (no tracks) makes it the whole
 * record. Track-level credits are what make "Congas on A2" possible.
 */
export function groupCredits(
  credits: CreditInput[],
  artists: Map<number, ArtistLinkInfo> = new Map(),
): AlbumCreditGroup[] {
  const groups: AlbumCreditGroup[] = [];
  for (const klass of ROLE_CLASSES) {
    const people = new Map<string, AlbumCreditPerson>();
    for (const c of credits) {
      if (c.role_class !== klass) continue;
      const key = c.discogs_artist_id
        ? `id:${c.discogs_artist_id}`
        : `name:${c.name.toLowerCase()}`;
      let person = people.get(key);
      if (!person) {
        const artist = c.discogs_artist_id ? (artists.get(c.discogs_artist_id) ?? null) : null;
        person = {
          name: c.name,
          credited_as: c.credited_as,
          discogs_artist_id: c.discogs_artist_id,
          artist: artist ? { slug: artist.slug, name: artist.name } : null,
          roles: [],
        };
        people.set(key, person);
      }
      const tracks = creditTracks(c);
      const existing = person.roles.find((r) => r.role === c.role && r.detail === c.role_detail);
      if (!existing) {
        person.roles.push({ role: c.role, detail: c.role_detail, tracks });
      } else if (existing.tracks !== null) {
        if (!tracks) existing.tracks = null;
        else for (const t of tracks) if (!existing.tracks.includes(t)) existing.tracks.push(t);
      }
    }
    if (people.size > 0) groups.push({ class: klass, people: [...people.values()] });
  }
  return groups;
}

const DISCOGS = "https://www.discogs.com";

/**
 * Notes segments for the reader. An artist the library has links to its page;
 * a release the library holds links to the album; any other reference links to
 * Discogs; `url` segments keep their own (already http(s)-only) link. Text the
 * release could not name falls back to the library's name for the artist, else
 * a plain word ("release 18302275").
 */
export function renderNoteSegments(
  segments: NoteSegment[],
  {
    friendId,
    artists = new Map(),
    releases = new Map(),
  }: {
    friendId: number;
    artists?: Map<number, ArtistLinkInfo>;
    releases?: Map<number, string>;
  },
): AlbumNoteSegment[] {
  return segments.map((s): AlbumNoteSegment => {
    switch (s.kind) {
      case "text":
        return { kind: "text", text: s.text, href: null, internal: false };
      case "url":
        return { kind: "url", text: s.text, href: s.url, internal: false };
      case "artist": {
        const artist = s.discogs_id ? artists.get(s.discogs_id) : undefined;
        const text = s.text ?? artist?.name ?? fallbackSegmentText("artist", s.discogs_id);
        if (artist)
          return { kind: "artist", text, href: `/artists/${artist.slug}`, internal: true };
        // Named but unknown here: plain text, as the notes read on Discogs.
        if (s.text || !s.discogs_id) return { kind: "artist", text, href: null, internal: false };
        return { kind: "artist", text, href: `${DISCOGS}/artist/${s.discogs_id}`, internal: false };
      }
      case "label": {
        const text = s.text ?? fallbackSegmentText("label", s.discogs_id);
        const href = s.discogs_id ? `${DISCOGS}/label/${s.discogs_id}` : null;
        return { kind: "label", text, href, internal: false };
      }
      case "release": {
        const title = releases.get(s.discogs_id);
        if (title !== undefined) {
          return {
            kind: "release",
            text: s.text ?? title,
            href: `/albums/${s.discogs_id}?friend_id=${friendId}`,
            internal: true,
          };
        }
        return {
          kind: "release",
          text: s.text ?? fallbackSegmentText("release", s.discogs_id),
          href: `${DISCOGS}/release/${s.discogs_id}`,
          internal: false,
        };
      }
      case "master":
        return {
          kind: "master",
          text: s.text ?? fallbackSegmentText("master", s.discogs_id),
          href: `${DISCOGS}/master/${s.discogs_id}`,
          internal: false,
        };
    }
  });
}

/** Every Discogs artist id the credits and notes mention, once each. */
export function referencedArtistIds(credits: CreditInput[], segments: NoteSegment[]): number[] {
  const ids = new Set<number>();
  for (const c of credits) if (c.discogs_artist_id) ids.add(c.discogs_artist_id);
  for (const s of segments) if (s.kind === "artist" && s.discogs_id) ids.add(s.discogs_id);
  return [...ids];
}

export function referencedReleaseIds(segments: NoteSegment[]): number[] {
  return [...new Set(segments.flatMap((s) => (s.kind === "release" ? [s.discogs_id] : [])))];
}
