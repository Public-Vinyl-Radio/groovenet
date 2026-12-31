// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";

const mocks = vi.hoisted(() => ({
  fetchDownloadProviders: vi.fn(),
  fetchProviderSettings: vi.fn(),
  saveProviderSettings: vi.fn(),
  uploadProviderFile: vi.fn(),
  deleteProviderFile: vi.fn(),
  toast: vi.fn(),
  friend: { id: 2 } as { id: number } | null,
}));
vi.mock("@/services/internalApi/providers", () => ({
  fetchDownloadProviders: mocks.fetchDownloadProviders,
  fetchProviderSettings: mocks.fetchProviderSettings,
  saveProviderSettings: mocks.saveProviderSettings,
  uploadProviderFile: mocks.uploadProviderFile,
  deleteProviderFile: mocks.deleteProviderFile,
}));
vi.mock("@/components/ui/toaster", () => ({ toaster: { create: mocks.toast } }));
vi.mock("@/providers/UsernameProvider", () => ({ useUsername: () => ({ friend: mocks.friend }) }));

import DownloadProvidersSettingsSection from "./DownloadProvidersSettingsSection";

const schema = {
  fields: [
    {
      type: "enum",
      key: "quality",
      label: "Quality",
      help: "How good.",
      default: "best",
      options: [
        { value: "best", label: "Best" },
        { value: "high", label: "High" },
      ],
    },
    { type: "boolean", key: "cover", label: "Save cover", default: false },
    { type: "integer", key: "retries", label: "Retries", default: 3, min: 0, max: 10 },
    { type: "secret_file", key: "cookies", label: "Cookie file", accept: [".txt"] },
  ],
};
const provider = (patch: Record<string, unknown> = {}) => ({
  id: "any-provider",
  name: "Any provider",
  state: "ok",
  health: { state: "ok" },
  settings_schema: schema,
  ...patch,
});
const noFile = { present: false, filename: null, size_bytes: null, updated_at: null };
const form = (patch: Record<string, unknown> = {}) => ({
  provider_id: "any-provider",
  friend_id: 2,
  schema,
  values: { quality: "best", cover: false, retries: 3 },
  files: { cookies: noFile },
  ...patch,
});
const file = (name = "cookies.txt") => new File(["# c"], name, { type: "text/plain" });
const fileInput = () => screen.getByLabelText("Cookie file", { selector: "input" });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.friend = { id: 2 };
  mocks.fetchDownloadProviders.mockResolvedValue({ providers: [provider()] });
  mocks.fetchProviderSettings.mockResolvedValue(form());
});

