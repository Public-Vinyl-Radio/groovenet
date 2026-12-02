import { NextResponse } from "next/server";
import { artistImageChoiceUpdateSchema } from "@groovenet/contracts";
import { chooseArtistImage, ArtistProfileError } from "@/server/services/artistProfileService";

/** Pick the artist image to show: Discogs, Commons, manual, none, or null for the default order. */
export async function PUT(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const parsed = artistImageChoiceUpdateSchema.safeParse(await req.json());
    if (!parsed.success)
      return NextResponse.json({ error: "Invalid image choice" }, { status: 400 });
    return NextResponse.json(await chooseArtistImage((await params).slug, parsed.data.choice));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to choose image" },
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
