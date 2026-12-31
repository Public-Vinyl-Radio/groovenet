// The Settings sections, their groups and their URLs (#968). Each section is
// its own route, `/settings/<id>`; the rail (desktop) and the drill-in list
// (phone) are both built from SETTINGS_GROUPS.

export const settingsSectionIds = [
  "appearance",
  "profiles",
  "api-tokens",
  "notifications",
  "shortcuts",
  "libraries",
  "ranking",
  "downloads",
  "ai-metadata",
  "integrations",
  "open-data",
  "local-model",
  "about",
] as const;

export type SettingsSectionId = (typeof settingsSectionIds)[number];

export type SettingsSectionMeta = { id: SettingsSectionId; label: string };

export type SettingsGroup = { label: string; sections: SettingsSectionMeta[] };

export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    label: "You",
    sections: [
      { id: "appearance", label: "Appearance" },
      { id: "profiles", label: "Profiles" },
      { id: "api-tokens", label: "API tokens" },
      { id: "notifications", label: "Notifications" },
      { id: "shortcuts", label: "Keyboard shortcuts" },
    ],
  },
  {
    label: "Library",
    sections: [
      { id: "libraries", label: "Libraries" },
      { id: "ranking", label: "Ranking" },
    ],
  },
  {
    label: "Services",
    sections: [
      { id: "downloads", label: "Downloads" },
      { id: "ai-metadata", label: "AI metadata" },
      { id: "integrations", label: "Integrations" },
      { id: "open-data", label: "Open data" },
      { id: "local-model", label: "Local model" },
    ],
  },
  { label: "About", sections: [{ id: "about", label: "About GrooveNet" }] },
];

/**
 * Sections that exist only while something installed provides them. Downloads is built from
 * the registered providers' settings schemas (#1724), so with none it is not offered, in the
 * rail, the phone list or `/settings`.
 */
export const CONDITIONAL_SECTIONS: readonly SettingsSectionId[] = ["downloads"];

/** The groups with the sections that are not available taken out. */
export function visibleSettingsGroups(available: ReadonlySet<SettingsSectionId>): SettingsGroup[] {
  return SETTINGS_GROUPS.map((group) => ({
    ...group,
    sections: group.sections.filter(
      (section) => !CONDITIONAL_SECTIONS.includes(section.id) || available.has(section.id),
    ),
  })).filter((group) => group.sections.length > 0);
}

/** What `/settings` opens on desktop, where there is no list to start from. */
export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = "appearance";

export const SETTINGS_PATH = "/settings";

export function settingsHref(id: SettingsSectionId): string {
  return `${SETTINGS_PATH}/${id}`;
}

export function isSettingsSectionId(value: unknown): value is SettingsSectionId {
  return settingsSectionIds.includes(value as SettingsSectionId);
}

const SECTION_LABELS = new Map(
  SETTINGS_GROUPS.flatMap((group) => group.sections.map(({ id, label }) => [id, label] as const)),
);

/** Every id is in a group (settingsSections.test.ts checks it); the id itself is a fallback. */
export function settingsSectionLabel(id: SettingsSectionId): string {
  return SECTION_LABELS.get(id) ?? id;
}

/** The tab ids of the old one-page Settings (`?section=`), and where each lives now. */
const LEGACY_SECTION_TARGETS = new Map<string, SettingsSectionId>([
  ["defaults", "libraries"],
  ["library", "libraries"],
  ["apple-music", "downloads"],
  ["ai", "ai-metadata"],
]);

/**
 * Where an old or current section id should land: a `/settings/<id>` path, or
 * null for an id nothing knows. Covers `?section=<id>` links from before
 * #968 and old ids typed into the new path.
 */
export function resolveSettingsSectionPath(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value === "disaster-recovery") return "/system";
  if (isSettingsSectionId(value)) return settingsHref(value);
  const target = LEGACY_SECTION_TARGETS.get(value);
  return target ? settingsHref(target) : null;
}
