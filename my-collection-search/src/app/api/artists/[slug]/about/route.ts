import { NextResponse } from "next/server";
import { artistBioUpdateSchema } from "@groovenet/contracts";
import {
  requireProfileArtist,
  getArtistAbout,
  ArtistProfileError,
} from "@/server/services/artistProfileService";
import { artistProfileRepository } from "@/server/repositories/artistProfileRepository";

export async function PATCH(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const parsed = artistBioUpdateSchema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "Invalid bio" }, { status: 400 });
    const artist = await requireProfileArtist((await params).slug);
    await artistProfileRepository.saveBio(artist.id, parsed.data.bio);
    return NextResponse.json(await getArtistAbout(artist.id, artist.discogs_artist_id));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to edit bio" },
      {
        status:
          error instanceof ArtistProfileError
            ? error.status
            : error instanceof SyntaxError
              ? 400
              : 500,
      },
    );
  }
}