describe("DownloadProvidersSettingsSection (#1724)", () => {
  it("builds one block from the provider's schema, with its name and state", async () => {
    renderWithProviders(<DownloadProvidersSettingsSection />);
    expect(await screen.findByText("Any provider")).toBeTruthy();
    expect(screen.getByText("ok")).toBeTruthy();
    expect(await screen.findByRole("combobox", { name: "Quality" })).toBeTruthy();
    expect(screen.getByText("How good.")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Save cover" })).toBeTruthy();
    expect(screen.getByRole("spinbutton", { name: "Retries" })).toBeTruthy();
    expect(mocks.fetchProviderSettings).toHaveBeenCalledWith("any-provider", 2);
  });

  it("falls back to each field's default when a value is missing", async () => {
    mocks.fetchProviderSettings.mockResolvedValue(form({ values: {} }));
    renderWithProviders(<DownloadProvidersSettingsSection />);
    expect(
      ((await screen.findByRole("combobox", { name: "Quality" })) as HTMLSelectElement).value,
    ).toBe("best");
    expect((screen.getByRole("spinbutton", { name: "Retries" }) as HTMLInputElement).value).toBe(
      "3",
    );
    expect((screen.getByRole("checkbox", { name: "Save cover" }) as HTMLInputElement).checked).toBe(
      false,
    );
  });

  it("shows only providers that declare settings, with the provider's own detail", async () => {
    mocks.fetchDownloadProviders.mockResolvedValue({
      providers: [
        provider({ detail: "Needs a session." }),
        provider({ id: "bare", name: "Bare provider", settings_schema: undefined }),
      ],
    });
    renderWithProviders(<DownloadProvidersSettingsSection />);
    expect(await screen.findByText("Needs a session.")).toBeTruthy();
    expect(screen.queryByText("Bare provider")).toBeNull();
  });

  it("says so when no provider has settings, and names nothing in particular", async () => {
    mocks.fetchDownloadProviders.mockResolvedValue({ providers: [] });
    renderWithProviders(<DownloadProvidersSettingsSection />);
    expect(await screen.findByText(/No download providers with settings/)).toBeTruthy();
    expect(screen.queryByText(/apple/i)).toBeNull();
  });

  it("reports a registry that cannot be read", async () => {
    mocks.fetchDownloadProviders.mockRejectedValue(new Error("down"));
    renderWithProviders(<DownloadProvidersSettingsSection />);
    expect((await screen.findByRole("alert")).textContent).toContain("Could not load");
  });

  it("asks for a library when none is selected", async () => {
    mocks.friend = null;
    renderWithProviders(<DownloadProvidersSettingsSection />);
    expect(await screen.findByText(/Select a library/)).toBeTruthy();
    expect(mocks.fetchProviderSettings).not.toHaveBeenCalled();
  });

  it("reports a form that cannot be read", async () => {
    mocks.fetchProviderSettings.mockRejectedValue(new Error("nope"));
    renderWithProviders(<DownloadProvidersSettingsSection />);
    expect((await screen.findByRole("alert")).textContent).toContain("Could not load Any provider");
  });

  it("saves one changed field at a time and shows what came back", async () => {
    mocks.saveProviderSettings.mockResolvedValue(
      form({ values: { quality: "high", cover: false, retries: 3 } }),
    );
    const { user } = renderWithProviders(<DownloadProvidersSettingsSection />);
    await user.selectOptions(await screen.findByRole("combobox", { name: "Quality" }), "high");
    await waitFor(() =>
      expect(mocks.saveProviderSettings).toHaveBeenCalledWith("any-provider", 2, {
        quality: "high",
      }),
    );
    await waitFor(() =>
      expect((screen.getByRole("combobox", { name: "Quality" }) as HTMLSelectElement).value).toBe(
        "high",
      ),
    );
    const box = screen.getByRole("checkbox", { name: "Save cover" });
    await user.click(box);
    await waitFor(() =>
      expect(mocks.saveProviderSettings).toHaveBeenLastCalledWith("any-provider", 2, {
        cover: true,
      }),
    );
  });

  it("commits an integer on blur, inside its bounds only", async () => {
    mocks.saveProviderSettings.mockResolvedValue(form({ values: { retries: 5 } }));
    renderWithProviders(<DownloadProvidersSettingsSection />);
    const input = (await screen.findByRole("spinbutton", { name: "Retries" })) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.blur(input);
    expect(mocks.saveProviderSettings).not.toHaveBeenCalled();
    expect(input.value).toBe("3");
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(mocks.saveProviderSettings).toHaveBeenCalledWith("any-provider", 2, { retries: 5 }),
    );
    await waitFor(() => expect(input.value).toBe("5"));
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(input.value).toBe("5");
  });

  it("says when a save fails", async () => {
    mocks.saveProviderSettings.mockRejectedValue(new Error("db"));
    const { user } = renderWithProviders(<DownloadProvidersSettingsSection />);
    await user.click(await screen.findByRole("checkbox", { name: "Save cover" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Could not save Any provider");
  });

  describe("a secret file", () => {
    it("starts empty with an upload button", async () => {
      renderWithProviders(<DownloadProvidersSettingsSection />);
      expect(await screen.findByText("No file")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Upload file" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
      expect(fileInput().getAttribute("accept")).toBe(".txt");
    });

    it("opens the file picker from the button", async () => {
      const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
      const { user } = renderWithProviders(<DownloadProvidersSettingsSection />);
      await user.click(await screen.findByRole("button", { name: "Upload file" }));
      expect(click).toHaveBeenCalled();
      click.mockRestore();
    });

    it("uploads, then offers replace and remove with the upload date", async () => {
      mocks.uploadProviderFile.mockResolvedValue({
        file: {
          present: true,
          filename: "cookies.txt",
          size_bytes: 3,
          updated_at: "2026-12-30T12:00:00Z",
        },
      });
      renderWithProviders(<DownloadProvidersSettingsSection />);
      await screen.findByText("No file");
      fireEvent.change(fileInput(), { target: { files: [file()] } });
      expect(await screen.findByText(/^Uploaded \w/)).toBeTruthy();
      expect(mocks.uploadProviderFile).toHaveBeenCalledWith(
        "any-provider",
        "cookies",
        expect.any(File),
      );
      expect(screen.getByRole("button", { name: "Replace file" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
      expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ type: "success" }));
    });

    it("shows the provider's own verdict on the file, from its health check", async () => {
      mocks.fetchDownloadProviders.mockResolvedValue({
        providers: [
          provider({
            health: {
              state: "degraded",
              checks: [{ id: "cookies", label: "Cookies", state: "expired", checked_at: "x" }],
            },
          }),
        ],
      });
      mocks.fetchProviderSettings.mockResolvedValue(
        form({
          files: { cookies: { present: true, filename: "c.txt", size_bytes: 3, updated_at: null } },
        }),
      );
      renderWithProviders(<DownloadProvidersSettingsSection />);
      expect(await screen.findByText("Cookies: expired")).toBeTruthy();
    });

    it("says only 'Uploaded' when there is no date or verdict", async () => {
      mocks.fetchProviderSettings.mockResolvedValue(
        form({
          files: { cookies: { present: true, filename: "c.txt", size_bytes: 3, updated_at: null } },
        }),
      );
      renderWithProviders(<DownloadProvidersSettingsSection />);
      expect(await screen.findByText("Uploaded")).toBeTruthy();
    });

    it("tells the owner why an upload failed", async () => {
      mocks.uploadProviderFile.mockRejectedValue(new Error("Please upload a .txt file"));
      renderWithProviders(<DownloadProvidersSettingsSection />);
      await screen.findByText("No file");
      fireEvent.change(fileInput(), { target: { files: [file("c.json")] } });
      await waitFor(() =>
        expect(mocks.toast).toHaveBeenCalledWith(
          expect.objectContaining({
            title: "Upload failed",
            description: "Please upload a .txt file",
          }),
        ),
      );
    });

    it("ignores a cancelled picker", async () => {
      renderWithProviders(<DownloadProvidersSettingsSection />);
      await screen.findByText("No file");
      fireEvent.change(fileInput(), { target: { files: [] } });
      expect(mocks.uploadProviderFile).not.toHaveBeenCalled();
    });

    it("removes the file, and reports a failed remove", async () => {
      mocks.fetchProviderSettings.mockResolvedValue(
        form({
          files: {
            cookies: {
              present: true,
              filename: "c.txt",
              size_bytes: 3,
              updated_at: "2026-12-30T12:00:00Z",
            },
          },
        }),
      );
      mocks.deleteProviderFile.mockRejectedValueOnce(new Error("db"));
      const { user } = renderWithProviders(<DownloadProvidersSettingsSection />);
      await user.click(await screen.findByRole("button", { name: "Remove" }));
      await waitFor(() =>
        expect(mocks.toast).toHaveBeenCalledWith(
          expect.objectContaining({ title: "Remove failed" }),
        ),
      );
      mocks.deleteProviderFile.mockResolvedValueOnce({ file: noFile });
      await user.click(screen.getByRole("button", { name: "Remove" }));
      expect(await screen.findByText("No file")).toBeTruthy();
    });
  });
});
