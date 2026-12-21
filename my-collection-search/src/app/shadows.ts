// The shadow setting: on (the house style's hard offsets) or off. Plain data
// like corners.ts, so the schema, the API, the picker and the theme all read it.
// Every shadow token multiplies its offsets by `--gn-shadow-scale`, which is 1
// by default and 0 under `[data-shadows="off"]`.

export const shadowIds = ["on", "off"] as const;
export type ShadowId = (typeof shadowIds)[number];

export const defaultShadowId: ShadowId = "on";

/** A stored or attribute value as a shadow id; anything unknown (or null) is the default. */
export function resolveShadows(value: unknown): ShadowId {
  return shadowIds.find((id) => id === value) ?? defaultShadowId;
}
