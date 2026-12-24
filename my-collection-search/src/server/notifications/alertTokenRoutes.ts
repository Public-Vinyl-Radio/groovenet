import { deleteAlertTokensSchema, registerAlertTokenSchema } from "@/api-contract/pushTokens";
import { householdDeviceRoute, noStoreJson, readJson } from "@/server/push/householdDevice";
import { notificationRepository } from "@/server/repositories/notificationRepository";

/**
 * Banner notification tokens from a paired iPhone (#1577). The household token
 * (#1538) is the device, and its profile owns the target. Registering is an
 * idempotent upsert; storing a token never sends a push. Tokens are never
 * logged or echoed.
 */
const handle = householdDeviceRoute("notifications");

export const registerAlertToken = handle(async (req, { tokenId, userId }) => {
  const body = registerAlertTokenSchema.parse(await readJson(req, false));
  const { changed } = await notificationRepository.registerTarget({
    apiTokenId: tokenId,
    userId,
    channel: "apns",
    address: body.token,
    environment: body.environment ?? null,
  });
  return noStoreJson({ registered: true, changed });
});

export const deleteAlertTokens = handle(async (req, { tokenId }) => {
  const body = deleteAlertTokensSchema.parse(await readJson(req, true));
  const deleted = await notificationRepository.removeTargets(tokenId, body.token);
  return noStoreJson({ deleted });
});
