import {
  notificationPreferencesResponseSchema,
  notificationPreferencesUpdateSchema,
  notificationStatusResponseSchema,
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
  {
    operationId: "getNotificationStatus",
    method: "get",
    path: "/api/notifications/status",
    summary:
      "Banner delivery state: push on or off, provider token health, counts, latest errors (owner only)",
    tags: ["Notifications"],
    successSchema: notificationStatusResponseSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      responses: {
        "200": {
          description:
            "Delivery state. `client` is the provider token's health in the answering process; `recent` carries Apple's reason in `last_error`. No device tokens",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/NotificationStatusResponse" },
            },
          },
        },
        "403": errorResponse("Owner profile required"),
        "500": errorResponse("Server error"),
      },
    },
  },
  {
    operationId: "getNotificationPreferences",
    method: "get",
    path: "/api/notifications/preferences",
    summary: "Which banner categories the calling profile receives",
    tags: ["Notifications"],
    successSchema: notificationPreferencesResponseSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      responses: {
        "200": {
          description:
            "Every configurable category with its label, description and whether it is on. A category the profile never chose follows its default. `push.available` is true only when this server has APNs configured, so a client can skip the permission prompt when it is false",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/NotificationPreferencesResponse" },
            },
          },
        },
        "401": errorResponse("Profile required"),
        "500": errorResponse("Server error"),
      },
    },
  },
  {
    operationId: "updateNotificationPreferences",
    method: "put",
    path: "/api/notifications/preferences",
    summary: "Switch banner categories on or off for the calling profile",
    tags: ["Notifications"],
    bodySchema: notificationPreferencesUpdateSchema,
    successSchema: notificationPreferencesResponseSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/NotificationPreferencesUpdate" },
          },
        },
      },
      responses: {
        "200": {
          description: "The full list after the change",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/NotificationPreferencesResponse" },
            },
          },
        },
        "400": errorResponse("Invalid body, or a category that can't be switched"),
        "401": errorResponse("Profile required"),
        "500": errorResponse("Server error"),
      },
    },
  },
];
