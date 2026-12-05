// @vitest-environment jsdom
import React from "react";
import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import { OwnershipTag } from "./OwnershipTag";

describe("OwnershipTag (#1384)", () => {
  it("says Wanted for a wanted album, as a meta tag", () => {
    renderWithProviders(<OwnershipTag ownership="wanted" />);
    const tag = screen.getByTestId("ownership-tag");
    expect(tag.textContent).toBe("Wanted");
    expect(tag.getAttribute("title")).toBe("On your wantlist");
  });

  it("says Passed for a passed album, muted", () => {
    renderWithProviders(<OwnershipTag ownership="passed" size="xs" />);
    const tag = screen.getByTestId("ownership-tag");
    expect(tag.textContent).toBe("Passed");
    expect(tag.getAttribute("title")).toBe("Taken off your wantlist");
  });

  it.each(["owned", null, undefined] as const)("shows nothing for %s", (ownership) => {
    renderWithProviders(<OwnershipTag ownership={ownership} />);
    expect(screen.queryByTestId("ownership-tag")).toBeNull();
  });
});
