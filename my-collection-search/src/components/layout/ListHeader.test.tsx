// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import { FiltersButton, HeaderButton, ViewModeSwitch } from "./ListHeader";

describe("ListHeader (#794)", () => {
  it("labels FILTERS with the count, solid only while a filter is on", () => {
    const { rerender } = renderWithProviders(<FiltersButton activeCount={0} />);
    const off = screen.getByRole("button", { name: "Filters" });
    expect(off.className).not.toMatch(/solid/);

    rerender(<FiltersButton activeCount={4} />);
    expect(screen.getByRole("button", { name: "Filters · 4" })).toBeTruthy();
  });

  it("renders a labelled header button that fires", async () => {
    const onClick = vi.fn();
    const { user } = renderWithProviders(
      <HeaderButton quiet onClick={onClick}>
        Select
      </HeaderButton>,
    );
    await user.click(screen.getByRole("button", { name: "Select" }));
    expect(onClick).toHaveBeenCalled();
  });

  it("switches between LIST and GRID as a labelled radio group", async () => {
    const onChange = vi.fn();
    const { user } = renderWithProviders(<ViewModeSwitch value="row" onChange={onChange} />);

    const group = screen.getByRole("radiogroup", { name: "View" });
    expect(within(group).getByRole("radio", { name: "List" })).toHaveProperty("checked", true);
    await user.click(within(group).getByText("Grid"));
    expect(onChange).toHaveBeenCalledWith("card");
  });
});
