// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { parseStackSize, readStackSize, STACK_SIZE_STORAGE_KEY, useStackSize } from "./stackSize";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("parseStackSize", () => {
  it("takes whole numbers from 1 to 100, as numbers or text", () => {
    expect(parseStackSize(1)).toBe(1);
    expect(parseStackSize(" 20 ")).toBe(20);
    expect(parseStackSize("100")).toBe(100);
  });

  it("refuses everything else", () => {
    for (const value of [0, 101, 2.5, "", "ten", null, undefined, -3]) {
      expect(parseStackSize(value), String(value)).toBeNull();
    }
  });
});

describe("the remembered size", () => {
  it("defaults to 10, and reads what was stored", () => {
    expect(readStackSize()).toBe(10);
    window.localStorage.setItem(STACK_SIZE_STORAGE_KEY, "5");
    expect(readStackSize()).toBe(5);
    window.localStorage.setItem(STACK_SIZE_STORAGE_KEY, "999");
    expect(readStackSize()).toBe(10);
  });

  it("falls back to the default when storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(readStackSize()).toBe(10);
  });

  it("loads after mount, saves a change, and keeps it in memory when saving fails", () => {
    window.localStorage.setItem(STACK_SIZE_STORAGE_KEY, "20");
    const { result } = renderHook(() => useStackSize());
    expect(result.current[0]).toBe(20);

    act(() => result.current[1](5));
    expect(result.current[0]).toBe(5);
    expect(window.localStorage.getItem(STACK_SIZE_STORAGE_KEY)).toBe("5");

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    act(() => result.current[1](7));
    expect(result.current[0]).toBe(7);
  });
});
