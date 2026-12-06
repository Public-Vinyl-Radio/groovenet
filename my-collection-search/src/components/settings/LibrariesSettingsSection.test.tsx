// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import type { LibrariesListResponse } from "@/services/internalApi/friends";

type Friend = { id: number; username: string };

const mocks = vi.hoisted(() => ({
  libraries: {
    data: undefined as unknown,
    isPending: false,
    isError: false,
    error: null as Error | null,
  },
  defaultFriend: null as Friend | null,
  isSaving: false,
  setFriend: vi.fn(),
  addFriend: vi.fn(),
  handleRemoveFriend: vi.fn(),
  syncMutate: vi.fn(),
  syncIsPending: false,
  imports: [] as unknown[],
  importsOptions: undefined as unknown,
  setDiscogsSyncOpen: vi.fn(),
  setDiscogsSyncImportId: vi.fn(),
  verifyMutateAsync: vi.fn(),
  verifyIsPending: false,
  cleanupMutateAsync: vi.fn(),
  scope: {
    data: { scope: "library" } as unknown,
    isPending: false,
    error: null as Error | null,
  },
  updateMutate: vi.fn(),
  updateIsPending: false,
  toast: vi.fn(),
  lookup: vi.fn(),
  settingsMutate: vi.fn(),
}));

vi.mock("@/hooks/useLibraries", () => ({
  useLibrariesQuery: () => mocks.libraries,
  useDiscogsUserLookup: (username: string | null) => mocks.lookup(username),
  useUpdateLibrarySettings: () => ({ mutate: mocks.settingsMutate }),
}));
vi.mock("@/providers/UsernameProvider", () => ({
  useUsername: () => ({
    friend: mocks.defaultFriend,
    setFriend: mocks.setFriend,
    isSaving: mocks.isSaving,
  }),
}));
vi.mock("@/hooks/useFriendsQuery", () => ({
  useFriendsQuery: () => ({ addFriend: mocks.addFriend }),
}));
vi.mock("@/hooks/useFriendsSync", () => ({
  useFriendsSync: () => ({ handleRemoveFriend: mocks.handleRemoveFriend }),
}));
vi.mock("@/hooks/useDiscogsImports", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useDiscogsImports")>()),
  useDiscogsImportsQuery: (options: unknown) => {
    mocks.importsOptions = options;
    return { data: { imports: mocks.imports } };
  },
  useStartDiscogsImport: () => ({ mutate: mocks.syncMutate, isPending: mocks.syncIsPending }),
}));
vi.mock("@/providers/SettingsDialogProvider", () => ({
  useSettingsDialogs: () => ({
    setDiscogsSyncOpen: mocks.setDiscogsSyncOpen,
    setDiscogsSyncImportId: mocks.setDiscogsSyncImportId,
  }),
}));
vi.mock("@/hooks/useDiscogsQuery", () => ({
  useVerifyManifests: () => ({
    mutateAsync: mocks.verifyMutateAsync,
    isPending: mocks.verifyIsPending,
  }),
  useCleanupManifests: () => ({ mutateAsync: mocks.cleanupMutateAsync, isPending: false }),
}));
vi.mock("@/hooks/useSuggestionScope", () => ({
  useRecommendationSettingsQuery: () => mocks.scope,
  useUpdateRecommendationSettings: () => ({
    mutate: mocks.updateMutate,
    isPending: mocks.updateIsPending,
  }),
}));
vi.mock("@/components/ui/toaster", () => ({ toaster: { create: mocks.toast } }));

import LibrariesSettingsSection, {
  AddLibraryButton,
  AddLibraryHeaderButton,
  AddLibraryProvider,
} from "./LibrariesSettingsSection";

const LIBRARIES: LibrariesListResponse = {
  account_username: "owner",
  discogs_token_set: true,
  results: [
    {
      id: 1,
      username: "owner",
      is_account: true,
      release_count: 412,
      last_synced_at: "2026-10-01T12:00:00.000Z",
      import_wantlist: false,
      track_market: false,
      bandcamp_lookup: false,
    },
    {
      id: 2,
      username: "collector-2",
      is_account: false,
      release_count: 1233,
      last_synced_at: null,
      import_wantlist: false,
      track_market: false,
      bandcamp_lookup: false,
    },
  ],
};

function Section() {
  return (
    <AddLibraryProvider>
      <AddLibraryButton />
      <AddLibraryHeaderButton />
      <LibrariesSettingsSection />
    </AddLibraryProvider>
  );
}

