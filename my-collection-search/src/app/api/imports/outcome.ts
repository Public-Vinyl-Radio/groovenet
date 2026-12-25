import { NextResponse } from "next/server";

/** An import service result as a response: the value, or its status and error. */
export function serviceOutcome<T>(
  outcome: { ok: true; value: T } | { ok: false; status: number; error: string },
) {
  return outcome.ok
    ? NextResponse.json(outcome.value)
    : NextResponse.json({ error: outcome.error }, { status: outcome.status });
}
