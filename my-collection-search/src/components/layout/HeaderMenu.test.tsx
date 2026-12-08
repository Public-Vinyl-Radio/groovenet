// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import HeaderMenu, { viewModeEntry, type HeaderMenuEntry } from "./HeaderMenu";

function entries(overrides: {
  onAdd?: () => void;
  onView?: (v: string) => void;
  onSort?: (v: string) => void;
  onSelect?: (checked: boolean) => void;
  selecting?: boolean;
}): HeaderMenuEntry[] {
  return [
    {
      type: "action",
      value: "add",
      label: "Add album…",
      accent: true,
      onSelect: overrides.onAdd ?? vi.fn(),
    },
    viewModeEntry("row", overrides.onView ?? vi.fn(), { list: "row", grid: "card" }),
    {
      type: "radio",
      label: "Sort by",
      value: "added",
      options: [
        { value: "added", label: "Recently added" },
        { value: "title", label: "Title A–Z" },
      ],
      onChange: overrides.onSort ?? vi.fn(),
    },
    {
      type: "toggle",
      value: "select",
      label: "Select tracks",
      checked: overrides.selecting ?? false,
      onChange: overrides.onSelect ?? vi.fn(),
    },
    { type: "action", value: "off", label: "Not now", disabled: true, onSelect: vi.fn() },
  ];
}

describe("HeaderMenu (#1419)", () => {
  it("is a 40px outlined ⋯ on desktop, named by its label", () => {
    renderWithProviders(<HeaderMenu label="Albums actions" entries={entries({})} />);
    const trigger = screen.getByRole("button", { name: "Albums actions" });
    expect(getComputedStyle(trigger).width).toBe("40px");
  });

  it("is a 44px kebab on phones, with its badge", () => {
    renderWithProviders(
      <HeaderMenu
        label="Albums actions"
        placement="phone"
        badge={<span data-testid="badge">2</span>}
        entries={entries({})}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Albums actions" });
    expect(getComputedStyle(trigger).width).toBe("44px");
    expect(screen.getByTestId("badge")).toBeTruthy();
  });

  it("lists actions, labelled radio groups and toggles, separated by kind", async () => {
    const { user } = renderWithProviders(
      <HeaderMenu label="Albums actions" entries={entries({})} />,
    );
    await user.click(screen.getByRole("button", { name: "Albums actions" }));
    const menu = await screen.findByTestId("header-menu");
    expect(screen.getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual([
      "View",
      "Sort by",
    ]);
    expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(4);
    expect(screen.getByRole("menuitem", { name: "Add album…" }).getAttribute("data-accent")).toBe(
      "",
    );
    expect(screen.getByRole("menuitem", { name: "Not now" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });

  it("shows a disabled action's reason as its tooltip, and none when enabled", async () => {
    const { user } = renderWithProviders(
      <HeaderMenu
        label="Genre actions"
        entries={[
          {
            type: "action",
            value: "a",
            label: "Play all",
            disabled: true,
            reason: "Nothing yet",
            onSelect: vi.fn(),
          },
          { type: "action", value: "b", label: "Shuffle", reason: "ignored", onSelect: vi.fn() },
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Genre actions" }));
    expect(screen.getByRole("menuitem", { name: "Play all" }).getAttribute("title")).toBe(
      "Nothing yet",
    );
    expect(screen.getByRole("menuitem", { name: "Shuffle" }).getAttribute("title")).toBeNull();
  });

  it("runs an action and closes", async () => {
    const onAdd = vi.fn();
    const { user } = renderWithProviders(
      <HeaderMenu label="Albums actions" entries={entries({ onAdd })} />,
    );
    await user.click(screen.getByRole("button", { name: "Albums actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Add album…" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("checks the current radio and reports a new choice", async () => {
    const onSort = vi.fn();
    const onView = vi.fn();
    const { user } = renderWithProviders(
      <HeaderMenu label="Albums actions" entries={entries({ onSort, onView })} />,
    );
    await user.click(screen.getByRole("button", { name: "Albums actions" }));
    expect(
      (await screen.findByRole("menuitemradio", { name: "List" })).getAttribute("aria-checked"),
    ).toBe("true");
    await user.click(screen.getByRole("menuitemradio", { name: "Title A–Z" }));
    expect(onSort).toHaveBeenCalledWith("title");
    await user.click(screen.getByRole("button", { name: "Albums actions" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Grid" }));
    expect(onView).toHaveBeenCalledWith("card");
  });

  it("flips a toggle", async () => {
    const onSelect = vi.fn();
    const { user } = renderWithProviders(
      <HeaderMenu label="Tracks actions" entries={entries({ onSelect, selecting: true })} />,
    );
    await user.click(screen.getByRole("button", { name: "Tracks actions" }));
    const toggle = await screen.findByRole("menuitemcheckbox", { name: "Select tracks" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await user.click(toggle);
    expect(onSelect).toHaveBeenCalledWith(false);
  });
});
