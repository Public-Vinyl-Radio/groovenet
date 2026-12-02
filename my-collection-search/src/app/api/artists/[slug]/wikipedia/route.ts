import { NextResponse } from "next/server";
import { artistWikipediaUpdateSchema } from "@groovenet/contracts";
import {
  setArtistWikipediaHidden,
  ArtistProfileError,
} from "@/server/services/artistProfileService";

/** Hide or show the artist's Wikipedia summary; a hidden one stays hidden across re-fetches. */
export async function PATCH(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const parsed = artistWikipediaUpdateSchema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    return NextResponse.json(
      await setArtistWikipediaHidden((await params).slug, parsed.data.hidden),
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to update Wikipedia summary" },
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
