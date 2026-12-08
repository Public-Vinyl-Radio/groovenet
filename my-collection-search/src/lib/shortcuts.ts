"use client";

import React from "react";

/**
 * The app's keyboard shortcuts (#1421): one registry, so Settings → Keyboard shortcuts
 * lists every key the app has, and one matcher, so a rebound combo is read the same way
 * everywhere.
 *
 * **Adding a shortcut:** add an entry to `SHORTCUTS` (id, label, default combo, and
 * `rebindable`), then call `useShortcut(id)` where the key is handled and match events with
 * `matchesCombo`. A fixed entry is listed in Settings but never changed there; its handler
 * stays where it was (the palette and player keys are still in `CommandPalette`). Overrides
 * are per browser, in localStorage: a keyboard layout belongs to the device.
 *
 * A combo is a string: modifiers in the order `Mod`, `Alt`, `Shift`, then the key, joined
 * by `+`. `Mod` is ⌘ on Mac and Ctrl elsewhere. The key is one character, lowercased
 * ("b"), or a named key ("Space", "Escape", "]").
 */

export type ShortcutId =
  "palette.open" | "player.playPause" | "player.next" | "player.previous" | "sidebar.toggle";

export type ShortcutDef = {
  id: ShortcutId;
  label: string;
  group: "Navigation" | "Player";
  defaultCombo: string;
  rebindable: boolean;
};

export const SHORTCUTS: readonly ShortcutDef[] = [
  {
    id: "sidebar.toggle",
    label: "Toggle sidebar",
    group: "Navigation",
    defaultCombo: "Mod+b",
    rebindable: true,
  },
  {
    id: "palette.open",
    label: "Open the command palette",
    group: "Navigation",
    defaultCombo: "Mod+k",
    rebindable: false,
  },
  {
    id: "player.playPause",
    label: "Play or pause",
    group: "Player",
    defaultCombo: "Space",
    rebindable: false,
  },
  { id: "player.next", label: "Next track", group: "Player", defaultCombo: "]", rebindable: false },
  {
    id: "player.previous",
    label: "Previous track",
    group: "Player",
    defaultCombo: "[",
    rebindable: false,
  },
];

export const SIDEBAR_TOGGLE_EVENT = "gn:sidebar-toggle";

export type Combo = { mod: boolean; alt: boolean; shift: boolean; key: string };

const MODIFIER_KEYS = new Set(["control", "meta", "alt", "shift", "altgraph", "os"]);

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");
}

/** `isMac`, false on the server and first render, so markup matches before hydration. */
export function useIsMac(): boolean {
  const [mac, setMac] = React.useState(false);
  React.useEffect(() => setMac(isMacPlatform()), []);
  return mac;
}

export function parseCombo(text: string): Combo | null {
  const parts = text.split("+");
  // A "+" key is the empty string after the split; fold it back.
  const key = text.endsWith("++") ? "+" : (parts.pop() ?? "");
  const mods = new Set(parts.filter(Boolean));
  if (!key || [...mods].some((m) => !["Mod", "Alt", "Shift"].includes(m))) return null;
  return {
    mod: mods.has("Mod"),
    alt: mods.has("Alt"),
    shift: mods.has("Shift"),
    key: normaliseKey(key),
  };
}

export function stringifyCombo(combo: Combo): string {
  return [combo.mod && "Mod", combo.alt && "Alt", combo.shift && "Shift", combo.key]
    .filter(Boolean)
    .join("+");
}

function normaliseKey(key: string): string {
  if (key === " " || key.toLowerCase() === "space") return "Space";
  if (key.length === 1) return key.toLowerCase();
  return key;
}

/**
 * The key an event means. Option on a Mac turns letters into symbols (⌥S is "ß"), so with Alt
 * held a letter or digit is read from its physical key instead.
 */
function eventKey(event: KeyboardEvent): string {
  if (event.altKey) {
    const letter = /^Key([A-Z])$/.exec(event.code);
    if (letter) return letter[1].toLowerCase();
    const digit = /^Digit(\d)$/.exec(event.code);
    if (digit) return digit[1];
  }
  return normaliseKey(event.key);
}

/** Does this keydown press `combo`? Mod is ⌘ on Mac and Ctrl elsewhere; the other one must be up. */
export function matchesCombo(comboText: string, event: KeyboardEvent, mac: boolean): boolean {
  const combo = parseCombo(comboText);
  if (!combo) return false;
  const mod = mac ? event.metaKey : event.ctrlKey;
  const strayMod = mac ? event.ctrlKey : event.metaKey;
  return (
    !strayMod &&
    mod === combo.mod &&
    event.altKey === combo.alt &&
    event.shiftKey === combo.shift &&
    eventKey(event) === combo.key
  );
}

/** The combo an event records, or null for a bare modifier press (still waiting for the key). */
export function comboFromEvent(event: KeyboardEvent, mac: boolean): string | null {
  if (MODIFIER_KEYS.has(event.key.toLowerCase())) return null;
  return stringifyCombo({
    mod: mac ? event.metaKey : event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    key: eventKey(event),
  });
}

