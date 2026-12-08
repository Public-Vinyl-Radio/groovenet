// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import OverflowTags, { moreLabel } from "./OverflowTags";

const GENRES = ["genre", "genres"] as const;
const items = ["Dub", "Roots Reggae", "Rocksteady"];

function Row({ onRowClick, list = items }: { onRowClick?: () => void; list?: string[] }) {
  return (
    <div data-testid="row" onClick={onRowClick}>
      <OverflowTags
        items={list}
        itemKey={(item) => item}
        renderItem={(item) => <a href={`/genres/${item}`}>{item}</a>}
        noun={GENRES}
        data-testid="more"
      />
      <button type="button">after</button>
    </div>
  );
}

describe("moreLabel", () => {
  it("counts in the singular and the plural", () => {
    expect(moreLabel(1, GENRES)).toBe("1 more genre");
    expect(moreLabel(17, GENRES)).toBe("17 more genres");
  });
});

describe("OverflowTags (#1419)", () => {
  it("renders nothing with nothing hidden", () => {
    renderWithProviders(<Row list={[]} />);
    expect(screen.queryByTestId("more")).toBeNull();
  });

  it("is a +N button named for what it hides, with no native tooltip", () => {
    renderWithProviders(<Row />);
    const more = screen.getByTestId("more");
    expect(more.tagName).toBe("BUTTON");
    expect(more.textContent).toBe("+3");
    expect(more.getAttribute("aria-label")).toBe("3 more genres");
    expect(more.getAttribute("aria-haspopup")).toBe("dialog");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(more.hasAttribute("title")).toBe(false);
  });

  it("opens a popover with a heading and the hidden tags in order, still links", async () => {
    const { user } = renderWithProviders(<Row />);
    await user.click(screen.getByTestId("more"));
    const popover = await screen.findByTestId("overflow-tags-popover");
    expect(screen.getByTestId("more").getAttribute("aria-expanded")).toBe("true");
    expect(popover.getAttribute("aria-label")).toBe("3 more genres");
    expect(popover.textContent?.startsWith("3 more genres")).toBe(true);
    const links = [...popover.querySelectorAll("li a")];
    expect(links.map((link) => link.textContent)).toEqual(items);
    expect(links[0].getAttribute("href")).toBe("/genres/Dub");
  });

  it("caps the popover's width and scrolls a long list", async () => {
    const { user } = renderWithProviders(<Row />);
    await user.click(screen.getByTestId("more"));
    const popover = await screen.findByTestId("overflow-tags-popover");
    expect(getComputedStyle(popover).maxWidth).toBe("280px");
    const list = popover.querySelector("ul") as HTMLElement;
    expect(getComputedStyle(list).maxHeight).toBe("240px");
    expect(getComputedStyle(list).overflowY).toBe("auto");
  });

  it("keeps its clicks, and the popover's, off the row under it", async () => {
    const onRowClick = vi.fn();
    const { user } = renderWithProviders(<Row onRowClick={onRowClick} />);
    await user.click(screen.getByTestId("more"));
    const popover = await screen.findByTestId("overflow-tags-popover");
    await user.click(popover.querySelector("ul") as HTMLElement);
    expect(onRowClick).not.toHaveBeenCalled();
    // The row still hears clicks that aren't the +N's.
    await user.click(screen.getByRole("button", { name: "after" }));
    expect(onRowClick).toHaveBeenCalledTimes(1);
  });

  it("closes on a second click", async () => {
    const { user } = renderWithProviders(<Row />);
    await user.click(screen.getByTestId("more"));
    await screen.findByTestId("overflow-tags-popover");
    await user.click(screen.getByTestId("more"));
    await waitFor(() => expect(screen.queryByTestId("overflow-tags-popover")).toBeNull());
  });

  it("opens from the keyboard and closes on Escape, focus back on +N", async () => {
    const { user } = renderWithProviders(<Row />);
    screen.getByTestId("more").focus();
    await user.keyboard("{Enter}");
    await screen.findByTestId("overflow-tags-popover");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("overflow-tags-popover")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("more")));
  });
});
