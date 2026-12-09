// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import TrackSearchMenu from "./TrackSearchMenu";

function setup(props: Partial<React.ComponentProps<typeof TrackSearchMenu>> = {}) {
  const onOpenOptions = vi.fn();
  const view = renderWithProviders(
    <TrackSearchMenu activeCount={0} onOpenOptions={onOpenOptions} {...props} />,
  );
  return { ...view, onOpenOptions };
}

describe("TrackSearchMenu (#751)", () => {
  it("has no badge without filters, and offers only Search options", async () => {
    const { user, onOpenOptions } = setup();
    const kebab = screen.getByRole("button", { name: "Tracks actions" });
    expect(kebab.textContent).toBe("");

    await user.click(kebab);
    await user.click(await screen.findByRole("menuitem", { name: "Search options" }));
    expect(onOpenOptions).toHaveBeenCalledTimes(1);
    // Search options is the only entry: multi-select is gone (#1422).
    await user.click(kebab);
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
  });

  it("shows the active count on the kebab and the entry", async () => {
    const { user } = setup({ activeCount: 3 });
    const kebab = screen.getByRole("button", { name: "Tracks actions, 3 filters on" });
    expect(kebab.textContent).toBe("3");
    await user.click(kebab);
    expect(await screen.findByRole("menuitem", { name: "Search options (3)" })).toBeTruthy();
  });
});
