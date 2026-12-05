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
      `SELECT f.id AS friend_id, COALESCE(s.import_wantlist, false) AS import_wantlist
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

  /** Change the given settings; null when the library doesn't exist. */
  async update(
    friendId: number,
    patch: { import_wantlist?: boolean },
  ): Promise<LibrarySettings | null> {
    if (patch.import_wantlist === undefined) return this.get(friendId);
    const { rows } = await dbQuery<LibrarySettings>(
      `INSERT INTO library_settings (friend_id, import_wantlist, updated_at)
       SELECT f.id, $2, now() FROM friends f WHERE f.id = $1
       ON CONFLICT (friend_id)
       DO UPDATE SET import_wantlist = EXCLUDED.import_wantlist, updated_at = now()
       RETURNING friend_id, import_wantlist`,
      [friendId, patch.import_wantlist],
    );
    return rows[0] ?? null;
  }
}

export const librarySettingsRepository = new LibrarySettingsRepository();
