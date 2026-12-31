import { NextResponse } from "next/server";
import { providerIdSchema, providerSettingsPutBodySchema } from "@groovenet/contracts";
import { providerSettingsService } from "@/server/services/providerSettingsService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noSchema = () =>
  NextResponse.json({ error: "This provider has no settings" }, { status: 404 });

/**
 * A provider's settings form for one library (#1724): the schema from its manifest, the
 * values (defaults filled in) and which secret files are uploaded. Never the files' content.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!providerIdSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid provider id" }, { status: 400 });
  }
  const friendId = Number(new URL(req.url).searchParams.get("friend_id"));
  if (!Number.isInteger(friendId) || friendId <= 0) {
    return NextResponse.json({ error: "friend_id must be a positive integer" }, { status: 400 });
  }
  try {
    const settings = await providerSettingsService.describe(id, friendId);
    return settings ? NextResponse.json(settings) : noSchema();
  } catch (error) {
    console.error("Failed to read provider settings:", error);
    return NextResponse.json({ error: "Failed to read provider settings" }, { status: 500 });
  }
}

/** Save values for one library. Fields outside the schema are dropped, bad values reset to the default. */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!providerIdSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid provider id" }, { status: 400 });
  }
  const parsed = providerSettingsPutBodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid provider settings" }, { status: 400 });
  }
  try {
    const saved = await providerSettingsService.save(id, parsed.data.friend_id, parsed.data.values);
    if (!saved) return noSchema();
    return NextResponse.json(await providerSettingsService.describe(id, parsed.data.friend_id));
  } catch (error) {
    console.error("Failed to save provider settings:", error);
    return NextResponse.json({ error: "Failed to save provider settings" }, { status: 500 });
  }
}
