/**
 * Per-library settings (#1384): one `library_settings` row per library
 * (`friends` row), created on first write. A library without a row has every
 * setting at its default, so existing installs see no change.
 */
import type { LibrarySettings } from "@groovenet/contracts";
import { dbQuery } from "@/lib/serverDb";

export class LibrarySettingsRepository {
  /** The library's settings, defaults when it has no row. Null for an unknown library. */
  async get(friendId: number): Promise<LibrarySettings | null> {
    const { rows } = await dbQuery<LibrarySettings>(
      `SELECT f.id AS friend_id, COALESCE(s.import_wantlist, false) AS import_wantlist,
              COALESCE(s.track_market, false) AS track_market,
              COALESCE(s.bandcamp_lookup, false) AS bandcamp_lookup
       FROM friends f
       LEFT JOIN library_settings s ON s.friend_id = f.id
       WHERE f.id = $1`,
      [friendId],
    );
    return rows[0] ?? null;
  }

  /** Whether the import of this Discogs username also reads its wantlist. */
  async isWantlistImportEnabled(username: string): Promise<boolean> {
    const { rows } = await dbQuery<{ import_wantlist: boolean }>(
      `SELECT s.import_wantlist
       FROM friends f
       JOIN library_settings s ON s.friend_id = f.id
       WHERE f.username = $1`,
      [username],
    );
    return rows[0]?.import_wantlist === true;
  }

  /** Whether this library tracks Discogs marketplace prices for its wanted albums (#1396). */
  async isMarketTrackingEnabled(friendId: number): Promise<boolean> {
    const { rows } = await dbQuery<{ track_market: boolean }>(
      `SELECT track_market FROM library_settings WHERE friend_id = $1`,
      [friendId],
    );
    return rows[0]?.track_market === true;
  }

  /** Whether this library looks its wanted albums up on Bandcamp, unofficially (#1397). */
  async isBandcampLookupEnabled(friendId: number): Promise<boolean> {
    const { rows } = await dbQuery<{ bandcamp_lookup: boolean }>(
      `SELECT bandcamp_lookup FROM library_settings WHERE friend_id = $1`,
      [friendId],
    );
    return rows[0]?.bandcamp_lookup === true;
  }

  /** Change the given settings; null when the library doesn't exist. */
  async update(
    friendId: number,
    patch: { import_wantlist?: boolean; track_market?: boolean; bandcamp_lookup?: boolean },
  ): Promise<LibrarySettings | null> {
    if (
      patch.import_wantlist === undefined &&
      patch.track_market === undefined &&
      patch.bandcamp_lookup === undefined
    ) {
      return this.get(friendId);
    }
    const { rows } = await dbQuery<LibrarySettings>(
      `INSERT INTO library_settings (friend_id, import_wantlist, track_market, bandcamp_lookup, updated_at)
       SELECT f.id, COALESCE($2::boolean, false), COALESCE($3::boolean, false),
              COALESCE($4::boolean, false), now()
       FROM friends f WHERE f.id = $1
       ON CONFLICT (friend_id)
       DO UPDATE SET import_wantlist = COALESCE($2::boolean, library_settings.import_wantlist),
                     track_market = COALESCE($3::boolean, library_settings.track_market),
                     bandcamp_lookup = COALESCE($4::boolean, library_settings.bandcamp_lookup),
                     updated_at = now()
       RETURNING friend_id, import_wantlist, track_market, bandcamp_lookup`,
      [
        friendId,
        patch.import_wantlist ?? null,
        patch.track_market ?? null,
        patch.bandcamp_lookup ?? null,
      ],
    );
    return rows[0] ?? null;
  }
}

export const librarySettingsRepository = new LibrarySettingsRepository();
