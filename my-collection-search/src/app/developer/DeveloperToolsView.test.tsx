// @vitest-environment jsdom
import React from "react";
import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import DeveloperToolsView from "./DeveloperToolsView";

describe("DeveloperToolsView", () => {
  it("titles the page through the shared header and lists the three tools", () => {
    renderWithProviders(<DeveloperToolsView storybookUrl={null} />);
    expect(screen.getByRole("heading", { level: 1, name: "Developer tools" })).toBeTruthy();
    for (const title of ["API console", "OpenAPI spec", "Vinyl play tracking"]) {
      expect(screen.getByText(title)).toBeTruthy();
    }
    expect(screen.queryByText("Swagger console")).toBeNull();
    expect(screen.queryByText("Vinyl pipeline")).toBeNull();
    expect(screen.queryByText("Storybook")).toBeNull();
    expect(screen.queryByRole("link", { name: /Storybook/ })).toBeNull();
  });

  it("describes each tool in one plain sentence, with no issue numbers", () => {
    renderWithProviders(<DeveloperToolsView storybookUrl="http://localhost:6006" />);
    expect(
      screen.getByText(
        "Try any API endpoint from the browser, with example requests and responses.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "The full API contract as JSON, for generating a client or importing into Postman or Insomnia.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Watch automatic play tracking live: the fingerprint index, incoming audio and every detection as it arrives.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Every UI component in each of its states, with palette, mode and font switchers.",
      ),
    ).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/#\d+/);
  });

  it("adds a Storybook card, through the same card, when a URL is configured", () => {
    renderWithProviders(<DeveloperToolsView storybookUrl="http://localhost:6006" />);
    expect(screen.getByText("Storybook")).toBeTruthy();
    const link = screen.getByRole("link", { name: /Open Storybook/ });
    expect(link.getAttribute("href")).toBe("http://localhost:6006");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer");
  });

  it("labels each button by what it opens, as outline buttons", () => {
    renderWithProviders(<DeveloperToolsView storybookUrl={null} />);
    const links = [
      ["Open console", "/api/docs", true],
      ["View JSON", "/api/openapi.json", true],
      ["Open tracking", "/vinyl", false],
    ] as const;
    for (const [name, href, external] of links) {
      const link = screen.getByRole("link", { name });
      expect(link.getAttribute("href")).toBe(href);
      expect(link.getAttribute("target")).toBe(external ? "_blank" : null);
      // The external-link icon only on links that leave the page.
      expect(link.querySelector("svg") !== null).toBe(external);
      expect(link.className).toMatch(/chakra-button/);
    }
    expect(screen.queryByRole("link", { name: "Open" })).toBeNull();
  });
});
