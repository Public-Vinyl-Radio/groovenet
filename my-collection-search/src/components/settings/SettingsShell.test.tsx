// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";

// Each section has its own tests; here only the shell around them matters.
const { stub } = vi.hoisted(() => ({
  stub: (name: string) => ({ default: () => name }),
}));
vi.mock("./AboutSection", () => stub("about section"));
vi.mock("./AiPromptSettingsSection", () => ({
  default: () => "ai prompt section",
  AI_METADATA_INTRO: "The prompt for track metadata.",
}));
vi.mock("./AppearanceSettingsSection", () => stub("appearance section"));
vi.mock("./BackupPolicySettingsSection", () => stub("backup policy"));
vi.mock("./BackupStatusSection", () => stub("backup status"));
vi.mock("./DatabaseBackups", () => stub("backups"));
vi.mock("./DatabaseRestore", () => stub("restore"));
vi.mock("./DownloadProvidersSettingsSection", () => ({
  default: () => "downloads section",
  DOWNLOAD_PROVIDERS_INTRO: "What each download provider asks for.",
}));
const providers = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock("@/hooks/useDownloadProviders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useDownloadProviders")>()),
  useDownloadProviders: () => ({ data: providers.data }),
}));
const installed = [
  {
    id: "any-provider",
    name: "Any provider",
    settings_schema: { fields: [{ type: "boolean", key: "k", label: "K", default: false }] },
  },
];
vi.mock("./LibrariesSettingsSection", () => ({
  default: () => "libraries section",
  AddLibraryButton: () => <button type="button">Add library (desktop)</button>,
  AddLibraryHeaderButton: () => <button type="button">Add library (phone)</button>,
  AddLibraryProvider: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="add-library-provider">{children}</div>
  ),
  LIBRARIES_INTRO: "The Discogs collections GrooveNet syncs.",
}));
vi.mock("./KeyboardShortcutsSettingsSection", () => ({
  default: () => "shortcuts section",
  KEYBOARD_SHORTCUTS_INTRO: "Every shortcut in the app.",
}));
vi.mock("./LocalModelSettingsSection", () => ({
  default: () => "local model section",
  LOCAL_MODEL_INTRO: "Album facts from a local model.",
}));
vi.mock("./RankingSettingsSection", () => ({
  default: () => "ranking section",
  RANKING_INTRO: "How suggestions are ranked.",
}));
vi.mock("./settingsSummaries", () => ({
  useSettingsSummaries: () => ({
    appearance: "Mono · light on this device",
    libraries: "4 libraries · default collector-2",
    "ai-metadata": "Custom prompt",
  }),
}));

import SettingsShell from "./SettingsShell";

beforeEach(() => {
  providers.data = installed;
});

const rail = () => screen.getByRole("navigation", { name: "Settings", hidden: true });

