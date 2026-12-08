// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
const household = vi.hoisted(() => vi.fn());
vi.mock("@/providers/HouseholdProvider", () => ({ useHousehold: household }));
import ProfileSwitchButton from "./ProfileSwitchButton";
const profiles = [
  { id: "one", name: "Adam", is_owner: true },
  { id: "two", name: "Sam", is_owner: false },
];
beforeEach(() => household.mockReset());
describe("profile switch button", () => {
  it.each([undefined, { users: profiles.slice(0, 1) }])(
    "hides for a sole profile and while loading",
    (data) => {
      household.mockReturnValue({ data });
      renderWithProviders(<ProfileSwitchButton />);
      expect(screen.queryByRole("button")).toBeNull();
    },
  );
  it.each([profiles[0], null])("opens the picker in one click for %j", async (current) => {
    const switchProfile = vi.fn();
    household.mockReturnValue({ data: { users: profiles, current }, switchProfile });
    const { user } = renderWithProviders(<ProfileSwitchButton />);
    expect(screen.getByText(current?.name ?? "Profile")).toBeTruthy();
    const button = screen.getByRole("button", {
      name: `Switch profile, current: ${current?.name ?? "Profile"}`,
    });
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    await user.click(button);
    expect(switchProfile).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menuitem")).toBeNull();
  });
});

it("keeps a collapsed sidebar compact", () => {
  household.mockReturnValue({ data: { users: profiles, current: profiles[0] } });
  renderWithProviders(<ProfileSwitchButton compact />);
  expect(screen.queryByText("Adam")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Switch profile, current: Adam" }).getAttribute("title"),
  ).toBe("Adam");
});

describe("with the real household provider", () => {
  it("opens the picker, and Esc closes it with focus back on the button", async () => {
    vi.resetModules();
    vi.doUnmock("@/providers/HouseholdProvider");
    vi.doMock("@/services/internalApi/profiles", () => ({
      profilesApi: {
        list: async () => ({ users: profiles, current: profiles[0], selected: true }),
        select: vi.fn(),
      },
    }));
    const { HouseholdProvider } = await import("@/providers/HouseholdProvider");
    const { default: Button } = await import("./ProfileSwitchButton");
    const { user } = renderWithProviders(
      <HouseholdProvider>
        <Button />
      </HouseholdProvider>,
    );
    const button = await screen.findByRole("button", { name: /Switch profile/ });
    await user.click(button);
    expect(await screen.findByRole("dialog", { name: "Who's listening?" })).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
  });
});
