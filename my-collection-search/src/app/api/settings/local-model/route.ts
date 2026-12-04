import { NextResponse } from "next/server";
import { localModelSettingsSchema, localModelSettingsUpdateSchema } from "@groovenet/contracts";
import { profileHandler } from "@/server/auth/profileRoutes";
import { albumExtractedFactsService } from "@/server/services/albumExtractedFactsService";

/**
 * Whether this install may send album text to its local model (#1334), which
 * model, and why it can't when it can't (no OLLAMA_URL, or not a local address).
 * Off by default.
 */
export async function GET() {
  try {
    return NextResponse.json(
      localModelSettingsSchema.parse(await albumExtractedFactsService.settings()),
    );
  } catch (error) {
    console.error("Failed to load local model settings:", error);
    return NextResponse.json({ error: "Failed to load local model settings" }, { status: 500 });
  }
}

/** Owner only, like the other household-wide integrations. */
export const PUT = profileHandler(async (req) => {
  const { enabled } = localModelSettingsUpdateSchema.parse(await req.json());
  return NextResponse.json(
    localModelSettingsSchema.parse(await albumExtractedFactsService.setEnabled(enabled)),
  );
}, true);