const importOf = (username: string, patch: Record<string, unknown> = {}) => ({
  id: 7,
  username,
  status: "running",
  phase: "listing",
  found: 0,
  total: null,
  fetched: 0,
  added: 0,
  removed: 0,
  failed_releases: 0,
  last_error: null,
  attempts: 1,
  stalled: false,
  created_at: "2026-11-24T10:00:00.000Z",
  started_at: null,
  updated_at: "2026-11-24T10:00:00.000Z",
  finished_at: null,
  ...patch,
});

const rows = () => screen.getAllByTestId("library-row");
const row = (name: string) => rows().find((r) => within(r).queryByText(name))!;
const button = (scope: HTMLElement, name: string | RegExp) =>
  within(scope).getByRole("button", { name, hidden: true }) as HTMLButtonElement;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.libraries = { data: LIBRARIES, isPending: false, isError: false, error: null };
  mocks.defaultFriend = { id: 2, username: "collector-2" };
  mocks.isSaving = false;
  mocks.syncIsPending = false;
  mocks.verifyIsPending = false;
  mocks.imports = [];
  mocks.scope = { data: { scope: "library" }, isPending: false, error: null };
  mocks.updateIsPending = false;
  mocks.verifyMutateAsync.mockResolvedValue({ summary: { totalManifests: 0 }, results: [] });
  mocks.lookup.mockReturnValue({ data: undefined, isFetching: false, isError: false });
  mocks.addFriend.mockResolvedValue(undefined);
});

describe("LibrariesSettingsSection: the list", () => {
  it("lists your account first with its chip, releases and last sync, and no remove", () => {
    renderWithProviders(<Section />);
    const account = rows()[0];
    expect(within(account).getByText("owner")).toBeTruthy();
    expect(within(account).getByText("Your account")).toBeTruthy();
    expect(within(account).getByText("Your Discogs account, set on the server")).toBeTruthy();
    expect(within(account).getByText("412")).toBeTruthy();
    expect(account.textContent).toContain("412 releases · synced");
    expect(within(account).queryByRole("button", { name: /Remove/, hidden: true })).toBeNull();
    expect(button(account, "Sync owner")).toBeTruthy();
    expect(button(account, "Make default")).toBeTruthy();
  });

  it("marks the default library and offers no Make default on it", () => {
    renderWithProviders(<Section />);
    const friend = row("collector-2");
    expect(within(friend).getByText("Default")).toBeTruthy();
    expect(within(friend).getByText("A friend’s collection")).toBeTruthy();
    expect(within(friend).getByText("1,233")).toBeTruthy();
    expect(within(friend).getByText("Never")).toBeTruthy();
    expect(friend.textContent).toContain("1,233 releases · never synced");
    expect(within(friend).queryByRole("button", { name: "Make default", hidden: true })).toBeNull();
    expect(button(friend, "Remove collector-2")).toBeTruthy();
  });

  it("lists the server's account before its first sync, with sync only", () => {
    mocks.libraries.data = { ...LIBRARIES, results: [LIBRARIES.results[1]] };
    renderWithProviders(<Section />);
    const account = rows()[0];
    expect(within(account).getByText("owner")).toBeTruthy();
    expect(within(account).getByText("Not synced")).toBeTruthy();
    expect(account.textContent).toContain("Not synced yet");
    expect(
      within(account).queryByRole("button", { name: "Make default", hidden: true }),
    ).toBeNull();
    expect(screen.getByText(/Sync owner once to make it a library/)).toBeTruthy();
  });

  it("shows skeletons while loading", () => {
    mocks.libraries = { data: undefined, isPending: true, isError: false, error: null };
    renderWithProviders(<Section />);
    expect(screen.queryAllByTestId("library-row")).toHaveLength(0);
    expect(screen.getByRole("list", { name: "Libraries", hidden: true }).children).toHaveLength(3);
  });

  it("says why when the list fails to load", () => {
    mocks.libraries = {
      data: undefined,
      isPending: false,
      isError: true,
      error: new Error("db down"),
    };
    renderWithProviders(<Section />);
    expect(screen.getByText("Couldn't load your libraries: db down")).toBeTruthy();
  });

  it("invites adding one when there are none", () => {
    mocks.libraries.data = { account_username: null, discogs_token_set: false, results: [] };
    mocks.defaultFriend = null;
    renderWithProviders(<Section />);
    expect(screen.getByText("No libraries yet. Add one to start syncing.")).toBeTruthy();
  });
});

