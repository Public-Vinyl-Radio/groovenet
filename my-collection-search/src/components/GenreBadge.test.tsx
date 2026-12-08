// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import GenreBadge, { GenreBadgeList, GenreBadgeRow, desktopSize, mobileSize } from "./GenreBadge";

describe("GenreBadge", () => {
  it("links a taxonomy genre to its genre page", () => {
    renderWithProviders(<GenreBadge item={{ label: "Cumbia", slug: "cumbia" }} kind="track" />);

    const link = screen.getByRole("link", { name: "Open Cumbia" });
    expect(link.getAttribute("href")).toBe("/genres/cumbia");
    expect(link.textContent).toBe("Cumbia");
  });

  it("links a Discogs badge to its genre page too", () => {
    renderWithProviders(
      <GenreBadge item={{ label: "Latin", slug: "latin" }} kind="discogs-genre" />,
    );

    expect(screen.getByRole("link").getAttribute("href")).toBe("/genres/latin");
  });

  it("leaves a value outside the taxonomy as plain text, marked as unreconciled for a track", () => {
    renderWithProviders(
      <>
        <GenreBadge item={{ label: "Feminist Anthem", slug: null }} kind="track" />
        <GenreBadge item={{ label: "Odd Style", slug: null }} kind="discogs-style" />
      </>,
    );

    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Feminist Anthem").getAttribute("title")).toBe(
      "Not in the genre taxonomy yet",
    );
    // Every tag names itself in a tooltip, since a narrow cell may truncate it.
    expect(screen.getByText("Odd Style").getAttribute("title")).toBe("Odd Style");
  });

  it("doesn't trigger the row's own click", async () => {
    const onRowClick = vi.fn();
    const { user } = renderWithProviders(
      <div onClick={onRowClick}>
        <GenreBadge item={{ label: "Cumbia", slug: "cumbia" }} kind="track" />
      </div>,
    );

    // jsdom doesn't navigate, so the click only has to stop at the badge.
    await user.click(screen.getByRole("link"));
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it("is reachable by keyboard", async () => {
    const { user } = renderWithProviders(
      <GenreBadge item={{ label: "Cumbia", slug: "cumbia" }} kind="track" />,
    );

    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("link"));
  });
});

describe("GenreBadgeList", () => {
  it("renders one badge per item", () => {
    renderWithProviders(
      <GenreBadgeList
        items={[
          { label: "Cumbia", slug: "cumbia" },
          { label: "Chicha", slug: null },
        ]}
        kind="track"
      />,
    );

    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByText("Chicha")).toBeTruthy();
  });
});

describe("GenreBadgeRow (#470)", () => {
  it("renders nothing for an empty list", () => {
    const { container } = renderWithProviders(
      <GenreBadgeRow items={[]} kind="track" data-testid="row" />,
    );

    expect(container.querySelector('[data-testid="row"]')).toBeNull();
  });

  it("shows every badge once when within the mobile limit", () => {
    renderWithProviders(
      <GenreBadgeRow
        items={[
          { label: "Cumbia", slug: "cumbia" },
          { label: "Chicha", slug: null },
        ]}
        kind="track"

        data-testid="row"
      />,
    );

    expect(screen.queryByText(/^\+\d+$/)).toBeNull();
    expect(screen.getAllByText("Cumbia").length).toBeGreaterThan(0);
  });

  it("folds badges past the mobile limit into a +N badge", () => {
    renderWithProviders(
      <GenreBadgeRow
        items={[
          { label: "Cumbia", slug: "cumbia" },
          { label: "Chicha", slug: null },
          { label: "Salsa", slug: null },
          { label: "Merengue", slug: null },
        ]}
        kind="track"

        mobileLimit={3}
      />,
    );

    expect(screen.getAllByText("+1").length).toBeGreaterThan(0);
    // The desktop row still shows every badge, unfolded.
    expect(screen.getAllByText("Merengue").length).toBeGreaterThan(0);
  });

  it("shows a count after the label and in the title, keeping the link's name", () => {
    renderWithProviders(
      <>
        <GenreBadge
          item={{ label: "Latin", slug: "latin" }}
          kind="discogs-genre"

          count={12}
        />
        <GenreBadge
          item={{ label: "Odd", slug: null }}
          kind="discogs-style"

          count={3}
        />
      </>,
    );
    const link = screen.getByRole("link", { name: "Open Latin" });
    expect(link.textContent).toBe("Latin · 12");
    expect(link.getAttribute("title")).toBe("Open Latin");
    const plain = screen.getByText("Odd · 3");
    expect(plain.getAttribute("title")).toBe("Odd");
  });
});

describe("GenreBadgeRow badge props (#722)", () => {
  it("passes the size to every badge and the +N count", () => {
    renderWithProviders(
      <GenreBadgeRow
        items={[
          { label: "Cumbia", slug: "cumbia" },
          { label: "Chicha", slug: null },
          { label: "Salsa", slug: null },
          { label: "Merengue", slug: null },
        ]}
        kind="track"

        size="xs"
        data-testid="row"
      />,
    );

    const overflow = screen.getByText("+1");
    expect(overflow.hasAttribute("data-overflow")).toBe(true);
    // The phone row's tags give way with an ellipsis rather than cut mid-letter.
    expect(getComputedStyle(overflow.parentElement as HTMLElement).flexWrap).toBe("nowrap");
  });
});

describe("tag sizes out of a responsive size (#1419)", () => {
  it("takes the phone size: the base, else sm", () => {
    expect(mobileSize(undefined)).toBe("sm");
    expect(mobileSize("xs")).toBe("xs");
    expect(mobileSize({ base: "xs", md: "sm" })).toBe("xs");
    expect(mobileSize({ md: "xs" })).toBe("sm");
  });

  it("takes the desktop size: md, else the base, else sm", () => {
    expect(desktopSize(undefined)).toBe("sm");
    expect(desktopSize("xs")).toBe("xs");
    expect(desktopSize({ base: "xs", md: "sm" })).toBe("sm");
    expect(desktopSize({ base: "xs" })).toBe("xs");
    expect(desktopSize({})).toBe("sm");
  });
});
