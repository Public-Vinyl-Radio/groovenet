import { NextResponse } from "next/server";
import { uploadArtistImage, ArtistProfileError } from "@/server/services/artistProfileService";
export const runtime = "nodejs";
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File))
      return NextResponse.json({ error: "Image file required" }, { status: 400 });
    return NextResponse.json(await uploadArtistImage((await params).slug, file));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to upload image" },
      { status: error instanceof ArtistProfileError ? error.status : 500 },
    );
  }
}
