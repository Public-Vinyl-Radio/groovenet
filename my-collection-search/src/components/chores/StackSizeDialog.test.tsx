// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import StackSizeDialog from "./StackSizeDialog";

function setup(onConfirm = vi.fn().mockResolvedValue(undefined)) {
  const onOpenChange = vi.fn();
  const view = renderWithProviders(
    <StackSizeDialog
      open
      onOpenChange={onOpenChange}
      title="CUSTOM STACK SIZE"
      description="How many."
      initialSize={12}
      confirmLabel="PULL STACK"
      onConfirm={onConfirm}
    />,
  );
  return { ...view, onConfirm, onOpenChange };
}

const field = () => screen.getByLabelText("Records in the stack") as HTMLInputElement;

describe("StackSizeDialog", () => {
  it("starts at the given size and confirms on Enter", async () => {
    const { onConfirm, onOpenChange } = setup();
    expect(field().value).toBe("12");
    fireEvent.change(field(), { target: { value: "30" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(30));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("ignores other keys and closes on cancel", async () => {
    const { user, onConfirm, onOpenChange } = setup();
    fireEvent.keyDown(field(), { key: "a" });
    expect(onConfirm).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "CANCEL" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows a refusal, Error or not, and stays open", async () => {
    const onConfirm = vi.fn().mockRejectedValueOnce(new Error("Nothing to pull"));
    const { user, onOpenChange } = setup(onConfirm);
    await user.click(screen.getByRole("button", { name: "PULL STACK" }));
    expect(await screen.findByText("Nothing to pull")).toBeTruthy();

    onConfirm.mockRejectedValueOnce("offline");
    await user.click(screen.getByRole("button", { name: "PULL STACK" }));
    expect(await screen.findByText("offline")).toBeTruthy();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
