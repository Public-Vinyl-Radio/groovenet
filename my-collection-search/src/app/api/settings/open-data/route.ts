import { NextResponse } from "next/server";
import { openDataSettingsSchema, openDataSettingsUpdateSchema } from "@groovenet/contracts";
import { profileHandler } from "@/server/auth/profileRoutes";
import { OPEN_DATA_SITES } from "@/lib/openData/matching";
import { artistOpenDataRepository } from "@/server/repositories/artistOpenDataRepository";

const body = (enabled: boolean) =>
  openDataSettingsSchema.parse({ enabled, sites: OPEN_DATA_SITES.map((site) => ({ ...site })) });

/** Whether this install may contact open-data sites (#1333), and which ones. Off by default. */
export async function GET() {
  try {
    return NextResponse.json(body(await artistOpenDataRepository.isEnabled()));
  } catch (error) {
    console.error("Failed to load open data settings:", error);
    return NextResponse.json({ error: "Failed to load open data settings" }, { status: 500 });
  }
}

/** Owner only, like the other household-wide integrations. */
export const PUT = profileHandler(async (req) => {
  const { enabled } = openDataSettingsUpdateSchema.parse(await req.json());
  return NextResponse.json(body(await artistOpenDataRepository.setEnabled(enabled)));
}, true);
