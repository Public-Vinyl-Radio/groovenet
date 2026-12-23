/**
 * Push tokens remember their APNs environment (#1610). An Xcode build gets a
 * sandbox token, TestFlight and the App Store a production one, and a token
 * sent to the other host is refused as BadDeviceToken. The app reports which
 * it is with each token; null means unknown (stored before this, or an older
 * app build), and the server then uses APNS_ENV and learns the right value.
 *
 * Additive: nullable columns. The previous release neither reads nor writes
 * them, and its inserts leave them null.
 */
export const up = (pgm) =>
  pgm.sql(`
  ALTER TABLE notification_targets
    ADD COLUMN environment text CHECK (environment IN ('sandbox', 'production'));
  ALTER TABLE now_playing_push_tokens
    ADD COLUMN environment text CHECK (environment IN ('sandbox', 'production'));
`);

export const down = (pgm) =>
  pgm.sql(`
  ALTER TABLE notification_targets DROP COLUMN environment;
  ALTER TABLE now_playing_push_tokens DROP COLUMN environment;
`);
