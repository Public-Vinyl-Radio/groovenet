// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import FormDialog from "./FormDialog";

describe("FormDialog (#1446)", () => {
  it("pads the body and offers Cancel plus a solid primary action", async () => {
    const onOpenChange = vi.fn();
    const onClick = vi.fn();
    const { user } = renderWithProviders(
      <FormDialog
        open
        onOpenChange={onOpenChange}
        title="Edit thing"
        primary={{ label: "Save", onClick }}
      >
        <p>Body</p>
      </FormDialog>,
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("Edit thing")).toBeTruthy();
    expect(dialog.getByText("Body")).toBeTruthy();
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(onClick).toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("locks Cancel and the primary action while busy, and disables the primary on request", async () => {
    renderWithProviders(
      <FormDialog
        open
        onOpenChange={vi.fn()}
        title="Busy"
        busy
        primary={{ label: "Save", onClick: vi.fn(), disabled: true }}
      >
        <p>Body</p>
      </FormDialog>,
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect((dialog.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    // While loading the label is replaced by a spinner; the primary is the last button.
    expect(dialog.getAllByRole("button").at(-1)!.hasAttribute("disabled")).toBe(true);
  });

  it("shows just a labelled close button when there is no primary action", async () => {
    const { user } = renderWithProviders(
      <FormDialog open onOpenChange={vi.fn()} title="Done" cancelLabel="Done">
        <p>Body</p>
      </FormDialog>,
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("button", { name: "Done" })).toBeTruthy();
    await user.click(dialog.getByRole("button", { name: "Done" }));
  });
});
