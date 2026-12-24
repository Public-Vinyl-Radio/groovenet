import type { TrackSourceLink } from "@groovenet/contracts";
import { dbQuery } from "@/lib/serverDb";

/**
 * Source links (#1675, design §8.1 step 1): read-only for now. The three legacy
 * URL columns are still the writers' truth and a trigger mirrors them in here.
 */
export const trackLinkRepository = {
  /** Primary links first within each kind, kinds alphabetically. */
  async listForTrack(trackId: string, friendId: number): Promise<TrackSourceLink[]> {
    const { rows } = await dbQuery<TrackSourceLink>(
      `SELECT kind, url, is_primary AS primary, origin
         FROM track_links
        WHERE track_id = $1 AND friend_id = $2
        ORDER BY kind, is_primary DESC, id`,
      [trackId, friendId],
    );
    return rows;
  },
};
