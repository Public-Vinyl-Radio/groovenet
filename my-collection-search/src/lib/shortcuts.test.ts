// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import {
  SHORTCUTS,
  SHORTCUTS_STORAGE_KEY,
  ariaKeyShortcuts,
  comboFor,
  comboFromEvent,
  comboKeys,
  comboLabel,
  isMacPlatform,
  matchesCombo,
  parseCombo,
  resetShortcut,
  setShortcut,
  stringifyCombo,
  useShortcut,
  validateCombo,
} from "./shortcuts";

const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);

beforeEach(() => localStorage.clear());

describe("combo matcher", () => {
  it("reads Mod as ⌘ on a Mac and Ctrl elsewhere", () => {
    expect(matchesCombo("Mod+b", key({ key: "b", metaKey: true }), true)).toBe(true);
    expect(matchesCombo("Mod+b", key({ key: "b", ctrlKey: true }), true)).toBe(false);
    expect(matchesCombo("Mod+b", key({ key: "b", ctrlKey: true }), false)).toBe(true);
    expect(matchesCombo("Mod+b", key({ key: "b", metaKey: true }), false)).toBe(false);
  });

  it("is case-insensitive on the key and exact on the other modifiers", () => {
    expect(matchesCombo("Mod+b", key({ key: "B", metaKey: true }), true)).toBe(true);
    expect(matchesCombo("Mod+b", key({ key: "b", metaKey: true, shiftKey: true }), true)).toBe(
      false,
    );
    expect(matchesCombo("Mod+b", key({ key: "b", metaKey: true, altKey: true }), true)).toBe(false);
    expect(matchesCombo("Mod+b", key({ key: "b" }), true)).toBe(false);
    expect(
      matchesCombo("Mod+Shift+s", key({ key: "S", metaKey: true, shiftKey: true }), true),
    ).toBe(true);
  });

  it("reads Option letters from the physical key, not the symbol they type", () => {
    expect(matchesCombo("Alt+s", key({ key: "ß", code: "KeyS", altKey: true }), true)).toBe(true);
    expect(matchesCombo("Alt+1", key({ key: "¡", code: "Digit1", altKey: true }), true)).toBe(true);
  });

  it("names space and rejects garbage", () => {
    expect(matchesCombo("Space", key({ key: " " }), false)).toBe(true);
    expect(matchesCombo("nonsense+", key({ key: "b" }), false)).toBe(false);
    expect(parseCombo("Bogus+b")).toBeNull();
    expect(parseCombo("Mod++")).toMatchObject({ mod: true, key: "+" });
  });

  it("round-trips and formats per platform", () => {
    const combo = parseCombo("Mod+Alt+Shift+S")!;
    expect(stringifyCombo(combo)).toBe("Mod+Alt+Shift+s");
    expect(comboKeys("Mod+Shift+s", true)).toEqual(["⌘", "⇧", "S"]);
    expect(comboKeys("Mod+Shift+s", false)).toEqual(["Ctrl", "Shift", "S"]);
    expect(comboKeys("garbage+", true)).toEqual(["garbage+"]);
    expect(comboLabel("Mod+b", true)).toBe("⌘B");
    expect(comboLabel("Mod+b", false)).toBe("Ctrl+B");
    expect(ariaKeyShortcuts("Mod+b", true)).toBe("Meta+B");
    expect(ariaKeyShortcuts("Mod+Shift+s", false)).toBe("Control+Shift+S");
    expect(ariaKeyShortcuts("Space", false)).toBe("Space");
    expect(ariaKeyShortcuts("nope+", false)).toBe("nope+");
  });

  it("records an event as a combo, waiting through bare modifiers", () => {
    expect(comboFromEvent(key({ key: "Meta", metaKey: true }), true)).toBeNull();
    expect(comboFromEvent(key({ key: "s", metaKey: true, shiftKey: true }), true)).toBe(
      "Mod+Shift+s",
    );
    expect(comboFromEvent(key({ key: "s", ctrlKey: true }), false)).toBe("Mod+s");
  });

  it("detects the platform", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    expect(isMacPlatform()).toBe(true);
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    expect(isMacPlatform()).toBe(false);
  });
});

describe("registry", () => {
  it("lists the sidebar toggle as rebindable and the palette and player keys as fixed", () => {
    const byId = Object.fromEntries(SHORTCUTS.map((s) => [s.id, s]));
    expect(byId["sidebar.toggle"]).toMatchObject({ defaultCombo: "Mod+b", rebindable: true });
    for (const id of ["palette.open", "player.playPause", "player.next", "player.previous"]) {
      expect(byId[id].rebindable).toBe(false);
    }
  });
});