describe("LibrariesSettingsSection: Make default", () => {
  it("saves at once, says so, and UNDO restores the previous default", async () => {
    const { user, rerender } = renderWithProviders(<Section />);
    await user.click(button(rows()[0], "Make default"));
    expect(mocks.setFriend).toHaveBeenCalledWith({ id: 1, username: "owner" });

    mocks.defaultFriend = { id: 1, username: "owner" };
    rerender(<Section />);
    const status = screen.getByTestId("saved-status");
    expect(status.textContent).toContain("Default set to owner · Saved");

    await user.click(within(status).getByRole("button", { name: "Undo" }));
    expect(mocks.setFriend).toHaveBeenLastCalledWith({ id: 2, username: "collector-2" });
    expect(screen.queryByTestId("saved-status")).toBeNull();
  });

  it("waits for the save before saying Saved", async () => {
    const { user, rerender } = renderWithProviders(<Section />);
    await user.click(button(rows()[0], "Make default"));
    mocks.isSaving = true;
    rerender(<Section />);
    expect(screen.queryByTestId("saved-status")).toBeNull();
  });
});

describe("LibrariesSettingsSection: sync", () => {
  it("syncs the account through the server default, with the progress dialog", async () => {
    const { user } = renderWithProviders(<Section />);
    await user.click(button(rows()[0], "Sync owner"));
    await waitFor(() =>
      expect(mocks.syncMutate).toHaveBeenCalledWith(
        undefined,
        expect.objectContaining({ onSettled: expect.any(Function) }),
      ),
    );
    // The queued import's log opens in the dialog.
    const options = mocks.syncMutate.mock.calls[0][1];
    options.onSuccess({ import: importOf("owner", { id: 12 }), created: true });
    expect(mocks.setDiscogsSyncImportId).toHaveBeenCalledWith(12);
    expect(mocks.setDiscogsSyncOpen).toHaveBeenCalledWith(true);
  });

  it("says when an import could not be queued", async () => {
    const { user } = renderWithProviders(<Section />);
    await user.click(button(rows()[0], "Sync owner"));
    await waitFor(() => expect(mocks.syncMutate).toHaveBeenCalled());
    act(() => mocks.syncMutate.mock.calls[0][1].onError(new Error("Too many requests")));
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Sync failed to start", description: "Too many requests" }),
    );
  });

  it("shows an import already running after a reload, or from another device, and offers no second", () => {
    mocks.imports = [importOf("Collector-2", { phase: "fetching", total: 40, fetched: 3 })];
    renderWithProviders(<Section />);
    expect(within(row("collector-2")).getAllByText("Fetching 3 of 40")).toHaveLength(2);
    expect(button(row("collector-2"), "Sync collector-2").disabled).toBe(true);
    // Another library can still queue its own.
    expect(button(row("owner"), "Sync owner").disabled).toBe(false);
    expect(mocks.importsOptions).toEqual({ idlePollMs: 15_000 });
  });

  it("shows nothing for a library whose last import ended", () => {
    mocks.imports = [importOf("collector-2", { status: "failed" })];
    renderWithProviders(<Section />);
    expect(within(row("collector-2")).queryByText("Sync failed")).toBeNull();
    expect(button(row("collector-2"), "Sync collector-2").disabled).toBe(false);
  });

  it("shows the syncing row's progress", async () => {
    const { user, rerender } = renderWithProviders(<Section />);
    await user.click(button(row("collector-2"), "Sync collector-2"));
    await waitFor(() => expect(mocks.syncMutate).toHaveBeenCalled());

    mocks.imports = [importOf("collector-2", { found: 2 })];
    rerender(<Section />);
    expect(within(row("collector-2")).getAllByText("Reading collection · 2 found")).toHaveLength(2);
    expect(within(row("owner")).queryByText(/Reading collection/)).toBeNull();
  });

  it("shows the account's progress on its own row", async () => {
    const { user, rerender } = renderWithProviders(<Section />);
    await user.click(button(row("owner"), "Sync owner"));
    await waitFor(() => expect(mocks.syncMutate).toHaveBeenCalled());
    mocks.syncIsPending = true;
    mocks.imports = [];
    rerender(<Section />);
    expect(within(row("owner")).getAllByText("Starting sync")).toHaveLength(2);
    expect(within(row("collector-2")).queryByText("Starting sync")).toBeNull();
  });

  it("says Checking while manifests are verified", async () => {
    let resolve: (v: unknown) => void = () => {};
    mocks.verifyMutateAsync.mockReturnValue(new Promise((r) => (resolve = r)));
    const { user, rerender } = renderWithProviders(<Section />);
    await user.click(button(row("collector-2"), "Sync collector-2"));
    mocks.verifyIsPending = true;
    rerender(<Section />);
    expect(within(row("collector-2")).getAllByText("Checking")).toHaveLength(2);
    await act(async () => resolve({ summary: { totalManifests: 0 }, results: [] }));
  });

  it("continues past manifest verification on request", async () => {
    mocks.verifyMutateAsync.mockResolvedValue({ summary: { totalManifests: 1 }, results: [] });
    const { user } = renderWithProviders(<Section />);
    await user.click(button(row("collector-2"), "Sync collector-2"));
    const dialog = await screen.findByRole("dialog", { name: "Manifest Verification" });
    expect(mocks.syncMutate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Proceed with Sync" }));
    expect(mocks.syncMutate).toHaveBeenCalledWith("collector-2", expect.anything());
  });

  it("starts nothing when verification is cancelled", async () => {
    mocks.verifyMutateAsync.mockResolvedValue({ summary: { totalManifests: 1 }, results: [] });
    const { user } = renderWithProviders(<Section />);
    await user.click(button(row("collector-2"), "Sync collector-2"));
    const dialog = await screen.findByRole("dialog", { name: "Manifest Verification" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.syncMutate).not.toHaveBeenCalled();
  });

  it("cleans manifests up, then syncs", async () => {
    mocks.verifyMutateAsync.mockResolvedValue({
      summary: { totalManifests: 1 },
      results: [
        { username: "collector-2", totalReleaseIds: 2, missingFiles: ["9"], validFiles: [] },
      ],
    });
    mocks.cleanupMutateAsync.mockResolvedValue({ summary: { totalRemoved: 1 } });
    const { user } = renderWithProviders(<Section />);
    await user.click(button(row("collector-2"), "Sync collector-2"));
    const dialog = await screen.findByRole("dialog", { name: "Manifest Verification" });
    await user.click(within(dialog).getByRole("button", { name: "Clean Up Manifest" }));
    await waitFor(() => expect(mocks.syncMutate).toHaveBeenCalled());
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Manifest Cleaned" }),
    );
  });

  it("reports a failed cleanup", async () => {
    mocks.verifyMutateAsync.mockResolvedValueOnce({
      summary: { totalManifests: 1 },
      results: [
        { username: "collector-2", totalReleaseIds: 2, missingFiles: ["9"], validFiles: [] },
      ],
    });
    mocks.cleanupMutateAsync.mockRejectedValue(new Error("disk full"));
    const { user } = renderWithProviders(<Section />);
    await user.click(button(row("collector-2"), "Sync collector-2"));
    const dialog = await screen.findByRole("dialog", { name: "Manifest Verification" });
    await user.click(within(dialog).getByRole("button", { name: "Clean Up Manifest" }));
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Cleanup Failed", description: "disk full" }),
      ),
    );
  });

  it("reports a failed verification", async () => {
    const { user } = renderWithProviders(<Section />);
    mocks.verifyMutateAsync.mockRejectedValueOnce("offline");
    await user.click(button(row("owner"), "Sync owner"));
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Verification Failed", description: "Unknown error" }),
      ),
    );
  });
});

