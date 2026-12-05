/**
 * Helpers for the YouTube search route: the album carried in an auto-generated
 * "Topic" upload's description, and ISO 8601 durations from `videos.list`.
 */

/**
 * Topic uploads open with `Provided to YouTube by <label>`, then
 * `<title> · <artist>`, then the album, then `℗ <year> <owner>`. The album is
 * the last piece before the ℗ line, whether the search snippet kept the line
 * breaks or flattened them into `·`-separated text.
 */
export function parseTopicAlbum(description: string | null | undefined): string | undefined {
  if (!description || !/^\s*Provided to YouTube by/i.test(description)) return undefined;
  const mark = description.indexOf("℗");
  if (mark < 0) return undefined;
  const pieces = description
    .slice(0, mark)
    .split(/\s*·\s*|\s*\n+\s*/)
    .map((piece) => piece.trim())
    .filter(Boolean);
  // Label line, title and artist: with fewer pieces there is no album.
  return pieces.length >= 3 ? pieces[pieces.length - 1] : undefined;
}

/** `PT4M13S` → 253; undefined for a missing, malformed or zero (live) duration. */
export function parseIsoDuration(value: string | null | undefined): number | undefined {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value ?? "");
  if (!match) return undefined;
  const [days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
  const total = days * 86400 + hours * 3600 + minutes * 60 + seconds;
  return total > 0 ? total : undefined;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/** The Data API escapes HTML in snippet text (`&amp;`, `&#39;`); undo it for display. */
export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (_, dec, hex, name) =>
    name
      ? ENTITIES[name.toLowerCase()]
      : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16)),
  );
}

/** The video id of a watch, short or embed URL, or undefined for anything else. */
export function youtubeVideoId(url: string | null | undefined): string | undefined {
  const match =
    /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/)|youtu\.be\/)([\w-]{11})/.exec(
      url ?? "",
    );
  return match?.[1];
}

/** YouTube's static thumbnail for a video, so no API call is needed to show one. */
export function youtubeThumbnail(url: string | null | undefined): string | undefined {
  const id = youtubeVideoId(url);
  return id ? `https://i.ytimg.com/vi/${id}/default.jpg` : undefined;
}