/** The keys to draw as `kbd`: ["⌘", "⇧", "S"] on a Mac, ["Ctrl", "Shift", "S"] elsewhere. */
export function comboKeys(comboText: string, mac: boolean): string[] {
  const combo = parseCombo(comboText);
  if (!combo) return [comboText];
  const key = combo.key.length === 1 ? combo.key.toUpperCase() : combo.key;
  return mac
    ? ([combo.mod && "⌘", combo.alt && "⌥", combo.shift && "⇧", key].filter(Boolean) as string[])
    : ([combo.mod && "Ctrl", combo.alt && "Alt", combo.shift && "Shift", key].filter(
        Boolean,
      ) as string[]);
}

/** For `aria-keyshortcuts`: "Meta+B", "Control+Shift+S". */
export function ariaKeyShortcuts(comboText: string, mac: boolean): string {
  const combo = parseCombo(comboText);
  if (!combo) return comboText;
  const key =
    combo.key === "Space" ? "Space" : combo.key.length === 1 ? combo.key.toUpperCase() : combo.key;
  return [combo.mod && (mac ? "Meta" : "Control"), combo.alt && "Alt", combo.shift && "Shift", key]
    .filter(Boolean)
    .join("+");
}

/** The tooltip form: "⌘B" on a Mac, "Ctrl+B" elsewhere. */
export function comboLabel(comboText: string, mac: boolean): string {
  return comboKeys(comboText, mac).join(mac ? "" : "+");
}

// --- Overrides, per browser ------------------------------------------------------------

export const SHORTCUTS_STORAGE_KEY = "gn-shortcuts";

type Overrides = Partial<Record<ShortcutId, string>>;

const rebindableIds = new Set(SHORTCUTS.filter((s) => s.rebindable).map((s) => s.id));
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: Overrides } | null = null;

function readOverrides(): Overrides {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(SHORTCUTS_STORAGE_KEY);
  } catch {
    return {};
  }
  if (cache && cache.raw === raw) return cache.value;
  const value: Overrides = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === "object") {
      for (const [id, combo] of Object.entries(parsed)) {
        // A stored value must still be a rebindable id and a combo that passes today's rules.
        if (
          rebindableIds.has(id as ShortcutId) &&
          typeof combo === "string" &&
          parseCombo(combo) &&
          validateCombo(id as ShortcutId, combo, {}) === null
        ) {
          value[id as ShortcutId] = combo;
        }
      }
    }
  } catch {
    // Corrupt storage reads as no overrides.
  }
  cache = { raw, value };
  return value;
}

function writeOverrides(next: Overrides) {
  try {
    if (Object.keys(next).length === 0) localStorage.removeItem(SHORTCUTS_STORAGE_KEY);
    else localStorage.setItem(SHORTCUTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Blocked storage: the choice lasts for this page only.
    cache = { raw: null, value: next };
  }
  listeners.forEach((listener) => listener());
}

const defaultOf = (id: ShortcutId) => SHORTCUTS.find((s) => s.id === id)!.defaultCombo;

/** A shortcut's combo: the browser's override if there is one, else the default. */
export function comboFor(id: ShortcutId, overrides: Overrides = readOverrides()): string {
  return overrides[id] ?? defaultOf(id);
}

export function setShortcut(id: ShortcutId, combo: string) {
  writeOverrides({ ...readOverrides(), [id]: combo });
}

export function resetShortcut(id: ShortcutId) {
  const { [id]: _removed, ...rest } = readOverrides();
  void _removed;
  writeOverrides(rest);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** The live combo for `id`; rebinding in Settings updates every user at once. */
export function useShortcut(id: ShortcutId): string {
  return React.useSyncExternalStore(
    subscribe,
    () => comboFor(id),
    () => defaultOf(id),
  );
}

// Combos a browser keeps for itself, so a rebind to one of them could never fire reliably.
const BROWSER_RESERVED = new Set(["Mod+w", "Mod+t", "Mod+q", "Mod+r", "Mod+n", "Mod+l"]);

/**
 * Why `combo` can't be bound to `id`, or null when it can: a bare letter (no ⌘/Ctrl/Alt) would
 * fire while typing, and a combo already taken by another shortcut, ⌘K included, would collide.
 */
export function validateCombo(
  id: ShortcutId,
  comboText: string,
  overrides: Overrides = readOverrides(),
): string | null {
  const combo = parseCombo(comboText);
  if (!combo) return "That isn't a key combination.";
  if (!combo.mod && !combo.alt)
    return "Hold ⌘, Ctrl or Alt as well: a bare key would fire while you type.";
  if (BROWSER_RESERVED.has(stringifyCombo(combo))) return "The browser keeps that combination.";
  const clash = SHORTCUTS.find(
    (other) => other.id !== id && comboFor(other.id, overrides) === stringifyCombo(combo),
  );
  return clash ? `Already used by “${clash.label}”.` : null;
}
