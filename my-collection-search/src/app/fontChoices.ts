// The font catalogue: which faces each role offers. Plain data with no
// next/font import, so the schema, the API, the picker and the theme can all
// read it. Everything else (the `data-font-*` CSS blocks, request validation,
// the OpenAPI enum, the picker) derives from this file.
//
// A choice with a `face` uses the self-hosted font whose next/font variable is
// `--face-<face>` (declared in fonts.ts, which a test cross-checks). A choice
// without one is a system stack and ships no file.

export const sansFallback = `"Helvetica Neue", Arial, sans-serif`;
export const monoFallback = `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
const systemSans = `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

/** How the picker groups choices, in display order. */
export const fontKinds = ["inherit", "sans", "mono", "slab", "system"] as const;
export type FontKind = (typeof fontKinds)[number];
export const fontKindLabels: Record<FontKind, string> = {
  inherit: "Default",
  sans: "Sans",
  mono: "Mono",
  slab: "Slab",
  system: "System",
};

export interface FontChoice {
  /** Stored and sent over the API. */
  id: string;
  label: string;
  /** The picker's group. */
  kind: FontKind;
  /** The self-hosted face, or absent for a system stack. */
  face?: string;
  /** The stack, for a system choice. */
  stack?: string;
  /**
   * In the picker's short list. The rest sit behind "More fonts…", but stay
   * valid to save, and a saved one that isn't featured still shows as selected.
   */
  featured?: boolean;
}

export interface FontRole {
  label: string;
  /** What the role covers, for the picker. */
  description: string;
  /** The variable the theme's font token reads. */
  variable: "--gn-font-heading" | "--gn-font-body" | "--gn-font-label" | "--gn-font-data";
  /** Appended after the chosen face, and used if its variable is missing. */
  fallback: string;
  /**
   * The first choice is the default. Each role features 3–6 choices, the
   * default among them (`fontChoices.test.ts`).
   */
  choices: readonly FontChoice[];
}

// Mono faces offered for Labels, Body and Data, after JetBrains Mono. Each is
// self-contained (its own localFont, files and licence), so dropping one is a
// delete here, in fonts.ts and under fonts/.
const extraMonoChoices = [
  { id: "space-mono", kind: "mono", label: "Space Mono", face: "space-mono" },
  { id: "iosevka", kind: "mono", label: "Iosevka", face: "iosevka" },
  {
    id: "iosevka-charon-mono",
    kind: "mono",
    label: "Iosevka Charon Mono",
    face: "iosevka-charon-mono",
  },
  { id: "martian-mono", kind: "mono", label: "Martian Mono", face: "martian-mono" },
  { id: "monaspace-xenon", kind: "slab", label: "Monaspace Xenon", face: "monaspace-xenon" },
  { id: "commit-mono", kind: "mono", label: "Commit Mono", face: "commit-mono" },
  { id: "courier-prime", kind: "slab", label: "Courier Prime", face: "courier-prime" },
  { id: "dm-mono", kind: "mono", label: "DM Mono", face: "dm-mono" },
  { id: "maple-mono", kind: "mono", label: "Maple Mono", face: "maple-mono" },
] as const satisfies readonly FontChoice[];

/** The shared mono faces, with the named ones in a role's short list. */
const monoChoices = (...featured: string[]) =>
  extraMonoChoices.map((choice) =>
    featured.includes(choice.id) ? { ...choice, featured: true as const } : choice,
  );

