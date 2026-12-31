import { describe, expect, it } from "vitest";
import {
  CONDITIONAL_SECTIONS,
  SETTINGS_GROUPS,
  isSettingsSectionId,
  resolveSettingsSectionPath,
  settingsHref,
  settingsSectionIds,
  settingsSectionLabel,
  visibleSettingsGroups,
  type SettingsSectionId,
} from "./settingsSections";

describe("settings sections", () => {
  it("puts every section in exactly one group", () => {
    const grouped = SETTINGS_GROUPS.flatMap((group) => group.sections.map((s) => s.id));
    expect([...grouped].sort()).toEqual([...settingsSectionIds].sort());
  });

  it("groups them as the mockup does", () => {
    expect(
      SETTINGS_GROUPS.map((g) => [g.label, g.sections.map((s) => s.label)]).slice(0, 4),
    ).toEqual([
      ["You", ["Appearance", "Profiles", "API tokens", "Notifications", "Keyboard shortcuts"]],
      ["Library", ["Libraries", "Ranking"]],
      ["Services", ["Downloads", "AI metadata", "Integrations", "Open data", "Local model"]],
      ["About", ["About GrooveNet"]],
    ]);
  });

  it("names and links each section", () => {
    expect(settingsSectionLabel("ai-metadata")).toBe("AI metadata");
    expect(settingsSectionLabel("retired" as SettingsSectionId)).toBe("retired");
    expect(settingsHref("libraries")).toBe("/settings/libraries");
    expect(isSettingsSectionId("about")).toBe(true);
    expect(isSettingsSectionId("ai")).toBe(false);
    expect(isSettingsSectionId("disaster-recovery")).toBe(false);
  });

  it("resolves current ids, old tab ids and nothing else", () => {
    expect(resolveSettingsSectionPath("disaster-recovery")).toBe("/system");
    expect(resolveSettingsSectionPath("about")).toBe("/settings/about");
    expect(resolveSettingsSectionPath("library")).toBe("/settings/libraries");
    expect(resolveSettingsSectionPath("apple-music")).toBe("/settings/downloads");
    expect(resolveSettingsSectionPath("toString")).toBeNull();
    expect(resolveSettingsSectionPath("")).toBeNull();
    expect(resolveSettingsSectionPath(null)).toBeNull();
    expect(resolveSettingsSectionPath(undefined)).toBeNull();
  });

  it("offers Downloads only when something provides it (#1724)", () => {
    const names = (available: SettingsSectionId[]) =>
      visibleSettingsGroups(new Set(available)).flatMap((g) => g.sections.map((s) => s.id));
    expect(CONDITIONAL_SECTIONS).toEqual(["downloads"]);
    expect(names([])).not.toContain("downloads");
    expect(names(["downloads"])).toContain("downloads");
    expect(names([]).length).toBe(settingsSectionIds.length - 1);
  });
});
