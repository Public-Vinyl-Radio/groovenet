// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import { comboFor } from "@/lib/shortcuts";
import KeyboardShortcutsSettingsSection from "./KeyboardShortcutsSettingsSection";

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
});
afterEach(() => vi.restoreAllMocks());

const change = () => screen.getByRole("button", { name: "Change shortcut for Toggle sidebar" });
const press = (init: KeyboardEventInit) => act(() => void fireEvent.keyDown(window, init));

describe("Keyboard shortcuts settings", () => {
  it("lists every shortcut, fixed ones included, with its keys", async () => {
    renderWithProviders(<KeyboardShortcutsSettingsSection />);
    for (const name of [
      "Toggle sidebar",
      "Open the command palette",
      "Play or pause",
      "Next track",
      "Previous track",
    ]) {
      expect(screen.getByText(name)).toBeTruthy();
    }
    // One rebindable shortcut, four fixed.
    expect(screen.getAllByRole("button", { name: /^Change shortcut/ })).toHaveLength(1);
    expect(screen.getAllByText("Fixed")).toHaveLength(4);
    await waitFor(() => expect(screen.getAllByText("⌘").length).toBe(2));
  });

  it("records a new combo, saves it, and Reset restores ⌘B", async () => {
    const { user } = renderWithProviders(<KeyboardShortcutsSettingsSection />);
    expect(screen.queryByRole("button", { name: /Reset/ })).toBeNull();
    await user.click(change());
    expect(screen.getByRole("status").textContent).toMatch(/Press the new keys/);
    press({ key: "Meta", metaKey: true });
    expect(screen.getByRole("status")).toBeTruthy();
    press({ key: "S", metaKey: true, shiftKey: true });
    await waitFor(() => expect(comboFor("sidebar.toggle")).toBe("Mod+Shift+s"));
    expect(screen.queryByRole("status")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reset Toggle sidebar to default" }));
    expect(comboFor("sidebar.toggle")).toBe("Mod+b");
    expect(screen.queryByRole("button", { name: /Reset/ })).toBeNull();
  });

  it("Esc cancels and keeps the old combo, returning focus to Change", async () => {
    const { user } = renderWithProviders(<KeyboardShortcutsSettingsSection />);
    await user.click(change());
    press({ key: "Escape" });
    expect(screen.queryByRole("status")).toBeNull();
    expect(comboFor("sidebar.toggle")).toBe("Mod+b");
    await waitFor(() => expect(document.activeElement).toBe(change()));
  });

  it("Cancel stops recording too", async () => {
    const { user } = renderWithProviders(<KeyboardShortcutsSettingsSection />);
    await user.click(change());
    await user.click(screen.getByRole("button", { name: "Change shortcut for Toggle sidebar" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("refuses ⌘K and a bare letter, says why, and keeps recording", async () => {
    const { user } = renderWithProviders(<KeyboardShortcutsSettingsSection />);
    await user.click(change());
    press({ key: "k", metaKey: true });
    expect((await screen.findByRole("alert")).textContent).toMatch(/command palette/);
    press({ key: "b" });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/bare key/));
    expect(comboFor("sidebar.toggle")).toBe("Mod+b");
    expect(screen.getByRole("status")).toBeTruthy();
    press({ key: "j", metaKey: true });
    await waitFor(() => expect(comboFor("sidebar.toggle")).toBe("Mod+j"));
  });

  it("shows Ctrl and Shift words off Mac", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    renderWithProviders(<KeyboardShortcutsSettingsSection />);
    await waitFor(() => expect(screen.getAllByText("Ctrl").length).toBe(2));
  });
});
