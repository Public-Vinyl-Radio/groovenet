import React from "react";
import { STACK_SIZE } from "./choresWording";

/** What the pull menu offers; any whole number up to the API's limit also works. */
export const STACK_SIZE_PRESETS = [5, 10, 20] as const;
/** The most one stack may hold: the API's `size` limit. */
export const STACK_SIZE_MAX = 100;
export const STACK_SIZE_STORAGE_KEY = "choresStackSize";

/** A whole number from 1 to the limit, or null. */
export function parseStackSize(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isInteger(n) && n >= 1 && n <= STACK_SIZE_MAX ? n : null;
}

/** The size this device pulled last, from local storage (the default when unset or unreadable). */
export function readStackSize(): number {
  try {
    return parseStackSize(window.localStorage.getItem(STACK_SIZE_STORAGE_KEY)) ?? STACK_SIZE;
  } catch {
    return STACK_SIZE;
  }
}

/**
 * The remembered stack size, per device. Read after mount so the server render
 * and first paint agree; writes that storage refuses still hold for the page.
 */
export function useStackSize(): [number, (size: number) => void] {
  const [size, setSize] = React.useState(STACK_SIZE);
  React.useEffect(() => setSize(readStackSize()), []);
  const update = React.useCallback((next: number) => {
    setSize(next);
    try {
      window.localStorage.setItem(STACK_SIZE_STORAGE_KEY, String(next));
    } catch {
      // Private mode or a full quota: the choice lasts until the page closes.
    }
  }, []);
  return [size, update];
}
