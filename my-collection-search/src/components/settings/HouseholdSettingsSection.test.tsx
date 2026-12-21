// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
const mock = vi.hoisted(() => ({
  household: vi.fn(),
  tokens: vi.fn(),
  create: vi.fn(),
  rename: vi.fn(),
  createToken: vi.fn(),
  revoke: vi.fn(),
}));
vi.mock("@/providers/HouseholdProvider", () => ({ useHousehold: mock.household }));
vi.mock("@/services/internalApi/profiles", () => ({ profilesApi: mock }));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/toaster", () => ({ toaster: { create: toast } }));
import HouseholdSettingsSection from "./HouseholdSettingsSection";
const owner = { id: "owner", name: "Adam", is_owner: true, tailscale_login: null };
const other = { id: "other", name: "Sam", is_owner: false, tailscale_login: "sam@example.test" };
const tokens = [
  { id: "t1", user_id: "owner", name: "CLI", scope: "read", last_used_at: null, revoked_at: null },
  {
    id: "t4",
    user_id: "gone",
    name: "Orphan",
    scope: "read",
    last_used_at: null,
    revoked_at: null,
  },
  {
    id: "t3",
    user_id: "other",
    name: "Phone",
    scope: "write",
    last_used_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
    revoked_at: null,
  },
  {
    id: "t2",
    user_id: "missing",
    name: "Old",
    scope: "write",
    last_used_at: "2026-11-24T00:00:00Z",
    revoked_at: "2026-11-24T01:00:00Z",
  },
];
beforeEach(() => {
  vi.resetAllMocks();
  mock.household.mockReturnValue({ data: { current: owner } });
  mock.tokens.mockResolvedValue({ users: [owner, other], tokens });
});
describe("household settings", () => {
  it.each([false, true])("allows only owner management, tokens=%s", (tokens) => {
    mock.household.mockReturnValue({});
    renderWithProviders(<HouseholdSettingsSection tokens={tokens} />);
    expect(screen.getByText(/Only the owner/)).toBeTruthy();
    expect(mock.tokens).not.toHaveBeenCalled();
  });
  it("handles loading and discovery errors", async () => {
    mock.tokens.mockRejectedValue(new Error("Cannot load profiles"));
    renderWithProviders(<HouseholdSettingsSection />);
    expect(screen.getByRole("status").textContent).toBe("Loading…");
    expect((await screen.findByRole("alert")).textContent).toBe("Cannot load profiles");
  });
  const dialog = () => within(screen.getByRole("dialog"));
  const confirm = () => within(screen.getByRole("alertdialog"));
  const row = (name: string) => screen.getByText(name).closest("li") as HTMLElement;

  it("lists profiles with Owner and You tags, and a Tailscale login only where set", async () => {
    renderWithProviders(<HouseholdSettingsSection />);
    await screen.findByRole("list", { name: "Profiles" });
    expect(within(row("Adam")).getByText("Owner")).toBeTruthy();
    expect(within(row("Adam")).getByText("You")).toBeTruthy();
    expect(within(row("Adam")).queryByText(/@/)).toBeNull();
    expect(within(row("Sam")).queryByText("Owner")).toBeNull();
    expect(within(row("Sam")).queryByText("You")).toBeNull();
    expect(within(row("Sam")).getByText("sam@example.test")).toBeTruthy();
    // No always-open forms: nothing to type into until a dialog opens.
    expect(screen.queryByRole("textbox")).toBeNull();
  });
  it("adds a profile in the dialog, with an optional tailnet login", async () => {
    const { user } = renderWithProviders(<HouseholdSettingsSection />);
    await user.click(await screen.findByRole("button", { name: "Add profile" }));
    const add = dialog().getByRole("button", { name: "Add profile" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    await user.type(dialog().getByRole("textbox", { name: "Profile name" }), "Guest");
    await user.type(
      dialog().getByRole("textbox", { name: /Tailscale login/ }),
      "guest@example.test",
    );
    expect(dialog().getByText(/Selects this profile automatically/)).toBeTruthy();
    await user.click(add);
    await waitFor(() => expect(mock.create).toHaveBeenCalledWith("Guest", "guest@example.test"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Profile added" }));
  });
  it("adds a profile without a mapping and keeps the dialog open on a failure", async () => {
    mock.create.mockRejectedValueOnce(new Error("Unable to add")).mockResolvedValueOnce({});
    const { user } = renderWithProviders(<HouseholdSettingsSection />);
    await user.click(await screen.findByRole("button", { name: "Add profile" }));
    await user.type(dialog().getByRole("textbox", { name: "Profile name" }), "Guest{Enter}");
    expect((await screen.findByRole("alert")).textContent).toBe("Unable to add");
    expect(mock.create).toHaveBeenCalledWith("Guest", null);
    await user.click(dialog().getByRole("button", { name: "Add profile" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
  it("edits a profile, clearing its mapping, and shows save failures", async () => {
    mock.rename.mockRejectedValueOnce(new Error("Name unavailable")).mockResolvedValueOnce({});
    const { user } = renderWithProviders(<HouseholdSettingsSection />);
    await user.click(await screen.findByRole("button", { name: "Edit Sam" }));
    const name = dialog().getByRole("textbox", { name: "Profile name" });
    expect((name as HTMLInputElement).value).toBe("Sam");
    await user.clear(name);
    await user.type(name, "Sammy");
    await user.clear(dialog().getByRole("textbox", { name: /Tailscale login/ }));
    await user.click(dialog().getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Name unavailable");
    expect(mock.rename).toHaveBeenCalledWith("other", "Sammy", null);
    await user.click(dialog().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Profile saved" }));
  });
  it("closes the dialog with Cancel or Escape without saving", async () => {
    const { user } = renderWithProviders(<HouseholdSettingsSection />);
    await user.click(await screen.findByRole("button", { name: "Edit Sam" }));
    await user.type(dialog().getByRole("textbox", { name: "Profile name" }), "x");
    await user.click(dialog().getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Edit Sam" }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mock.rename).not.toHaveBeenCalled();
  });

  it("lists active tokens with profile, relative last use and scope, and hides revoked ones", async () => {
    renderWithProviders(<HouseholdSettingsSection tokens />);
    await screen.findByRole("list", { name: "API tokens" });
    expect(within(row("CLI")).getByText("read")).toBeTruthy();
    expect(within(row("CLI")).getByText(/Adam/)).toBeTruthy();
    expect(within(row("CLI")).getByText("Never used")).toBeTruthy();
    const used = within(row("Phone")).getByText("Last used 2 hours ago");
    expect(used.getAttribute("title")).toBeTruthy();
    expect(screen.queryByText("Old")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Revoke Old" })).toBeNull();
  });
  it("shows revoked tokens muted under a toggle", async () => {
    const { user } = renderWithProviders(<HouseholdSettingsSection tokens />);
    await user.click(await screen.findByRole("button", { name: "Show revoked (1)" }));
    expect(within(row("Old")).getByText("Revoked")).toBeTruthy();
    expect(within(row("Old")).queryByRole("button")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Hide revoked" }));
    expect(screen.queryByText("Old")).toBeNull();
  });
  it("says so when no token is active and omits the toggle without revoked ones", async () => {
    mock.tokens.mockResolvedValue({ users: [owner, other], tokens: [] });
    renderWithProviders(<HouseholdSettingsSection tokens />);
    expect(await screen.findByText("No active tokens.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Show revoked/ })).toBeNull();
  });
  it("creates a token in a dialog, shows the secret and QR there, and drops them on Done", async () => {
    mock.createToken.mockResolvedValue({ token: "one-time-secret" });
    const { user } = renderWithProviders(<HouseholdSettingsSection tokens />);
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await user.click(await screen.findByRole("button", { name: "New token" }));
    await user.type(dialog().getByRole("textbox", { name: "Token name" }), "Agent");
    await user.click(dialog().getByRole("button", { name: "Create token" }));
    const secret = await screen.findByRole("textbox", { name: "New API token" });
    expect((secret as HTMLInputElement).value).toBe("one-time-secret");
    expect(mock.createToken).toHaveBeenCalledWith("Agent", "owner", "read");
    expect(screen.getByRole("img", { name: /QR code/ }).querySelector("svg")).toBeTruthy();
    expect(screen.getByText(/pairs as Adam with read access/)).toBeTruthy();
    await user.click(secret);
    await user.click(dialog().getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("one-time-secret");
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Token copied" })),
    );
    await user.click(dialog().getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("img", { name: /QR code/ })).toBeNull();
    expect(screen.queryByDisplayValue("one-time-secret")).toBeNull();
    await user.click(screen.getByRole("button", { name: "New token" }));
    expect(screen.queryByRole("textbox", { name: "New API token" })).toBeNull();
  });
  it("reports when the token could not be copied", async () => {
    mock.createToken.mockResolvedValue({ token: "secret" });
    const { user } = renderWithProviders(<HouseholdSettingsSection tokens />);
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    await user.click(await screen.findByRole("button", { name: "New token" }));
    await user.type(dialog().getByRole("textbox", { name: "Token name" }), "Agent{Enter}");
    await user.click(
      await within(await screen.findByRole("dialog")).findByRole("button", { name: "Copy" }),
    );
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Couldn't copy the token" }),
      ),
    );
  });
  it("names the pairing generically when the profile is not in the list", async () => {
    mock.household.mockReturnValue({ data: { current: { ...owner, id: "ghost" } } });
    mock.createToken.mockResolvedValue({ token: "secret" });
    const { user } = renderWithProviders(<HouseholdSettingsSection tokens />);
    await user.click(await screen.findByRole("button", { name: "New token" }));
    await user.type(dialog().getByRole("textbox", { name: "Token name" }), "Agent");
    await user.click(dialog().getByRole("button", { name: "Create token" }));
    expect(await screen.findByText(/pairs as this profile with read access/)).toBeTruthy();
  });
  it("picks another profile and scope, and reports a create failure", async () => {
    mock.createToken.mockRejectedValue(new Error("Cannot create token"));
    const { user } = renderWithProviders(<HouseholdSettingsSection tokens />);
    await user.click(await screen.findByRole("button", { name: "New token" }));
    await user.type(dialog().getByRole("textbox", { name: "Token name" }), "Listener");
    const [profile, scope] = dialog().getAllByRole("combobox");
    await user.selectOptions(profile, "other");
    await user.selectOptions(scope, "ingest");
    await user.click(dialog().getByRole("button", { name: "Create token" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Cannot create token");
    expect(mock.createToken).toHaveBeenCalledWith("Listener", "other", "ingest");
  });
  it("asks before revoking, naming the token and its profile, then hides it", async () => {
    mock.revoke.mockResolvedValue({});
    const { user } = renderWithProviders(<HouseholdSettingsSection tokens />);
    await user.click(await screen.findByRole("button", { name: "Revoke CLI" }));
    expect(confirm().getByText(/CLI \(Adam\) stops working at once/)).toBeTruthy();
    await user.click(confirm().getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(mock.revoke).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Revoke CLI" }));
    await user.click(confirm().getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(mock.revoke).toHaveBeenCalledTimes(1));
    expect(mock.revoke.mock.calls[0][0]).toBe("t1");
  });
  it("keeps the prompt open and shows the error when a revoke fails", async () => {
    mock.revoke.mockRejectedValue(new Error("Cannot revoke"));
    const { user } = renderWithProviders(<HouseholdSettingsSection tokens />);
    await user.click(await screen.findByRole("button", { name: "Revoke Phone" }));
    await user.click(confirm().getByRole("button", { name: "Revoke" }));
    await waitFor(() =>
      expect(screen.getByRole("alert", { hidden: true }).textContent).toBe("Cannot revoke"),
    );
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });
  it("does not submit an empty or already-pending profile or token form", async () => {
    mock.create.mockReturnValue(new Promise(() => {}));
    mock.createToken.mockReturnValue(new Promise(() => {}));
    const { user, unmount } = renderWithProviders(<HouseholdSettingsSection />);
    await user.click(await screen.findByRole("button", { name: "Add profile" }));
    const name = dialog().getByRole("textbox", { name: "Profile name" });
    await user.type(name, "{Enter}");
    expect(mock.create).not.toHaveBeenCalled();
    await user.type(name, "Guest{Enter}{Enter}");
    expect(mock.create).toHaveBeenCalledTimes(1);
    unmount();
    const second = renderWithProviders(<HouseholdSettingsSection tokens />);
    await second.user.click(await screen.findByRole("button", { name: "New token" }));
    const token = dialog().getByRole("textbox", { name: "Token name" });
    await second.user.type(token, "{Enter}");
    expect(mock.createToken).not.toHaveBeenCalled();
    await second.user.type(token, "Agent{Enter}{Enter}");
    expect(mock.createToken).toHaveBeenCalledTimes(1);
  });
  it("names a token whose profile is gone when asking to revoke it", async () => {
    const { user } = renderWithProviders(<HouseholdSettingsSection tokens />);
    await user.click(await screen.findByRole("button", { name: "Revoke Orphan" }));
    expect(confirm().getByText(/Orphan \(unknown profile\) stops working/)).toBeTruthy();
  });
  it("closes the created-token dialog with Escape too", async () => {
    mock.createToken.mockResolvedValue({ token: "secret" });
    const { user } = renderWithProviders(<HouseholdSettingsSection tokens />);
    await user.click(await screen.findByRole("button", { name: "New token" }));
    await user.type(dialog().getByRole("textbox", { name: "Token name" }), "Agent{Enter}");
    await screen.findByRole("textbox", { name: "New API token" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
  it("cancels the New token dialog without creating anything", async () => {
    const { user } = renderWithProviders(<HouseholdSettingsSection tokens />);
    await user.click(await screen.findByRole("button", { name: "New token" }));
    await user.click(dialog().getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mock.createToken).not.toHaveBeenCalled();
  });
});