describe("overrides and validation", () => {
  it("defaults to ⌘B, rebinds and resets, per browser", () => {
    expect(comboFor("sidebar.toggle")).toBe("Mod+b");
    setShortcut("sidebar.toggle", "Mod+Shift+s");
    expect(comboFor("sidebar.toggle")).toBe("Mod+Shift+s");
    expect(localStorage.getItem(SHORTCUTS_STORAGE_KEY)).toContain("Mod+Shift+s");
    resetShortcut("sidebar.toggle");
    expect(comboFor("sidebar.toggle")).toBe("Mod+b");
    expect(localStorage.getItem(SHORTCUTS_STORAGE_KEY)).toBeNull();
  });

  it("ignores corrupt, unknown and now-invalid stored values", () => {
    for (const raw of [
      "not json",
      "[]",
      JSON.stringify({ "palette.open": "Mod+j" }),
      JSON.stringify({ "sidebar.toggle": "b" }),
      JSON.stringify({ "sidebar.toggle": 5 }),
      JSON.stringify({ "sidebar.toggle": "Mod+k" }),
    ]) {
      localStorage.setItem(SHORTCUTS_STORAGE_KEY, raw);
      expect(comboFor("sidebar.toggle")).toBe("Mod+b");
    }
  });

  it("falls back to the defaults when storage throws, and keeps the choice for the page", () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(comboFor("sidebar.toggle")).toBe("Mod+b");
    get.mockRestore();
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    setShortcut("sidebar.toggle", "Mod+Shift+s");
    set.mockRestore();
  });

  it("refuses ⌘K, other app keys, bare letters and the browser's own", () => {
    expect(validateCombo("sidebar.toggle", "Mod+k")).toMatch(/command palette/);
    expect(validateCombo("sidebar.toggle", "b")).toMatch(/bare key/);
    expect(validateCombo("sidebar.toggle", "Shift+b")).toMatch(/bare key/);
    expect(validateCombo("sidebar.toggle", "Mod+w")).toMatch(/browser/);
    expect(validateCombo("sidebar.toggle", "Bogus+b")).toMatch(/isn't a key/);
  });

  it("accepts a free combo, and the shortcut's own current one", () => {
    expect(validateCombo("sidebar.toggle", "Mod+Shift+s")).toBeNull();
    expect(validateCombo("sidebar.toggle", "Mod+b")).toBeNull();
    expect(validateCombo("sidebar.toggle", "Alt+b")).toBeNull();
  });
});

describe("more key forms", () => {
  it("keeps named keys as they are and falls back to the typed key for other Alt keys", () => {
    expect(parseCombo("Mod+Enter")).toMatchObject({ mod: true, key: "Enter" });
    expect(
      matchesCombo("Alt+ArrowUp", key({ key: "ArrowUp", code: "ArrowUp", altKey: true }), false),
    ).toBe(true);
  });

  it("draws every modifier on both platforms", () => {
    expect(comboKeys("Mod+Alt+Shift+s", true)).toEqual(["⌘", "⌥", "⇧", "S"]);
    expect(comboKeys("Mod+Alt+Shift+s", false)).toEqual(["Ctrl", "Alt", "Shift", "S"]);
    expect(comboKeys("Alt+Escape", true)).toEqual(["⌥", "Escape"]);
    expect(comboKeys("Alt+Escape", false)).toEqual(["Alt", "Escape"]);
    expect(comboKeys("Shift+Mod+x", true)).toEqual(["⌘", "⇧", "X"]);
  });

  it("names every modifier for aria-keyshortcuts", () => {
    expect(ariaKeyShortcuts("Mod+Alt+Shift+s", true)).toBe("Meta+Alt+Shift+S");
    expect(ariaKeyShortcuts("Mod+Alt+Shift+s", false)).toBe("Control+Alt+Shift+S");
    expect(ariaKeyShortcuts("Alt+Escape", true)).toBe("Alt+Escape");
    expect(ariaKeyShortcuts("Shift+x", true)).toBe("Shift+X");
  });

  it("renders the default combo on the server", () => {
    function Probe() {
      return React.createElement("span", null, useShortcut("sidebar.toggle"));
    }
    expect(renderToString(React.createElement(Probe))).toContain("Mod+b");
  });

  it("reads the platform from navigator.platform only", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("iPad");
    expect(isMacPlatform()).toBe(true);
  });
});
