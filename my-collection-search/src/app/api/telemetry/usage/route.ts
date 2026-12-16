import { NextResponse } from "next/server";
import { usageIngestBodySchema, usageQuerySchema } from "@groovenet/contracts";
import { ingestUsage, readUsage } from "@/server/services/apiUsageService";

export const dynamic = "force-dynamic";

/**
 * Usage totals for the in-app card, the CLI and Grafana-style reads (#1519).
 * Hourly rows older than 90 days are served from the compacted daily rows.
 */
export async function GET(req: Request) {
  const parsed = usageQuerySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid query", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const { from, to } = parsed.data;
  if (from && to && new Date(from) >= new Date(to)) {
    return NextResponse.json({ error: "`from` must be before `to`" }, { status: 400 });
  }
  try {
    return NextResponse.json(await readUsage(parsed.data));
  } catch (error) {
    console.error("[GET /api/telemetry/usage]", error);
    return NextResponse.json({ error: "Failed to read usage" }, { status: 500 });
  }
}

/**
 * A batch of counters from a worker (#1520). Like the other worker callbacks it
 * is open on the internal network; the upsert adds to the hourly rows, so a
 * retried batch is the only way to double-count, and workers send each once.
 */
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const parsed = usageIngestBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid usage batch", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  try {
    return NextResponse.json({ accepted: await ingestUsage(parsed.data.buckets) });
  } catch (error) {
    console.error("[POST /api/telemetry/usage]", error);
    return NextResponse.json({ error: "Failed to store usage" }, { status: 500 });
  }
}