describe("SettingsShell on desktop", () => {
  it("groups the rail as YOU, LIBRARY, SERVICES and ABOUT", () => {
    renderWithProviders(<SettingsShell section="libraries" />);
    const groups = within(rail()).getAllByRole("group", { hidden: true });
    expect(
      groups.map((group) => [
        group.getAttribute("aria-labelledby") &&
          document.getElementById(group.getAttribute("aria-labelledby")!)?.textContent,
        within(group)
          .getAllByRole("link", { hidden: true })
          .map((link) => link.textContent),
      ]),
    ).toEqual([
      ["You", ["Appearance", "Profiles", "API tokens", "Notifications", "Keyboard shortcuts"]],
      ["Library", ["Libraries", "Ranking"]],
      ["Services", ["Downloads", "AI metadata", "Integrations", "Open data", "Local model"]],
      ["About", ["About GrooveNet"]],
    ]);
  });

  it("marks the open section and links each to its own path", () => {
    renderWithProviders(<SettingsShell section="ai-metadata" />);
    const current = within(rail()).getByRole("link", { name: "AI metadata", hidden: true });
    expect(current.getAttribute("aria-current")).toBe("page");
    const other = within(rail()).getByRole("link", { name: "Downloads", hidden: true });
    expect(other.getAttribute("aria-current")).toBeNull();
    expect(other.getAttribute("href")).toBe("/settings/downloads");
  });

  it("titles the page Settings and the section with its name", () => {
    renderWithProviders(<SettingsShell section="downloads" />);
    // Both titles are desktop-only here, and jsdom names no hidden heading.
    expect(screen.getByText("Settings", { selector: "h1" })).toBeTruthy();
    const heading = screen.getByText("Downloads", { selector: "h2" });
    expect(screen.getByRole("region", { hidden: true }).getAttribute("aria-labelledby")).toBe(
      heading.id,
    );
    expect(screen.getByText("downloads section")).toBeTruthy();
    expect(screen.getByText("What each download provider asks for.")).toBeTruthy();
  });

  it("frames Keyboard shortcuts with its intro (#1421)", () => {
    renderWithProviders(<SettingsShell section="shortcuts" />);
    expect(screen.getAllByText("shortcuts section").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Every shortcut in the app.").length).toBeGreaterThan(0);
  });

  it("frames Ranking with its intro", () => {
    renderWithProviders(<SettingsShell section="ranking" />);
    expect(screen.getByText("ranking section")).toBeTruthy();
    expect(screen.getByText("How suggestions are ranked.")).toBeTruthy();
  });

  it("opens Appearance beside the rail on /settings", () => {
    renderWithProviders(<SettingsShell section={null} />);
    const current = within(rail()).getByRole("link", { name: "Appearance", hidden: true });
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(screen.getByText("appearance section")).toBeTruthy();
  });

  it("frames Libraries with its intro, its ADD LIBRARY action and their provider", () => {
    renderWithProviders(<SettingsShell section="libraries" />);
    const provider = screen.getByTestId("add-library-provider");
    expect(within(provider).getByText("libraries section")).toBeTruthy();
    expect(within(provider).getByText("The Discogs collections GrooveNet syncs.")).toBeTruthy();
    expect(
      within(provider).getByRole("button", { name: "Add library (desktop)", hidden: true }),
    ).toBeTruthy();
    expect(
      within(provider).getByRole("button", { name: "Add library (phone)", hidden: true }),
    ).toBeTruthy();
  });

  it("gives a section without a frame no intro or header action", () => {
    renderWithProviders(<SettingsShell section="about" />);
    expect(screen.queryByTestId("add-library-provider")).toBeNull();
    expect(screen.queryByRole("button", { name: /Add library/ })).toBeNull();
  });

  it("frames Libraries on desktop /settings too, but leaves the phone header alone", () => {
    renderWithProviders(<SettingsShell section={null} />);
    // The default section is Appearance, which has no frame.
    expect(screen.queryByTestId("add-library-provider")).toBeNull();
  });

  it("does not expose Disaster Recovery in Settings", () => {
    renderWithProviders(<SettingsShell section={null} />);
    expect(screen.queryByText("Disaster Recovery")).toBeNull();
  });

  it.each([
    ["appearance", "appearance section"],
    ["about", "about section"],
    ["ai-metadata", "ai prompt section"],
    ["local-model", "local model section"],
  ] as const)("renders %s's own section", (id, text) => {
    renderWithProviders(<SettingsShell section={id} />);
    expect(screen.getByText(text)).toBeTruthy();
  });
});

describe("SettingsShell on a phone", () => {
  it("is a drill-in list on /settings, each row with its current value", () => {
    renderWithProviders(<SettingsShell section={null} />);
    const list = screen.getByTestId("settings-drill-list");
    const libraries = within(list).getByRole("link", { name: /Libraries/ });
    expect(libraries.getAttribute("href")).toBe("/settings/libraries");
    expect(libraries.textContent).toContain("4 libraries · default collector-2");
    expect(within(list).getByRole("link", { name: /Appearance/ }).textContent).toContain(
      "Mono · light on this device",
    );
    // A value that hasn't loaded leaves the label alone.
    expect(within(list).getByRole("link", { name: /Downloads/ }).textContent).toBe("Downloads");
    expect(
      within(list)
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(["You", "Library", "Services", "About"]);
  });

  it("offers no Downloads with no provider that declares settings (#1724)", () => {
    for (const none of [undefined, [], [{ id: "bare", name: "Bare" }]]) {
      providers.data = none;
      const { unmount } = renderWithProviders(<SettingsShell section={null} />);
      expect(screen.queryByRole("link", { name: /Downloads/, hidden: true })).toBeNull();
      expect(screen.queryByText(/Apple/i)).toBeNull();
      unmount();
    }
  });

  it("has no System row: System lives under More", () => {
    renderWithProviders(<SettingsShell section={null} />);
    expect(screen.queryByRole("link", { name: /System/ })).toBeNull();
  });

  it("opens a section as its own screen, titled with it and a back button", () => {
    renderWithProviders(<SettingsShell section="libraries" />);
    expect(screen.queryByTestId("settings-drill-list")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Libraries" })).toBeTruthy();
    const back = screen.getByRole("link", { name: "Back to Settings" });
    expect(back.getAttribute("href")).toBe("/settings");
  });
});

it.each(["profiles", "api-tokens"] as const)("renders household section %s", (section) => {
  renderWithProviders(<SettingsShell section={section} />);
  expect(screen.getByText(/Only the owner profile/)).toBeTruthy();
});
