import {
  notificationTestRequestSchema,
  notificationTestResponseSchema,
} from "@groovenet/contracts";
import { z } from "zod";
import type { ApiContractRoute } from "./routes";

// Banner notifications (#1577). The components come from `notificationJsonSchemas`.

const errorResponse = (description: string) => ({
  description,
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: { error: { type: "string" } },
        required: ["error"],
      },
    },
  },
});

export const notificationContracts: ApiContractRoute[] = [
  {
    operationId: "sendTestNotification",
    method: "post",
    path: "/api/notifications/test",
    summary: "Queue a test banner for the calling profile's devices (owner only)",
    tags: ["Notifications"],
    bodySchema: notificationTestRequestSchema,
    successSchema: notificationTestResponseSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      requestBody: {
        required: false,
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/NotificationTestRequest" },
          },
        },
      },
      responses: {
        "202": {
          description:
            "Queued. `targets` is how many devices the profile has registered; `delivery` is off when this server has no APNs key",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/NotificationTestResponse" },
            },
          },
        },
        "400": errorResponse("Invalid title or body"),
        "403": errorResponse("Owner profile required"),
        "500": errorResponse("Server error"),
      },
    },
  },
];