export const fontRoles = {
  display: {
    label: "Display",
    description: "Page titles and section headings.",
    variable: "--gn-font-heading",
    fallback: sansFallback,
    choices: [
      { id: "default", kind: "sans", label: "IBM Plex Sans", face: "plex-sans", featured: true },
      {
        id: "barlow-condensed",
        kind: "sans",
        label: "Barlow Condensed",
        face: "barlow-condensed",
        featured: true,
      },
      { id: "zilla-slab", kind: "slab", label: "Zilla Slab", face: "zilla-slab", featured: true },
      {
        id: "space-grotesk",
        kind: "sans",
        label: "Space Grotesk",
        face: "space-grotesk",
        featured: true,
      },
      { id: "iosevka-charon", kind: "sans", label: "Iosevka Charon", face: "iosevka-charon" },
      { id: "system", kind: "system", label: "System", stack: systemSans, featured: true },
    ],
  },
  body: {
    label: "Body",
    description: "Interface text.",
    variable: "--gn-font-body",
    fallback: sansFallback,
    choices: [
      { id: "default", kind: "sans", label: "IBM Plex Sans", face: "plex-sans", featured: true },
      { id: "inter", kind: "sans", label: "Inter", face: "inter", featured: true },
      {
        id: "space-grotesk",
        kind: "sans",
        label: "Space Grotesk",
        face: "space-grotesk",
        featured: true,
      },
      { id: "iosevka-charon", kind: "sans", label: "Iosevka Charon", face: "iosevka-charon" },
      // The Labels role's mono faces, offered for body text too (same files).
      { id: "plex-mono", kind: "mono", label: "IBM Plex Mono", face: "plex-mono" },
      {
        id: "jetbrains-mono",
        kind: "mono",
        label: "JetBrains Mono",
        face: "jetbrains-mono",
        featured: true,
      },
      ...monoChoices(),
      { id: "system-mono", kind: "system", label: "System mono", stack: monoFallback },
      { id: "system", kind: "system", label: "System", stack: systemSans, featured: true },
    ],
  },
  label: {
    label: "Labels",
    description: "Buttons, tags, navigation and section labels.",
    variable: "--gn-font-label",
    fallback: monoFallback,
    choices: [
      { id: "default", kind: "mono", label: "IBM Plex Mono", face: "plex-mono", featured: true },
      {
        id: "jetbrains-mono",
        kind: "mono",
        label: "JetBrains Mono",
        face: "jetbrains-mono",
        featured: true,
      },
      ...monoChoices("space-mono", "martian-mono"),
      { id: "system", kind: "system", label: "System mono", stack: monoFallback, featured: true },
    ],
  },
  data: {
    label: "Data",
    description: "IDs, numbers, BPM and key, times and file paths.",
    variable: "--gn-font-data",
    fallback: monoFallback,
    choices: [
      // Follows the Labels face until a face is chosen, so an upgrade changes nothing.
      {
        id: "default",
        kind: "inherit",
        label: "Same as Labels",
        stack: `var(--gn-font-label, ${monoFallback})`,
        featured: true,
      },
      { id: "plex-mono", kind: "mono", label: "IBM Plex Mono", face: "plex-mono", featured: true },
      {
        id: "jetbrains-mono",
        kind: "mono",
        label: "JetBrains Mono",
        face: "jetbrains-mono",
        featured: true,
      },
      ...monoChoices("space-mono"),
      { id: "system", kind: "system", label: "System mono", stack: monoFallback, featured: true },
    ],
  },
} as const satisfies Record<string, FontRole>;

export type FontRoleId = keyof typeof fontRoles;
/** The ids one role accepts. */
export type FontRoleChoice<R extends FontRoleId> = (typeof fontRoles)[R]["choices"][number]["id"];
export type FontChoiceId = (typeof fontRoles)[FontRoleId]["choices"][number]["id"];
export type FontSelection = Record<FontRoleId, FontChoiceId>;

export const defaultFontChoiceId = "default" as const;

/** Every role, in picker order. */
export const fontRoleIds = Object.keys(fontRoles) as [FontRoleId, ...FontRoleId[]];

/** The ids a role accepts, default first. */
export const fontChoiceIdsFor = (role: FontRoleId) =>
  (fontRoles[role].choices as readonly FontChoice[]).map((c) => c.id) as [
    FontChoiceId,
    ...FontChoiceId[],
  ];

/** The `--face-*` variable a self-hosted face defines. */
export const faceVariable = (face: string) => `--face-${face}`;

/** Every self-hosted face any role uses, once each. */
export const faceIds = [
  ...new Set(
    fontRoleIds.flatMap((role) =>
      (fontRoles[role].choices as readonly FontChoice[]).flatMap((c) => (c.face ? [c.face] : [])),
    ),
  ),
];

export function isFontChoiceId(role: FontRoleId, value: unknown): value is FontChoiceId {
  return (
    typeof value === "string" &&
    (fontRoles[role].choices as readonly FontChoice[]).some((choice) => choice.id === value)
  );
}

/** A stored or requested id as a choice for the role; anything unknown is the default. */
export function resolveFontChoice(role: FontRoleId, value: unknown): FontChoiceId {
  return isFontChoiceId(role, value) ? value : defaultFontChoiceId;
}

/**
 * What a choice sets its role variable to. A missing face variable falls back
 * to the role's stack rather than invalidating the declaration (Storybook, or a
 * face that failed to build).
 */
export function fontChoiceValue(role: FontRoleId, id: string): string {
  const { choices, fallback } = fontRoles[role] as FontRole;
  const choice = choices.find((c) => c.id === id) ?? choices[0];
  return choice.face ? `var(${faceVariable(choice.face)}, ${fallback})` : (choice.stack as string);
}

/** A full font-family value for previewing a choice. */
export function fontChoiceFamily(role: FontRoleId, id: string): string {
  return `${fontChoiceValue(role, id)}, ${(fontRoles[role] as FontRole).fallback}`;
}
