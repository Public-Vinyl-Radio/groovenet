/**
 * The app-wide shadow setting, next to corners. `on` is the house style's hard
 * offset shadows, `off` removes them. Nullable, with null meaning on: additive,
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
    shadows: {
      type: "varchar(16)",
      notNull: false,
      check: "shadows IN ('on', 'off')",
    },
  });
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.dropColumns("appearance_settings", ["shadows"]);
};
