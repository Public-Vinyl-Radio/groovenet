// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  promote: vi.fn(),
  keep: vi.fn(),
  toast: vi.fn(),
  promotePending: false,
}));
vi.mock("@/hooks/useAlbumPromotions", () => ({
  useAlbumPromotionsQuery: (...args: unknown[]) => mocks.list(...args),
  useAlbumPromotionQuery: (...args: unknown[]) => mocks.detail(...args),
  usePromoteAlbum: () => ({ mutate: mocks.promote, isPending: mocks.promotePending }),
  useKeepAlbumPromotion: () => ({ mutate: mocks.keep, isPending: false }),
}));
vi.mock("@/components/ui/toaster", () => ({ toaster: { create: mocks.toast } }));

import AlbumPromotionNotice, { noticeTitle } from "./AlbumPromotionNotice";
import AlbumPromotionDialog, { overridesFrom, pressingLine, withFix } from "./AlbumPromotionDialog";

const album = (release_id: string, over = {}) => ({
  release_id,
  title: "Whatever",
  artist: "Band",
  year: "2006",
  label: "Domino",
  country: "UK",
  format: "LP",
  cover_url: null,
  ownership: "wanted" as const,
  ...over,
});
const promotion = (over = {}) => ({
  id: 1,
  friend_id: 6,
  master_id: 77,
  status: "pending" as const,
  created_at: "2026-12-01T00:00:00.000Z",
  decided_at: null,
  wanted: album("W"),
  owned: album("O", { year: "2024", label: "Repress", ownership: "owned" }),
  ...over,
});
const t = (track_id: string, position: string | null, title: string, has_audio = false) => ({
  track_id,
  position,
  title,
  has_audio,
});
const detail = (over = {}) => ({
  promotion: promotion(),
  mapping: null,
  wanted_tracks: [
    t("W-A1", "A1", "One", true),
    t("W-A2", "A2", "Two", true),
    t("W-B1", "B1", "Three"),
    t("W-B2", "B2", "Four"),
  ],
  owned_tracks: [
    t("O-A1", "A1", "One"),
    t("O-A2", "A2", "Two", true),
    t("O-B1", "B1", "Tres (Edit)"),
    t("O-X", null, "Bonus Dub"),
  ],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.promotePending = false;
  mocks.list.mockReturnValue({ data: undefined });
  mocks.detail.mockReturnValue({ data: undefined, isLoading: false, error: null });
});

describe("helpers", () => {
  it("names the pressing and the notice", () => {
    expect(pressingLine(album("1"))).toBe("2006 · Domino · UK · LP");
    expect(pressingLine(album("1", { year: null, label: null, country: null, format: null }))).toBe(
      "",
    );
    expect(noticeTitle(1)).toBe("You bought another pressing of a wanted album");
    expect(noticeTitle(3)).toBe("You bought another pressing of 3 wanted albums");
  });

  it("turns fixes into overrides, and one bought track is never claimed twice", () => {
    expect(overridesFrom({ a: "x", b: null })).toEqual([
      { from: "a", to: "x" },
      { from: "b", to: null },
    ]);
    expect(withFix({ a: "x", b: null }, "c", "x")).toEqual({ a: null, b: null, c: "x" });
    expect(withFix({ a: null }, "c", null)).toEqual({ a: null, c: null });
  });
});

describe("AlbumPromotionNotice", () => {
  it("renders nothing without pending promotions", () => {
    const { container } = renderWithProviders(<AlbumPromotionNotice friendId={6} />);
    expect(container.querySelector("[data-testid=promotion-notice]")).toBeNull();
    mocks.list.mockReturnValue({ data: [] });
    renderWithProviders(<AlbumPromotionNotice friendId={6} releaseId="W" />);
    expect(screen.queryByTestId("promotion-notice")).toBeNull();
    expect(mocks.list).toHaveBeenLastCalledWith(6, "W");
  });

  it("lists each one with both pressings and opens the preview", async () => {
    mocks.list.mockReturnValue({
      data: [
        promotion(),
        promotion({
          id: 2,
          wanted: album("W2", { year: null, label: null, country: null, format: null }),
          owned: album("O2", { year: null, label: null, country: null, format: null }),
        }),
      ],
    });
    mocks.detail.mockReturnValue({ data: undefined, isLoading: true, error: null });
    const { user } = renderWithProviders(<AlbumPromotionNotice friendId={6} />);
    const notice = screen.getByTestId("promotion-notice");
    expect(within(notice).getByText(noticeTitle(2))).toBeTruthy();
    const rows = within(notice).getAllByTestId("promotion-notice-row");
    expect(rows[0].textContent).toContain("Wanted 2006 · Domino · UK · LP · bought 2024 · Repress");
    expect(rows[1].textContent).toContain("Wanted release W2 · bought release O2");
    await user.click(within(rows[1]).getByRole("button", { name: "Review" }));
    expect(mocks.detail).toHaveBeenLastCalledWith(2);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(mocks.detail).toHaveBeenLastCalledWith(null);
  });
});

