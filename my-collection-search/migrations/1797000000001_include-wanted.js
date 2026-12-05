export const up = (pgm) => {
  pgm.addColumn("users", { include_wanted: { type: "boolean", notNull: true, default: false } });
};

export const down = (pgm) => {
  pgm.dropColumn("users", "include_wanted");
};
