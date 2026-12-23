import { z } from "zod";
import { playerIdSchema } from "@groovenet/contracts";
import type { ApiContractRoute } from "./routes";

/**
 * Lock-screen push tokens from the iOS app (#1550). `start` is the app's
 * push-to-start token; `session` is one lock-screen session's update token,
 * and names its player and session.
 */
const kind = z.enum(["start", "session"]);
const pushToken = z
  .string()
  .regex(/^[0-9a-fA-F]{16,400}$/, "A hex APNs token")
  .transform((token) => token.toLowerCase());
const environment = z.enum(["sandbox", "production"]).meta({
  description:
    "The APNs environment this token belongs to: sandbox for an Xcode build, production for TestFlight or the App Store. Omitted by older builds; the server then uses APNS_ENV.",
});
const serverUrl = z
  .url({ protocol: /^https?$/ })
  .max(2048)
  .meta({ description: "The server address the iPhone was paired with" });

export const registerNowPlayingTokenSchema = z
  .object({
    kind,
    token: pushToken,
    player_id: playerIdSchema.optional(),
    session_id: z.string().min(1).max(200).optional(),
    server_url: serverUrl.optional(),
    environment: environment.optional(),
  })
  .strict()
  .refine((body) => body.kind === "start" || (body.player_id && body.session_id), {
    message: "A session token needs player_id and session_id",
  });

export const deleteNowPlayingTokensSchema = z
  .object({
    token: pushToken.optional(),
    kind: kind.optional(),
    player_id: playerIdSchema.optional(),
  })
  .strict();

/**
 * Banner (alert) tokens from the iOS app (#1577): the device token
 * `registerForRemoteNotifications` gave, kept per paired device and profile.
 * Separate from the lock-screen tokens above.
 */
export const registerAlertTokenSchema = z
  .object({ token: pushToken, environment: environment.optional() })
  .strict();
export const deleteAlertTokensSchema = z.object({ token: pushToken.optional() }).strict();

const errorSchema = z.object({ error: z.string() });
const jsonSchema = (schema: z.ZodTypeAny) =>
  z.toJSONSchema(schema, { target: "openapi-3.0", io: "input" });

const registered = z.object({ registered: z.literal(true), changed: z.boolean() });
const deleted = z.object({ deleted: z.number().int().nonnegative() });

export const pushTokenContracts: ApiContractRoute[] = [
  {
    operationId: "registerNowPlayingPushToken",
    method: "post",
    path: "/api/push/now-playing-tokens",
    summary: "Register a lock-screen push token for this paired iPhone",
    tags: ["Players"],
    bodySchema: registerNowPlayingTokenSchema,
    successSchema: registered,
    errorSchema,
    openapi: {
      requestBody: {
        required: true,
        content: { "application/json": { schema: jsonSchema(registerNowPlayingTokenSchema) } },
      },
      responses: {
        "200": {
          description: "Stored; `changed` is false when it was already stored exactly so",
          content: { "application/json": { schema: jsonSchema(registered) } },
        },
        "400": { description: "Invalid body" },
        "401": { description: "A household token is required" },
        "403": { description: "Ingest tokens cannot register push tokens" },
      },
    },
  },
  {
    operationId: "deleteNowPlayingPushTokens",
    method: "delete",
    path: "/api/push/now-playing-tokens",
    summary: "Delete this paired iPhone's lock-screen push tokens (all, or those matching)",
    tags: ["Players"],
    bodySchema: deleteNowPlayingTokensSchema,
    successSchema: deleted,
    errorSchema,
    openapi: {
      requestBody: {
        required: false,
        content: { "application/json": { schema: jsonSchema(deleteNowPlayingTokensSchema) } },
      },
      responses: {
        "200": {
          description: "How many tokens went",
          content: { "application/json": { schema: jsonSchema(deleted) } },
        },
        "400": { description: "Invalid body" },
        "401": { description: "A household token is required" },
        "403": { description: "Ingest tokens cannot delete push tokens" },
      },
    },
  },
  {
    operationId: "registerAlertPushToken",
    method: "post",
    path: "/api/push/alert-tokens",
    summary: "Register this paired iPhone's banner notification token for its profile",
    tags: ["Notifications"],
    bodySchema: registerAlertTokenSchema,
    successSchema: registered,
    errorSchema,
    openapi: {
      requestBody: {
        required: true,
        content: { "application/json": { schema: jsonSchema(registerAlertTokenSchema) } },
      },
      responses: {
        "200": {
          description: "Stored; `changed` is false when it was already stored exactly so",
          content: { "application/json": { schema: jsonSchema(registered) } },
        },
        "400": { description: "Invalid body" },
        "401": { description: "A household token is required" },
        "403": { description: "Ingest tokens cannot register push tokens" },
      },
    },
  },
  {
    operationId: "deleteAlertPushTokens",
    method: "delete",
    path: "/api/push/alert-tokens",
    summary: "Delete this paired iPhone's banner notification tokens (all, or the one given)",
    tags: ["Notifications"],
    bodySchema: deleteAlertTokensSchema,
    successSchema: deleted,
    errorSchema,
    openapi: {
      requestBody: {
        required: false,
        content: { "application/json": { schema: jsonSchema(deleteAlertTokensSchema) } },
      },
      responses: {
        "200": {
          description: "How many tokens went",
          content: { "application/json": { schema: jsonSchema(deleted) } },
        },
        "400": { description: "Invalid body" },
        "401": { description: "A household token is required" },
        "403": { description: "Ingest tokens cannot delete push tokens" },
      },
    },
  },
];
