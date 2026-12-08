// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";

const palette = vi.hoisted(() => ({ open: false }));
vi.mock("@/providers/CommandPaletteProvider", () => ({
  useCommandPalette: () => ({ paletteOpen: palette.open }),
}));

import { SIDEBAR_TOGGLE_EVENT, SHORTCUTS_STORAGE_KEY, setShortcut } from "@/lib/shortcuts";
import { useSidebarShortcut } from "./useSidebarShortcut";

const toggle = vi.fn();
function Harness({ children }: { children?: React.ReactNode }) {
  useSidebarShortcut(toggle);
  return <div>{children}</div>;
}

let wide = true;
function press(init: KeyboardEventInit, target: Element | Window = window) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  localStorage.clear();
  toggle.mockReset();
  palette.open = false;
  wide = true;
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  window.matchMedia = ((query: string) => ({
    matches: wide,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useSidebarShortcut", () => {
  it("toggles on ⌘B and prevents the browser default", () => {
    render(<Harness />);
    const event = press({ key: "b", metaKey: true });
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("ignores other keys without preventing them", () => {
    render(<Harness />);
    const event = press({ key: "b" });
    press({ key: "k", metaKey: true });
    expect(toggle).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("uses Ctrl off Mac", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    render(<Harness />);
    press({ key: "b", metaKey: true });
    expect(toggle).not.toHaveBeenCalled();
    press({ key: "b", ctrlKey: true });
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it("follows a rebind: the new combo works and ⌘B no longer does", () => {
    render(<Harness />);
    act(() => setShortcut("sidebar.toggle", "Mod+Shift+s"));
    press({ key: "b", metaKey: true });
    expect(toggle).not.toHaveBeenCalled();
    press({ key: "S", metaKey: true, shiftKey: true });
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(SHORTCUTS_STORAGE_KEY)).toContain("Mod+Shift+s");
  });

  it("does nothing below md", () => {
    wide = false;
    render(<Harness />);
    const event = press({ key: "b", metaKey: true });
    window.dispatchEvent(new Event(SIDEBAR_TOGGLE_EVENT));
    expect(toggle).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("does nothing while the palette is open", () => {
    palette.open = true;
    render(<Harness />);
    const event = press({ key: "b", metaKey: true });
    expect(toggle).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("does nothing while a dialog is open, but not for a closed one", () => {
    render(
      <Harness>
        <div role="dialog" data-state="closed" />
      </Harness>,
    );
    press({ key: "b", metaKey: true });
    expect(toggle).toHaveBeenCalledTimes(1);
    const open = document.createElement("div");
    open.setAttribute("role", "dialog");
    open.setAttribute("data-state", "open");
    document.body.appendChild(open);
    press({ key: "b", metaKey: true });
    expect(toggle).toHaveBeenCalledTimes(1);
    open.remove();
  });

  it("still fires in a plain text input", () => {
    const { container } = render(
      <Harness>
        <input aria-label="Playlist name" />
      </Harness>,
    );
    press({ key: "b", metaKey: true }, container.querySelector("input")!);
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it("stays out of a contenteditable field, where ⌘B is bold", () => {
    const { container } = render(
      <Harness>
        <div contentEditable suppressContentEditableWarning>
          <span id="inner">text</span>
        </div>
      </Harness>,
    );
    const inner = container.querySelector("#inner")!;
    const event = press({ key: "b", metaKey: true }, inner);
    expect(toggle).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("toggles from the palette's action event", () => {
    render(<Harness />);
    act(() => {
      window.dispatchEvent(new Event(SIDEBAR_TOGGLE_EVENT));
    });
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});
