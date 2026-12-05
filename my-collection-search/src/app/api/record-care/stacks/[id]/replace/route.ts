import { NextRequest, NextResponse } from "next/server";
import {
  recordCareSessionParamsSchema,
  recordCareStackReplaceBodySchema,
  recordCareStackReplaceResponseSchema,
} from "@/api-contract/schemas";
import { analytics } from "@/lib/analytics/server";
import { recordCareSessionService } from "@/server/services/recordCareSessionService";
import {
  errorMessage,
  getRecordCareSessionErrorStatus,
} from "../../../recordCareSessionErrorStatus";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Take several records out of an open stack at once: the bulk "Already done",
 * with one date for all of them, or a bulk skip. Slots are refilled from the
 * queue, and repeating it changes nothing.
 */
export async function POST(request: NextRequest, { params }: RouteContext) {
  try {
    const parsedParams = recordCareSessionParamsSchema.safeParse(await params);
    if (!parsedParams.success) {
      return NextResponse.json(
        { error: "Invalid stack id", details: parsedParams.error.flatten() },
        { status: 400 },
      );
    }
    const parsedBody = recordCareStackReplaceBodySchema.safeParse(await request.json());
    if (!parsedBody.success) {
      return NextResponse.json(
        { error: "Invalid replace payload", details: parsedBody.error.flatten() },
        { status: 400 },
      );
    }

    const result = await recordCareSessionService.replaceItems({
      ...parsedBody.data,
      stack_id: parsedParams.data.id,
    });
    if (!result) {
      return NextResponse.json({ error: "Care stack not found" }, { status: 404 });
    }
    analytics.track(
      "record_care_stack_items_replaced",
      {
        stack_no: result.stack.stack_no,
        reason: parsedBody.data.reason,
        precision: parsedBody.data.occurred_at_precision ?? "exact",
        removed: parsedBody.data.item_ids.length,
        replaced: result.replacements.length,
      },
      { request },
    );
    return NextResponse.json(recordCareStackReplaceResponseSchema.parse(result));
  } catch (error) {
    const message = errorMessage(error, "Failed to replace the records");
    console.error("Error replacing stack items:", error);
    return NextResponse.json(
      { error: message },
      { status: getRecordCareSessionErrorStatus(message) },
    );
  }
}