describe("AlbumPromotionDialog", () => {
  const open = (props = {}) => {
    const onClose = vi.fn();
    const result = renderWithProviders(
      <AlbumPromotionDialog promotionId={1} onClose={onClose} {...props} />,
    );
    return { ...result, onClose };
  };
  const order = ["One", "Two", "Three", "Four"];
  const row = (title: string) => screen.getAllByTestId("promotion-row")[order.indexOf(title)];
  const select = (title: string) =>
    screen.getByLabelText(`Bought track for ${title}`) as HTMLSelectElement;

  it("is closed without an id and says when loading or failed", () => {
    renderWithProviders(<AlbumPromotionDialog promotionId={null} onClose={vi.fn()} />);
    expect(screen.queryByText("Promote wanted album")).toBeNull();
    mocks.detail.mockReturnValue({ data: undefined, isLoading: true, error: null });
    const { unmount } = open();
    expect(screen.queryByTestId("promotion-row")).toBeNull();
    unmount();
    mocks.detail.mockReturnValue({ data: undefined, isLoading: false, error: new Error("x") });
    open();
    expect(screen.getByText("Couldn't load this promotion.")).toBeTruthy();
  });

  it("shows the mapping, what happens to the audio and the bought-only tracks", () => {
    mocks.detail.mockReturnValue({ data: detail(), isLoading: false, error: null });
    open();
    expect(select("One").value).toBe("O-A1");
    expect(within(row("One")).getByText("Audio moves")).toBeTruthy();
    expect(within(row("Two")).getByText("Both have audio")).toBeTruthy();
    expect(select("Three").value).toBe("O-B1");
    expect(within(row("Three")).getByText("Titles differ")).toBeTruthy();
    expect(select("Four").value).toBe("");
    const only = screen.getByText("Only on the pressing you bought").parentElement!;
    expect(only.textContent).toContain("Bonus Dub");
    expect(only.textContent).not.toContain("Tres");
  });

  it("lets the owner fix a pair, then promotes with the fixes", async () => {
    mocks.detail.mockReturnValue({ data: detail(), isLoading: false, error: null });
    const { user, onClose } = open();
    await user.selectOptions(select("Four"), "O-X");
    expect(within(row("Four")).getByText("Your pick")).toBeTruthy();
    await user.selectOptions(select("Three"), "");
    expect(screen.queryByText("Only on the pressing you bought")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Promote" }));
    const [args, callbacks] = mocks.promote.mock.calls[0];
    expect(args).toEqual({
      id: 1,
      pairs: [
        { from: "W-B2", to: "O-X" },
        { from: "W-B1", to: null },
      ],
    });
    callbacks.onSuccess({ result: { wanted_album: "removed" } });
    expect(mocks.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ description: "Everything moved; the wanted album was removed." }),
    );
    expect(onClose).toHaveBeenCalled();
    callbacks.onSuccess({ result: { wanted_album: "passed" } });
    expect(mocks.toast.mock.lastCall![0].description).toContain("now passed");
    callbacks.onError(new Error("stale"));
    expect(mocks.toast.mock.lastCall![0]).toMatchObject({ type: "error", description: "stale" });
    callbacks.onError("odd");
    expect(mocks.toast.mock.lastCall![0].description).toBe("Unknown error");
  });

  it("keeps both", async () => {
    mocks.detail.mockReturnValue({ data: detail(), isLoading: false, error: null });
    const { user, onClose } = open();
    await user.click(screen.getByRole("button", { name: "Keep both" }));
    const [id, callbacks] = mocks.keep.mock.calls[0];
    expect(id).toBe(1);
    callbacks.onSuccess();
    expect(mocks.toast.mock.lastCall![0]).toMatchObject({ title: "Kept both" });
    expect(onClose).toHaveBeenCalled();
    callbacks.onError(new Error("gone"));
    expect(mocks.toast.mock.lastCall![0].description).toBe("gone");
    callbacks.onError(null);
    expect(mocks.toast.mock.lastCall![0].description).toBe("Unknown error");
  });

  it("offers nothing to do once decided, or while a decision runs", () => {
    mocks.detail.mockReturnValue({
      data: detail({ promotion: promotion({ status: "kept" }) }),
      isLoading: false,
      error: null,
    });
    const { unmount } = open();
    expect(screen.getByText("This promotion was already kept.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Promote" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(select("One").disabled).toBe(true);
    unmount();
    mocks.promotePending = true;
    mocks.detail.mockReturnValue({ data: detail(), isLoading: false, error: null });
    open();
    expect((screen.getByRole("button", { name: "Keep both" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("closing resets the fixes", async () => {
    mocks.detail.mockReturnValue({ data: detail(), isLoading: false, error: null });
    const { user, onClose } = open();
    await user.selectOptions(select("Four"), "O-X");
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });
});
