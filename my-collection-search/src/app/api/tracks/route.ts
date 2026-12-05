import { NextResponse } from "next/server";
import { applyTrackUpdate } from "@/server/services/trackUpdateService";

export async function PATCH(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const outcome = await applyTrackUpdate(raw, req);
  return NextResponse.json(outcome.body, { status: outcome.status });
}