describe("LibrariesSettingsSection: remove", () => {
  it("asks before removing a library", async () => {
    const { user } = renderWithProviders(<Section />);
    await user.click(button(row("collector-2"), "Remove collector-2"));
    const dialog = await screen.findByRole("alertdialog", { name: "Remove collector-2" });
    expect(mocks.handleRemoveFriend).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Remove library" }));
    expect(mocks.handleRemoveFriend).toHaveBeenCalledWith("collector-2");
  });

  it("removes nothing when the prompt is cancelled", async () => {
    const { user } = renderWithProviders(<Section />);
    await user.click(button(row("collector-2"), "Remove collector-2"));
    const dialog = await screen.findByRole("alertdialog", { name: "Remove collector-2" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(mocks.handleRemoveFriend).not.toHaveBeenCalled();
  });
});

describe("LibrariesSettingsSection: Import wantlist (#1384)", () => {
  const wantlistSwitch = (name: string) =>
    within(row(name)).getByRole("checkbox", {
      name: "Import wantlist",
      hidden: true,
    }) as HTMLInputElement;

  it("is offered on every library, off by default, and saves the library's choice", async () => {
    const { user } = renderWithProviders(<Section />);
    expect(wantlistSwitch("owner").checked).toBe(false);
    expect(wantlistSwitch("collector-2").checked).toBe(false);
    await user.click(wantlistSwitch("collector-2"));
    expect(mocks.settingsMutate).toHaveBeenCalledWith(
      { friendId: 2, importWantlist: true },
      expect.objectContaining({ onError: expect.any(Function) }),
    );
  });

  it("shows a library that has it on, and says when a save fails", async () => {
    mocks.libraries = {
      data: {
        ...LIBRARIES,
        results: LIBRARIES.results.map((l) => (l.id === 1 ? { ...l, import_wantlist: true } : l)),
      },
      isPending: false,
      isError: false,
      error: null,
    };
    const { user } = renderWithProviders(<Section />);
    expect(wantlistSwitch("owner").checked).toBe(true);
    await user.click(wantlistSwitch("owner"));
    expect(mocks.settingsMutate).toHaveBeenCalledWith(
      { friendId: 1, importWantlist: false },
      expect.anything(),
    );
    const { onError } = mocks.settingsMutate.mock.calls[0][1] as { onError: (e: Error) => void };
    onError(new Error("nope"));
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "error", description: "nope" }),
    );
  });

  it("can't be switched on before the account's first sync", () => {
    mocks.libraries = {
      data: { account_username: "owner", discogs_token_set: true, results: [] },
      isPending: false,
      isError: false,
      error: null,
    };
    renderWithProviders(<Section />);
    expect(wantlistSwitch("owner").disabled).toBe(true);
  });
});

