import { parseNotes, notesPlainText } from "./releaseFacts";

/** Also guard by name: a legacy placeholder need not have its flag set. */
export function isArtistPlaceholder(artist: { name: string; is_placeholder?: boolean }): boolean {
  return artist.is_placeholder === true || /^(various|unknown artist)$/i.test(artist.name.trim());
}
export type DiscogsArtistPayload = {
  id?: number;
  name?: string;
  profile?: string;
  images?: { type?: string; uri?: string; uri150?: string }[];
  urls?: string[];
  namevariations?: string[];
  members?: { id?: number; name?: string }[];
  groups?: { id?: number; name?: string }[];
};
export function parseArtistProfile(payload: DiscogsArtistPayload) {
  const segments = parseNotes(payload.profile, {
    artists: [...(payload.members ?? []), ...(payload.groups ?? [])],
  });
  const images = Array.isArray(payload.images) ? payload.images : [];
  const usable = images.filter(
    (image) =>
      image && typeof image.uri === "string" && /^https:\/\/i\.discogs\.com\//i.test(image.uri),
  );
  const image =
    usable.find((image) => image.type === "primary") ??
    usable.find((image) => image.type === "secondary");
  return { bio: notesPlainText(segments), segments, image: image?.uri ?? null };
}
