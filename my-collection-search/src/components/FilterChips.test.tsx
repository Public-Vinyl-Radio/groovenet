// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import FilterChips, { chipLabel } from "./FilterChips";

const chips = [
  { key: "a", label: "No BPM", active: true },
  { key: "b", label: "No embedding", active: false },
];

describe("FilterChips", () => {
  it("toggles a chip and clears all once one is active", async () => {
    const onToggle = vi.fn();
    const onClearAll = vi.fn();
    const { user } = renderWithProviders(
      <FilterChips chips={chips} onToggle={onToggle} onClearAll={onClearAll} />,
    );

    await user.click(screen.getByRole("button", { name: "No embedding" }));
    await user.click(screen.getByRole("button", { name: "Clear all" }));

    expect(onToggle).toHaveBeenCalledWith("b");
    expect(onClearAll).toHaveBeenCalled();
  });

  it("offers no clear-all when nothing is active", () => {
    renderWithProviders(
      <FilterChips
        chips={chips.map((c) => ({ ...c, active: false }))}
        onToggle={vi.fn()}
        onClearAll={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "Clear all" })).toBeNull();
  });

  it("shows a count in the label where the data has one", () => {
    renderWithProviders(
      <FilterChips
        chips={[
          { key: "a", label: "Missing audio", active: false, count: 1041 },
          { key: "b", label: "No BPM", active: false },
        ]}
        onToggle={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Missing audio · 1,041" })).toBeTruthy();
    expect(screen.getByTestId("filter-chips").textContent).toContain("No BPM");
  });

  it("names an active chip for what its x does, and leaves an inactive one unpressed (#794)", () => {
    renderWithProviders(<FilterChips chips={chips} onToggle={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Remove filter No BPM" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "No embedding" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("puts the result count on the chip line, and leaves it out until it's known", () => {
    const { rerender } = renderWithProviders(
      <FilterChips chips={chips} onToggle={vi.fn()} summary="81 albums" />,
    );

    const summary = screen.getByTestId("filter-summary");
    expect(summary.textContent).toBe("81 albums");
    expect(screen.getByTestId("filter-row").contains(summary)).toBe(true);

    rerender(<FilterChips chips={chips} onToggle={vi.fn()} />);
    expect(screen.queryByTestId("filter-summary")).toBeNull();
  });

  it("draws no line on phones with neither chips nor a count, only the rule-to-list gap (#1419)", () => {
    const { rerender } = renderWithProviders(<FilterChips chips={[]} onToggle={vi.fn()} />);
    expect(getComputedStyle(screen.getByTestId("filter-row")).display).toBe("none");
    // The header's rule → chips gap plus this makes rule → list 16px.
    expect(getComputedStyle(screen.getByTestId("filter-chip-line")).height).toBe("4px");

    rerender(<FilterChips chips={[]} onToggle={vi.fn()} summary="0 results" />);
    expect(getComputedStyle(screen.getByTestId("filter-row")).display).toBe("flex");
    expect(getComputedStyle(screen.getByTestId("filter-chip-line")).paddingBottom).toBe("16px");
  });

  it("keeps the count to desktop where the page shows it elsewhere on phones", () => {
    renderWithProviders(
      <FilterChips chips={[]} onToggle={vi.fn()} summary="81 albums" summaryOnPhones={false} />,
    );
    expect(getComputedStyle(screen.getByTestId("filter-summary")).display).toBe("none");
    expect(getComputedStyle(screen.getByTestId("filter-row")).display).toBe("none");
  });

  it("renders no desktop row, and keeps none in reserve, with no chips and no count", () => {
    const { container, rerender } = renderWithProviders(
      <FilterChips chips={[]} onToggle={vi.fn()} />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.dataset.empty).toBe("true");
    expect(getComputedStyle(screen.getByTestId("filter-row")).minHeight).not.toBe("32px");

    rerender(<FilterChips chips={chips} onToggle={vi.fn()} />);
    expect((container.firstElementChild as HTMLElement).dataset.empty).toBeUndefined();
    expect(screen.getByTestId("filter-chips").textContent).toContain("No BPM");

    rerender(
      <FilterChips chips={[]} onToggle={vi.fn()} summary="81 albums" summaryOnPhones={false} />,
    );
    expect((container.firstElementChild as HTMLElement).dataset.empty).toBeUndefined();
  });

  it("can show its count on phones only", () => {
    const { container } = renderWithProviders(
      <FilterChips
        chips={[]}
        onToggle={vi.fn()}
        summary="81 albums · Oldest"
        summaryOnDesktop={false}
      />,
    );
    expect(getComputedStyle(container.firstElementChild as Element).display).toBe("block");
    expect((container.firstElementChild as HTMLElement).dataset.empty).toBe("true");
  });

  it("formats a zero count rather than dropping it", () => {
    expect(chipLabel({ label: "Missing audio", count: 0 })).toBe("Missing audio · 0");
  });
});
