// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";

const mocks = vi.hoisted(() => ({
  owner: true,
  libraries: [] as Array<{ id: number; is_account: boolean }>,
  add: vi.fn(),
  remove: vi.fn(),
  addPending: false,
  toast: vi.fn(),
}));
vi.mock("@/providers/HouseholdProvider", () => ({
  useHousehold: () => ({ data: { current: { is_owner: mocks.owner } } }),
}));
vi.mock("@/hooks/useLibraries", () => ({
  useLibrariesQuery: () => ({ data: { results: mocks.libraries } }),
}));
vi.mock("@/hooks/useWantlist", () => ({
  useAddToWantlist: () => ({ mutate: mocks.add, isPending: mocks.addPending }),
  useRemoveFromWantlist: () => ({ mutateAsync: mocks.remove, isPending: false }),
}));
vi.mock("@/components/ui/toaster", () => ({ toaster: { create: mocks.toast } }));

import WantlistActions, { addToast, useWantlistRemove, wantlistActionFor } from "./WantlistActions";

const added = (outcome: "added" | "restored" | "unchanged" | "not_imported", error = null) => ({
  release_id: "9",
  outcome,
  ownership: outcome === "not_imported" ? null : ("wanted" as const),
  error: error as string | null,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.owner = true;
  mocks.addPending = false;
  mocks.libraries = [
    { id: 1, is_account: true },
    { id: 2, is_account: false },
  ];
});

describe("wantlistActionFor (#1416)", () => {
  const base = { isOwnerProfile: true, isAccountLibrary: true as boolean | null };
  it("shows nothing for a non-owner profile or an unknown library", () => {
    expect(wantlistActionFor({ ...base, isOwnerProfile: false, ownership: "wanted" })).toBeNull();
    expect(wantlistActionFor({ ...base, isAccountLibrary: null, ownership: "wanted" })).toBeNull();
  });

  it("offers Add on a friend's album whatever its ownership", () => {
    for (const ownership of ["owned", "wanted", "passed", undefined] as const) {
      expect(wantlistActionFor({ ...base, isAccountLibrary: false, ownership })).toBe("add");
    }
  });

  it("offers Remove on the owner's wanted album, Add on a passed one, nothing on an owned one", () => {
    expect(wantlistActionFor({ ...base, ownership: "wanted" })).toBe("remove");
    expect(wantlistActionFor({ ...base, ownership: "passed" })).toBe("add");
    expect(wantlistActionFor({ ...base, ownership: "owned" })).toBeNull();
    expect(wantlistActionFor({ ...base, ownership: undefined })).toBeNull();
    expect(wantlistActionFor({ ...base, ownership: null })).toBeNull();
  });
});

describe("addToast", () => {
  it("never reports a failed import as success", () => {
    expect(addToast(added("added"))).toEqual({ type: "success", title: "Added to your wantlist" });
    expect(addToast(added("restored")).type).toBe("success");
    expect(addToast(added("unchanged")).title).toBe("Already on your wantlist");
    const late = addToast(added("not_imported", "boom" as never));
    expect(late.type).toBe("warning");
    expect(late.description).toContain("boom");
    expect(addToast(added("not_imported")).description).toContain("Unknown error");
  });
});

describe("WantlistActions (#1416)", () => {
  const view = (friendId: number, ownership: "owned" | "wanted" | "passed") =>
    renderWithProviders(
      <WantlistActions releaseId="9" friendId={friendId} ownership={ownership} />,
    );

  it("shows nothing for friends' libraries unless you are the owner, and for owned albums", () => {
    mocks.owner = false;
    view(2, "owned");
    expect(screen.queryByTestId("wantlist-actions")).toBeNull();
  });

  it("shows nothing for an owned album in your own library", () => {
    view(1, "owned");
    expect(screen.queryByTestId("wantlist-actions")).toBeNull();
  });

  it("adds from a friend's album and toasts the result and the failure", async () => {
    const { user } = view(2, "owned");
    await user.click(screen.getByRole("button", { name: "Add to my wantlist" }));
    const [vars, handlers] = mocks.add.mock.calls[0];
    expect(vars).toEqual({ releaseId: "9" });
    handlers.onSuccess(added("not_imported", "boom" as never));
    expect(mocks.toast).toHaveBeenLastCalledWith(expect.objectContaining({ type: "warning" }));
    handlers.onError(new Error("Discogs: no"));
    expect(mocks.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "error", description: "Discogs: no" }),
    );
    handlers.onError("x");
    expect(mocks.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ description: "Unknown error" }),
    );
  });

  it("has no Remove button: removing lives in the album's ⋮ menu (#1446)", () => {
    view(1, "wanted");
    expect(screen.queryByRole("button", { name: "Remove from wantlist" })).toBeNull();
    expect(screen.queryByTestId("wantlist-actions")).toBeNull();
  });

  it("offers Add again on a passed album", async () => {
    view(1, "passed");
    expect(screen.getByRole("button", { name: "Add to my wantlist" })).toBeTruthy();
  });
});

describe("useWantlistRemove (#1446)", () => {
  function Harness({
    friendId,
    ownership,
  }: {
    friendId: number;
    ownership: "owned" | "wanted" | "passed";
  }) {
    const { onRemoveFromWantlist, dialog } = useWantlistRemove({
      releaseId: "9",
      friendId,
      ownership,
    });
    return (
      <>
        {onRemoveFromWantlist ? (
          <button onClick={onRemoveFromWantlist}>Remove item</button>
        ) : (
          <span>no item</span>
        )}
        {dialog}
      </>
    );
  }
  const view = (friendId: number, ownership: "owned" | "wanted" | "passed") =>
    renderWithProviders(<Harness friendId={friendId} ownership={ownership} />);

  it("offers the item only for a wanted album on the owner profile", () => {
    view(1, "wanted");
    expect(screen.getByRole("button", { name: "Remove item" })).toBeTruthy();
  });

  it.each([
    ["an owned album", 1, "owned"],
    ["a passed album", 1, "passed"],
    ["a friend's library", 2, "wanted"],
  ] as const)("offers nothing for %s", (_label, friendId, ownership) => {
    view(friendId, ownership);
    expect(screen.getByText("no item")).toBeTruthy();
  });

  it("offers nothing to a non-owner profile", () => {
    mocks.owner = false;
    view(1, "wanted");
    expect(screen.getByText("no item")).toBeTruthy();
  });

  it("confirms first, and cancelling sends nothing", async () => {
    const { user } = view(1, "wanted");
    await user.click(screen.getByRole("button", { name: "Remove item" }));
    expect(await screen.findByText("Remove from wantlist?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("removes once confirmed and toasts", async () => {
    mocks.remove.mockResolvedValue({ release_id: "9", outcome: "removed", ownership: "passed" });
    const { user } = view(1, "wanted");
    await user.click(screen.getByRole("button", { name: "Remove item" }));
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith({ releaseId: "9" }));
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Removed from your wantlist" }),
      ),
    );
  });

  it("keeps the prompt open and toasts when the removal fails", async () => {
    mocks.remove.mockRejectedValue(new Error("Discogs: down"));
    const { user } = view(1, "wanted");
    await user.click(screen.getByRole("button", { name: "Remove item" }));
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({ type: "error", description: "Discogs: down" }),
      ),
    );
    expect(screen.getByText("Remove from wantlist?")).toBeTruthy();
  });
});
