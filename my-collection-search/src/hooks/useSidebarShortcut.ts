"use client";

import React from "react";
import { useCommandPalette } from "@/providers/CommandPaletteProvider";
import { SIDEBAR_TOGGLE_EVENT, matchesCombo, useIsMac, useShortcut } from "@/lib/shortcuts";

const MD_QUERY = "(min-width: 48em)";

/** ⌘B means bold in a rich-text field, so the shortcut leaves `contenteditable` alone. */
function isRichTextTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.closest) return false;
  return (
    el.isContentEditable === true ||
    !!el.closest("[contenteditable]:not([contenteditable='false'])")
  );
}

/** A modal is open when a dialog is on screen (Chakra marks a closed one `data-state="closed"`). */
function isDialogOpen(): boolean {
  return !!document.querySelector(
    "[role='dialog']:not([data-state='closed']), [role='alertdialog']:not([data-state='closed'])",
  );
}

/**
 * The sidebar toggle's key (#1421, `sidebar.toggle` in the registry). From `md` up it calls
 * `toggle`, the same path as the chevron. It stays quiet below `md` (no sidebar), while the
 * palette or a dialog is open, and in a rich-text field. A plain `<input>` still fires it:
 * ⌘B does nothing there. `preventDefault` runs only when it fires. The palette's "Toggle
 * sidebar" action reaches the same toggle through `SIDEBAR_TOGGLE_EVENT`.
 */
export function useSidebarShortcut(toggle: () => void) {
  const combo = useShortcut("sidebar.toggle");
  const mac = useIsMac();
  const { paletteOpen } = useCommandPalette();
  const toggleRef = React.useRef(toggle);
  React.useEffect(() => {
    toggleRef.current = toggle;
  });

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!matchesCombo(combo, event, mac)) return;
      if (paletteOpen || isDialogOpen() || isRichTextTarget(event.target)) return;
      if (!window.matchMedia(MD_QUERY).matches) return;
      event.preventDefault();
      toggleRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [combo, mac, paletteOpen]);

  React.useEffect(() => {
    const onToggle = () => {
      if (window.matchMedia(MD_QUERY).matches) toggleRef.current();
    };
    window.addEventListener(SIDEBAR_TOGGLE_EVENT, onToggle);
    return () => window.removeEventListener(SIDEBAR_TOGGLE_EVENT, onToggle);
  }, []);
}