describe("LibrariesSettingsSection: Track Discogs prices (#1396)", () => {
  const marketSwitch = (name: string) =>
    within(row(name)).getByRole("checkbox", {
      name: "Track Discogs prices",
      hidden: true,
    }) as HTMLInputElement;

  it("is offered on every library, off by default, and saves the library's choice", async () => {
    const { user } = renderWithProviders(<Section />);
    expect(marketSwitch("owner").checked).toBe(false);
    await user.click(marketSwitch("collector-2"));
    expect(mocks.settingsMutate).toHaveBeenCalledWith(
      { friendId: 2, trackMarket: true },
      expect.objectContaining({ onError: expect.any(Function) }),
    );
    const { onError } = mocks.settingsMutate.mock.calls[0][1] as { onError: (e: Error) => void };
    onError(new Error("nope"));
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Couldn't save the price setting", description: "nope" }),
    );
  });

  it("shows a library that has it on, and explains the setting", async () => {
    mocks.libraries = {
      data: {
        ...LIBRARIES,
        results: LIBRARIES.results.map((l) => (l.id === 1 ? { ...l, track_market: true } : l)),
      },
      isPending: false,
      isError: false,
      error: null,
    };
    const { user } = renderWithProviders(<Section />);
    expect(marketSwitch("owner").checked).toBe(true);
    await user.click(marketSwitch("owner"));
    expect(mocks.settingsMutate).toHaveBeenCalledWith(
      { friendId: 1, trackMarket: false },
      expect.anything(),
    );
    expect(screen.getByText(/Track Discogs prices: once a week/)).toBeTruthy();
  });

  it("can't be switched on before the account's first sync", () => {
    mocks.libraries = {
      data: { account_username: "owner", discogs_token_set: true, results: [] },
      isPending: false,
      isError: false,
      error: null,
    };
    renderWithProviders(<Section />);
    expect(marketSwitch("owner").disabled).toBe(true);
  });
});

