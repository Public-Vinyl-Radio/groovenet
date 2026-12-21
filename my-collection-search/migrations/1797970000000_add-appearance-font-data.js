/**
 * The Data font role, next to Labels: IDs, numbers, BPM and key, times and file
 * paths. Nullable, with null meaning the default ("Same as Labels"): additive,
 * and the previous release neither selects nor writes it (#1477).
 *
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.addColumns("appearance_settings", {
    font_data: { type: "varchar(64)", notNull: false },
  });
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.dropColumns("appearance_settings", ["font_data"]);
};
