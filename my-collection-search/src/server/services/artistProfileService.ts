import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import sharp from "sharp";
import type { ArtistAbout } from "@groovenet/contracts";
import { artistRepository } from "@/server/repositories/artistRepository";
import { artistProfileRepository } from "@/server/repositories/artistProfileRepository";
import { albumFactsRepository } from "@/server/repositories/albumFactsRepository";
import { isArtistPlaceholder, parseArtistProfile } from "@/lib/discogs/artistProfile";
import { referencedArtistIds, renderNoteSegments } from "@/lib/discogs/albumAbout";

export class ArtistProfileError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export async function requireProfileArtist(slug: string) {
  const artist = await artistRepository.findBySlug(slug.trim().toLowerCase());
  if (!artist) throw new ArtistProfileError("Artist not found", 404);
  if (isArtistPlaceholder(artist))
    throw new ArtistProfileError("Placeholder artists have no profile", 400);
  return artist;
}
export async function getArtistAbout(
  id: number,
  discogsId: string | null,
  friendId?: number,
): Promise<ArtistAbout | null> {
  const row = await artistProfileRepository.get(id);
  if (!row) return null;
  const segments =
    row.bio_source === "manual"
      ? row.bio
        ? [{ kind: "text" as const, text: row.bio }]
        : []
      : parseArtistProfile(row.discogs_payload ?? {}).segments;
  const linked =
    friendId === undefined
      ? []
      : await albumFactsRepository.linkedArtists(referencedArtistIds([], segments), friendId);
  const rendered = renderNoteSegments(segments, {
    friendId: friendId ?? 0,
    artists: new Map(
      linked.map((a) => [Number(a.discogs_artist_id), { name: a.name, slug: a.slug }]),
    ),
  });
  return {
    bio:
      rendered
        .map((s) => s.text)
        .join("")
        .trim() || null,
    bio_segments: rendered,
    bio_source: row.bio_source,
    image_url: row.image_url,
    image_source: row.image_source,
    discogs_url: discogsId ? `https://www.discogs.com/artist/${discogsId}` : null,
    fetched_at: row.fetched_at?.toISOString() ?? null,
  };
}
/** Artist-prefixed content-addressed files share the covers volume and restic policy. */
export async function storeArtistImage(bytes: Buffer): Promise<string> {
  if (bytes.length > 5 * 1024 * 1024) throw new ArtistProfileError("Image exceeds 5MB", 400);
  let data: Buffer;
  try {
    data = await sharp(bytes, { limitInputPixels: 40000000 })
      .rotate()
      .resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 90 })
      .toBuffer();
  } catch {
    throw new ArtistProfileError("Image must be a readable JPEG, PNG or WebP", 400);
  }
  const name = `artist_${crypto.createHash("sha256").update(data).digest("hex")}.jpg`;
  const dir = path.join(process.cwd(), "public/uploads/album-covers");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, name), data);
  return `/uploads/album-covers/${name}`;
}
export async function uploadArtistImage(slug: string, file: File) {
  const artist = await requireProfileArtist(slug);
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new ArtistProfileError("Only JPEG, PNG and WebP allowed", 400);
  if (file.size > 5 * 1024 * 1024) throw new ArtistProfileError("Image exceeds 5MB", 400);
  const url = await storeArtistImage(Buffer.from(await file.arrayBuffer()));
  await artistProfileRepository.saveImage(artist.id, url);
  return getArtistAbout(artist.id, artist.discogs_artist_id);
}