describe("LibrariesSettingsSection: add", () => {
  it("opens the modal from either header button, adds, and syncs the new row quietly", async () => {
    mocks.lookup.mockImplementation((username: string | null) => ({
      data: username ? { username, found: true, release_count: 5 } : undefined,
      isFetching: false,
      isError: false,
    }));
    const { user } = renderWithProviders(<Section />);
    await user.click(screen.getAllByRole("button", { name: /Add library/, hidden: true })[1]);
    const dialog = await screen.findByRole("dialog", { name: "Add a library" });
    await user.type(within(dialog).getByRole("textbox"), "collector-5");
    await user.click(within(dialog).getByRole("button", { name: "Look up" }));
    await user.click(within(dialog).getByRole("button", { name: "Add and sync" }));

    expect(mocks.addFriend).toHaveBeenCalledWith("collector-5");
    await waitFor(() =>
      expect(mocks.syncMutate).toHaveBeenCalledWith("collector-5", expect.anything()),
    );
    // The new row shows its own progress: no dialog.
    mocks.syncMutate.mock.calls[0][1].onSuccess({ import: importOf("collector-5"), created: true });
    expect(mocks.setDiscogsSyncOpen).not.toHaveBeenCalled();
  });

  it("opens from the desktop ADD LIBRARY button", async () => {
    const { user } = renderWithProviders(<Section />);
    await user.click(screen.getAllByRole("button", { name: /Add library/, hidden: true })[0]);
    expect(await screen.findByRole("dialog", { name: "Add a library" })).toBeTruthy();
  });

  it("needs its provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderWithProviders(<AddLibraryButton />)).toThrow(/AddLibraryProvider/);
  });
});

describe("LibrariesSettingsSection: Suggestions", () => {
  it("names the default library and saves its scope", async () => {
    const { user } = renderWithProviders(<Section />);
    const block = screen.getByTestId("suggestions-block");
    expect(block.textContent).toContain("come from for collector-2.");
    await user.click(within(block).getByText("All libraries"));
    expect(mocks.updateMutate).toHaveBeenCalledWith(
      { friend_id: 2, scope: "all" },
      expect.objectContaining({ onError: expect.any(Function) }),
    );
    const { onError } = mocks.updateMutate.mock.calls[0][1];
    onError(new Error("nope"));
    onError("nope");
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Failed to save suggestion scope", description: "nope" }),
    );
  });

  it("falls back to the default scope when none is saved", () => {
    mocks.scope = { data: undefined, isPending: false, error: null };
    mocks.updateIsPending = true;
    renderWithProviders(<Section />);
    const block = screen.getByTestId("suggestions-block");
    const radio = within(block).getByRole("radio", { name: "This library", hidden: true });
    expect((radio as HTMLInputElement).checked).toBe(true);
  });

  it("waits for the scope, and says when it can't load", () => {
    mocks.scope = { data: undefined, isPending: true, error: null };
    const { rerender } = renderWithProviders(<Section />);
    expect(within(screen.getByTestId("suggestions-block")).queryByRole("radio")).toBeNull();
    mocks.scope = { data: undefined, isPending: false, error: new Error("x") };
    rerender(<Section />);
    expect(screen.getByText("Failed to load the suggestion scope.")).toBeTruthy();
  });

  it("has no control until there is a default library", () => {
    mocks.defaultFriend = null;
    renderWithProviders(<Section />);
    const block = screen.getByTestId("suggestions-block");
    expect(block.textContent).toContain("come from for the default library.");
    expect(within(block).queryByRole("radio", { hidden: true })).toBeNull();
  });
});

describe("LibrariesSettingsSection: Bandcamp lookup (#1397)", () => {
  const bandcampSwitch = (name: string) =>
    within(row(name)).getByRole("checkbox", {
      name: "Look up Bandcamp (unofficial)",
      hidden: true,
    }) as HTMLInputElement;

  it("is its own switch, off by default, and saves the library's choice", async () => {
    const { user } = renderWithProviders(<Section />);
    expect(bandcampSwitch("owner").checked).toBe(false);
    await user.click(bandcampSwitch("collector-2"));
    expect(mocks.settingsMutate).toHaveBeenCalledWith(
      { friendId: 2, bandcampLookup: true },
      expect.objectContaining({ onError: expect.any(Function) }),
    );
    const { onError } = mocks.settingsMutate.mock.calls[0][1] as { onError: (e: Error) => void };
    onError(new Error("nope"));
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Couldn't save the Bandcamp setting", description: "nope" }),
    );
    expect(
      screen.getAllByText(/Look up Bandcamp \(unofficial\): once a week/).length,
    ).toBeGreaterThan(0);
  });

  it("can't be switched on before the account's first sync", () => {
    mocks.libraries = {
      data: { account_username: "owner", discogs_token_set: true, results: [] },
      isPending: false,
      isError: false,
      error: null,
    };
    renderWithProviders(<Section />);
    expect(bandcampSwitch("owner").disabled).toBe(true);
  });
});
