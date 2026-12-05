import { z } from "zod";

/**
 * Album ownership (#1384): `owned` is in the Discogs collection, `wanted` on the
 * wantlist only, `passed` taken off the wantlist without being bought.
 */
export const ALBUM_OWNERSHIPS = ["owned", "wanted", "passed"] as const;
export const albumOwnershipSchema = z.enum(ALBUM_OWNERSHIPS);
export type AlbumOwnership = z.infer<typeof albumOwnershipSchema>;
