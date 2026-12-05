import { NextRequest, NextResponse } from "next/server";
import {
  recordCareItemReplaceBodySchema,
  recordCareStackItemParamsSchema,
  recordCareStackReplaceResponseSchema,
} from "@/api-contract/schemas";
import { analytics } from "@/lib/analytics/server";
import { recordCareSessionService } from "@/server/services/recordCareSessionService";
import {
  errorMessage,
  getRecordCareSessionErrorStatus,
} from "../../../../../recordCareSessionErrorStatus";

type RouteContext = { params: Promise<{ id: string; itemId: string }> };

/**
 * Take one record out of an open stack, as already done (care logged, with an
 * estimated date if it is one) or skipped, and fill its slot from the queue.
 * Repeating it changes nothing.
 */
export async function POST(request: NextRequest, { params }: RouteContext) {
  try {
    const parsedParams = recordCareStackItemParamsSchema.safeParse(await params);
    if (!parsedParams.success) {
      return NextResponse.json(
        { error: "Invalid stack item id", details: parsedParams.error.flatten() },
        { status: 400 },
      );
    }
    const parsedBody = recordCareItemReplaceBodySchema.safeParse(await request.json());
    if (!parsedBody.success) {
      return NextResponse.json(
        { error: "Invalid replace payload", details: parsedBody.error.flatten() },
        { status: 400 },
      );
    }

    const result = await recordCareSessionService.replaceItems({
      ...parsedBody.data,
      stack_id: parsedParams.data.id,
      item_ids: [parsedParams.data.itemId],
    });
    if (!result) {
      return NextResponse.json({ error: "Care stack not found" }, { status: 404 });
    }
    analytics.track(
      "record_care_stack_item_replaced",
      {
        stack_no: result.stack.stack_no,
        reason: parsedBody.data.reason,
        precision: parsedBody.data.occurred_at_precision ?? "exact",
        replaced: result.replacements.length,
      },
      { request },
    );
    return NextResponse.json(recordCareStackReplaceResponseSchema.parse(result));
  } catch (error) {
    const message = errorMessage(error, "Failed to replace the record");
    console.error("Error replacing a stack item:", error);
    return NextResponse.json(
      { error: message },
      { status: getRecordCareSessionErrorStatus(message) },
    );
  }
}
