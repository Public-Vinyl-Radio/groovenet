// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import {
  logEntryFixture,
  progressFixture,
  queueFixture,
  queueItem,
  stackFixture,
} from "@/components/chores/fixtures";
import { ANOTHER_STACK_OPEN_MESSAGE } from "@/components/chores/careLog";

const api = vi.hoisted(() => ({
  getRecordCareQueue: vi.fn(),
  getRecordCareProgress: vi.fn(),
  listRecordCareStacks: vi.fn(),
  pullRecordCareStack: vi.fn(),
  discardRecordCareStack: vi.fn(),
  getRecordCareSummary: vi.fn(),
  listRecordCareLog: vi.fn(),
  logRecordCareSession: vi.fn(),
  voidRecordCareSession: vi.fn(),
  replaceRecordCareStackItem: vi.fn(),
  replaceRecordCareStackItems: vi.fn(),
}));
vi.mock("@/services/internalApi/recordCare", () => api);
const toaster = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/components/ui/toaster", () => ({ toaster }));
const username = vi.hoisted(() => ({
  current: { friend: { id: 7 } as { id: number } | null, isHydrated: true },
}));
vi.mock("@/providers/UsernameProvider", () => ({ useUsername: () => username.current }));

import ChorePage from "./page";
import ChoreLayout, { metadata } from "./layout";

const noStack = { items: [], limit: 1, offset: 0 };
const emptyLog = { items: [], total: 0, limit: 10, offset: 0 };

beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
  username.current = { friend: { id: 7 }, isHydrated: true };
  api.getRecordCareQueue.mockResolvedValue(queueFixture());
  api.getRecordCareProgress.mockResolvedValue(progressFixture);
  api.listRecordCareStacks.mockResolvedValue(noStack);
  api.getRecordCareSummary.mockResolvedValue({ needs_sleeve_type: "poly" });
  api.listRecordCareLog.mockResolvedValue(emptyLog);
});

const checkbox = (name: RegExp) => screen.getByRole("checkbox", { name });
const checked = (name: RegExp) => checkbox(name).getAttribute("aria-checked") === "true";
const bar = () => screen.getByTestId("chores-selection-bar");

async function renderPage() {
  const view = renderWithProviders(<ChorePage />);
  await screen.findByRole("checkbox", { name: /Album 1/ });
  return view;
}

describe("Chores page", () => {
  it("names the route", () => {
    expect(metadata.title).toBe("Chores");
    const child = <span>child</span>;
    expect(ChoreLayout({ children: child })).toBe(child);
  });

  it("waits for the friend", () => {
    username.current = { friend: null, isHydrated: true };
    renderWithProviders(<ChorePage />);
    expect(api.getRecordCareQueue).not.toHaveBeenCalled();
  });

  it("shows progress, the to-do count and the three groups with their meta", async () => {
    await renderPage();

    expect(api.getRecordCareQueue).toHaveBeenCalledWith({ friend_id: 7, limit: 20 });
    expect(screen.getByRole("tab", { name: "TO DO · 402" })).toBeTruthy();
    expect(screen.getByTestId("chores-overview")).toBeTruthy();
    expect(checkbox(/Album 1/).closest("li")!.textContent).toContain("SPUN 3× IN OCT");
    expect(checkbox(/Album 3/).closest("li")!.textContent).toContain("ADDED OCT 17");
    expect(checkbox(/Album 4/).closest("li")!.textContent).toContain("Sleeve unknown");
    expect(checkbox(/Album 5/).closest("li")!.textContent).not.toContain("Sleeve unknown");
    expect(screen.getByRole("article", { name: "BACKLOG · A–Z" })).toBeTruthy();
    expect(screen.getByText("THIS MONTH · 11 RECORDS · 2 SESSIONS")).toBeTruthy();
  });

  it("hides empty groups", async () => {
    api.getRecordCareQueue.mockResolvedValue(queueFixture({ spun: [], fresh: [1] }));
    renderWithProviders(<ChorePage />);
    await screen.findByRole("checkbox", { name: /Album 1/ });
    expect(screen.queryByRole("article", { name: "SPUN RECENTLY · NEVER CLEANED" })).toBeNull();
    expect(screen.getByRole("article", { name: "NEW ARRIVALS" })).toBeTruthy();
  });

  it("says so when nothing is left to clean, and disables the pull", async () => {
    api.getRecordCareQueue.mockResolvedValue(queueFixture({ spun: [], fresh: [], backlog: [] }));
    api.getRecordCareProgress.mockResolvedValue({
      ...progressFixture,
      cleaned: 412,
      stacks_done: 42,
      next_stack_no: null,
    });
    renderWithProviders(<ChorePage />);
    expect(await screen.findByText(/NOTHING LEFT TO CLEAN/)).toBeTruthy();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "PULL STACK OF 10" }).hasAttribute("disabled"),
      ).toBe(true),
    );
  });

  it("reports a queue or progress failure", async () => {
    api.getRecordCareQueue.mockRejectedValue(new Error("boom"));
    api.getRecordCareProgress.mockRejectedValue(new Error("nope"));
    renderWithProviders(<ChorePage />);
    expect(await screen.findByText(/COULDN'T LOAD THE QUEUE · BOOM/)).toBeTruthy();
    expect(await screen.findByText(/COULDN'T LOAD PROGRESS · NOPE/)).toBeTruthy();
  });

  it("selects and deselects rows, and counts an ad-hoc pick", async () => {
    const { user } = await renderPage();

    await user.click(checkbox(/Album 4/));
    expect(checked(/Album 4/)).toBe(true);
    expect(within(bar()).getAllByText("1 SELECTED").length).toBeGreaterThan(0);
    await user.click(checkbox(/Album 4/));
    expect(checked(/Album 4/)).toBe(false);
  });

  it("selects and clears a section", async () => {
    const { user } = await renderPage();
    const spun = screen.getByRole("article", { name: "SPUN RECENTLY · NEVER CLEANED" });

    await user.click(within(spun).getByRole("button", { name: "SELECT SECTION" }));
    expect(checked(/Album 1/) && checked(/Album 2/)).toBe(true);
    expect(checked(/Album 3/)).toBe(false);

    await user.click(within(spun).getByRole("button", { name: "CLEAR SECTION" }));
    expect(checked(/Album 1/) || checked(/Album 2/)).toBe(false);
  });

  it("clears an ad-hoc pick without touching a stack", async () => {
    const { user } = await renderPage();
    await user.click(checkbox(/Album 4/));
    await user.click(within(bar()).getByRole("button", { name: "CLEAR" }));
    expect(checked(/Album 4/)).toBe(false);
    expect(api.discardRecordCareStack).not.toHaveBeenCalled();
  });

  describe("pulled stack", () => {
    const withCodes = () => {
      const stack = stackFixture([1, 2, 3, 4]);
      const codes = ["S-013", "LP-100", null, "LP001"];
      stack.items.forEach((item, i) => (item.library_identifier = codes[i]));
      api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [stack] });
    };
    const stackGroup = () => screen.findByRole("article", { name: "STACK 2 · PULLED" });

    beforeEach(() => localStorage.removeItem("choresStackViewMode"));

    it("shows cards in shelf order by default, records without a code last", async () => {
      withCodes();
      renderWithProviders(<ChorePage />);
      const group = await stackGroup();
      const names = within(group)
        .getAllByRole("checkbox")
        .map((box) => box.getAttribute("aria-label"));
      expect(names).toEqual([
        "LP001, Album 4, Artist 4",
        "LP-100, Album 2, Artist 2",
        "S-013, Album 1, Artist 1",
        "No ID, Album 3, Artist 3",
      ]);
      expect(
        within(group)
          .getByRole("link", { name: /No ID for Album 3/ })
          .getAttribute("href"),
      ).toBe("/albums/rel-3/edit?friend_id=7");
    });

    it("remembers a switch to the list, and its checkboxes still select", async () => {
      withCodes();
      const { user } = renderWithProviders(<ChorePage />);
      const group = await stackGroup();
      await user.click(screen.getByText("List"));
      expect(localStorage.getItem("choresStackViewMode")).toBe("row");
      const box = within(group).getByRole("checkbox", { name: /Album 2/ });
      expect(box.getAttribute("aria-checked")).toBe("true");
      await user.click(box);
      expect(box.getAttribute("aria-checked")).toBe("false");
    });

    it("opens in the list when that was the saved choice", async () => {
      localStorage.setItem("choresStackViewMode", "row");
      withCodes();
      renderWithProviders(<ChorePage />);
      const group = await stackGroup();
      await waitFor(() =>
        expect(within(group).getByRole("radio", { name: "List", checked: true })).toBeTruthy(),
      );
    });
  });

  it("pulls a stack as the web app and selects it", async () => {
    const stack = stackFixture([6, 7]);
    api.pullRecordCareStack.mockResolvedValue({ stack, created: true });
    const { user } = await renderPage();
    api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [stack] });

    await user.click(screen.getByRole("button", { name: "PULL STACK OF 10" }));

    expect(api.pullRecordCareStack).toHaveBeenCalledWith({ friend_id: 7, size: 10 });
    const group = await screen.findByRole("article", { name: "STACK 2 · PULLED" });
    expect(within(group).getAllByRole("checkbox")).toHaveLength(2);
    expect(checked(/Album 6/) && checked(/Album 7/)).toBe(true);
    expect(within(bar()).getByText("STACK 2 · 2")).toBeTruthy();
    expect(within(bar()).getByText("groovenet records clean --stack 2")).toBeTruthy();
  });

  it("re-selects the open stack when pulled again after a deselect", async () => {
    const stack = stackFixture([6]);
    api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [stack] });
    api.pullRecordCareStack.mockResolvedValue({ stack, created: false });
    const { user } = renderWithProviders(<ChorePage />);
    await waitFor(() => expect(checked(/Album 6/)).toBe(true));

    await user.click(checkbox(/Album 6/));
    expect(checked(/Album 6/)).toBe(false);
    await user.click(screen.getByRole("button", { name: "PULL STACK OF 10" }));
    await waitFor(() => expect(checked(/Album 6/)).toBe(true));
  });

  it("toasts a failed pull", async () => {
    api.pullRecordCareStack.mockRejectedValue(new Error("no copies"));
    const { user } = await renderPage();
    await user.click(screen.getByRole("button", { name: "PULL STACK OF 10" }));
    await waitFor(() =>
      expect(toaster.create).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Couldn't pull a stack", description: "no copies" }),
      ),
    );
  });

  it("toasts a non-Error rejection as text", async () => {
    api.pullRecordCareStack.mockRejectedValue("offline");
    const { user } = await renderPage();
    await user.click(screen.getByRole("button", { name: "PULL STACK OF 10" }));
    await waitFor(() =>
      expect(toaster.create).toHaveBeenCalledWith(
        expect.objectContaining({ description: "offline" }),
      ),
    );
  });

  it("leaves the meta off a new arrival with no import time", async () => {
    const queue = queueFixture();
    queue.new_arrivals.items[0] = { ...queue.new_arrivals.items[0], added_at: null };
    api.getRecordCareQueue.mockResolvedValue(queue);
    await renderPage();
    expect(checkbox(/Album 3/).closest("li")!.textContent).not.toContain("ADDED");
  });

  it("restores an open stack on load, selected", async () => {
    api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [stackFixture([6, 7], 3)] });
    renderWithProviders(<ChorePage />);

    await waitFor(() => expect(checked(/Album 6/) && checked(/Album 7/)).toBe(true));
    expect(api.listRecordCareStacks).toHaveBeenCalledWith({
      friend_id: 7,
      status: "open",
      limit: 1,
    });
    expect(within(bar()).getByText("STACK 3 · 2")).toBeTruthy();
  });

  it("drops the stack label once the pick goes beyond the stack", async () => {
    api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [stackFixture([6])] });
    const { user } = renderWithProviders(<ChorePage />);
    await waitFor(() => expect(checked(/Album 6/)).toBe(true));

    await user.click(checkbox(/Album 4/));
    expect(within(bar()).getAllByText("2 SELECTED").length).toBeGreaterThan(0);
    expect(within(bar()).queryByText(/from the terminal/)).toBeNull();
  });

  it("discards a pulled stack on CLEAR", async () => {
    const stack = stackFixture([6]);
    api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [stack] });
    api.discardRecordCareStack.mockResolvedValue({ stack, success: true });
    const { user } = renderWithProviders(<ChorePage />);
    await waitFor(() => expect(checked(/Album 6/)).toBe(true));
    api.listRecordCareStacks.mockResolvedValue(noStack);

    await user.click(within(bar()).getByRole("button", { name: "CLEAR" }));

    expect(api.discardRecordCareStack).toHaveBeenCalledWith(50, 7);
    await waitFor(() => expect(screen.queryByRole("article", { name: /PULLED/ })).toBeNull());
  });

  it("keeps the selection and toasts when the discard fails", async () => {
    api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [stackFixture([6])] });
    api.discardRecordCareStack.mockRejectedValue(new Error("gone"));
    const { user } = renderWithProviders(<ChorePage />);
    await waitFor(() => expect(checked(/Album 6/)).toBe(true));

    await user.click(within(bar()).getByRole("button", { name: "CLEAR" }));

    await waitFor(() =>
      expect(toaster.create).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Couldn't clear the stack" }),
      ),
    );
    expect(checked(/Album 6/)).toBe(true);
  });

  it("names an ad-hoc open stack without a number", async () => {
    api.listRecordCareStacks.mockResolvedValue({
      ...noStack,
      items: [{ ...stackFixture([6]), stack_no: null }],
    });
    renderWithProviders(<ChorePage />);
    expect(await screen.findByRole("article", { name: "PULLED STACK" })).toBeTruthy();
  });

  it("pages the backlog", async () => {
    api.getRecordCareQueue.mockResolvedValue(queueFixture({ backlogTotal: 30 }));
    const { user } = await renderPage();

    await user.click(screen.getByRole("button", { name: /28 MORE IN THE BACKLOG/ }));

    await waitFor(() =>
      expect(api.getRecordCareQueue).toHaveBeenCalledWith({ friend_id: 7, limit: 40 }),
    );
  });

  it("hides more once the backlog is all shown", async () => {
    await renderPage();
    expect(screen.queryByRole("button", { name: /MORE IN THE BACKLOG/ })).toBeNull();
  });

  it("sums the library up in the header, desktop only, and keeps the count on the tab", async () => {
    await renderPage();
    const meta = await screen.findByTestId("page-header-meta");
    expect(meta.textContent).toBe("412 copies · 402 to do");
    expect(getComputedStyle(meta).display).toBe("none");
    expect(within(screen.getByTestId("page-header")).getByRole("tablist")).toBeTruthy();
  });

  it("pulls a stack from the desktop header action", async () => {
    api.pullRecordCareStack.mockResolvedValue({ stack: stackFixture([6]), created: true });
    const { user } = await renderPage();
    const desktop = within(screen.getByTestId("page-header-desktop-actions"));
    await user.click(desktop.getByRole("button", { name: "PULL STACK OF 10", hidden: true }));
    expect(api.pullRecordCareStack).toHaveBeenCalledWith({ friend_id: 7, size: 10 });
    // Phones pull from under the overview, not the bar.
    expect(screen.queryByTestId("page-header-phone-actions")).toBeNull();
  });

  describe("stack size, reset and clear (#1686)", () => {
    const openStack = () => {
      const stack = stackFixture([6, 7]);
      api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [stack] });
      return stack;
    };
    const chooseMenu = async (
      user: { click: (el: Element) => Promise<void> },
      trigger: string,
      item: RegExp,
    ) => {
      await user.click(screen.getAllByRole("button", { name: trigger })[0]);
      await user.click(await screen.findByRole("menuitem", { name: item }));
    };

    it("pulls the size picked in the menu and remembers it", async () => {
      api.pullRecordCareStack.mockResolvedValue({ stack: stackFixture([6]), created: true });
      const { user } = await renderPage();

      await user.click(screen.getAllByRole("button", { name: "Stack size" })[0]);
      await user.click(await screen.findByRole("menuitemradio", { name: "20" }));
      await user.click(screen.getByRole("button", { name: "PULL STACK OF 20" }));

      expect(api.pullRecordCareStack).toHaveBeenCalledWith({ friend_id: 7, size: 20 });
      expect(window.localStorage.getItem("choresStackSize")).toBe("20");
    });

    it("starts from the size this device pulled last", async () => {
      window.localStorage.setItem("choresStackSize", "5");
      await renderPage();
      expect(await screen.findByRole("button", { name: "PULL STACK OF 5" })).toBeTruthy();
    });

    it("ignores a stored size that is not a size", async () => {
      window.localStorage.setItem("choresStackSize", "500");
      await renderPage();
      expect(screen.getByRole("button", { name: "PULL STACK OF 10" })).toBeTruthy();
    });

    it("pulls a custom size, and refuses one out of range", async () => {
      api.pullRecordCareStack.mockResolvedValue({ stack: stackFixture([6]), created: true });
      const { user } = await renderPage();

      await chooseMenu(user, "Stack size", /Custom size/);
      const dialog = screen.getByRole("dialog");
      const field = within(dialog).getByLabelText("Records in the stack");
      fireEvent.change(field, { target: { value: "0" } });
      await user.click(within(dialog).getByRole("button", { name: "PULL STACK" }));
      expect(within(dialog).getByText(/whole number from 1 to 100/)).toBeTruthy();
      expect(api.pullRecordCareStack).not.toHaveBeenCalled();

      fireEvent.change(field, { target: { value: "35" } });
      await user.click(within(dialog).getByRole("button", { name: "PULL STACK" }));
      await waitFor(() =>
        expect(api.pullRecordCareStack).toHaveBeenCalledWith({ friend_id: 7, size: 35 }),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.getByRole("button", { name: "PULL STACK OF 35" })).toBeTruthy();
    });

    it("keeps Reset and Clear in the stack's menu with nothing selected", async () => {
      openStack();
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));
      const group = screen.getByRole("article", { name: "STACK 2 · PULLED" });
      await user.click(within(group).getByRole("button", { name: "CLEAR SECTION" }));
      expect(checked(/Album 6/)).toBe(false);

      await user.click(within(group).getByRole("button", { name: "Stack actions" }));
      expect(await screen.findByRole("menuitem", { name: /Reset stack/ })).toBeTruthy();
      expect(screen.getByRole("menuitem", { name: "Clear stack" })).toBeTruthy();
    });

    it("clears the stack from its menu without a selection", async () => {
      const stack = openStack();
      api.discardRecordCareStack.mockResolvedValue({ stack, success: true });
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));
      await user.click(checkbox(/Album 6/));
      api.listRecordCareStacks.mockResolvedValue(noStack);

      await chooseMenu(user, "Stack actions", /Clear stack/);

      expect(api.discardRecordCareStack).toHaveBeenCalledWith(50, 7);
      await waitFor(() => expect(screen.queryByRole("article", { name: /PULLED/ })).toBeNull());
    });

    it("resets the stack to the size asked, and selects the fresh one", async () => {
      openStack();
      const fresh = { ...stackFixture([8, 9, 10]), id: 51 };
      api.pullRecordCareStack.mockResolvedValue({ stack: fresh, created: true });
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));

      await chooseMenu(user, "Stack actions", /Reset stack/);
      const dialog = screen.getByRole("dialog");
      // The field starts at the stack's current size.
      const field = within(dialog).getByLabelText("Records in the stack") as HTMLInputElement;
      expect(field.value).toBe("2");
      fireEvent.change(field, { target: { value: "20" } });
      api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [fresh] });
      await user.click(within(dialog).getByRole("button", { name: "RESET STACK" }));

      await waitFor(() =>
        expect(api.pullRecordCareStack).toHaveBeenCalledWith({
          friend_id: 7,
          size: 20,
          reset: true,
        }),
      );
      await waitFor(() => expect(checked(/Album 8/)).toBe(true));
      expect(toaster.create).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Stack reset" }),
      );
      expect(window.localStorage.getItem("choresStackSize")).toBe("20");
    });

    it("shows a failed reset in the dialog and keeps the stack", async () => {
      openStack();
      api.pullRecordCareStack.mockRejectedValue(
        new Error("Every record in the queue has been cleaned"),
      );
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));

      await chooseMenu(user, "Stack actions", /Reset stack/);
      const dialog = screen.getByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: "RESET STACK" }));

      expect(await within(dialog).findByText(/Every record in the queue/)).toBeTruthy();
      expect(api.discardRecordCareStack).not.toHaveBeenCalled();
    });

    it("logs a partial stack selection as copies, and CLEAR only deselects it", async () => {
      openStack();
      api.logRecordCareSession.mockResolvedValue({
        session: { ...stackFixture([6]), id: 77, stack_no: null, status: "logged" },
        actions: [],
        copies: [],
      });
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));
      await user.click(checkbox(/Album 7/));

      await user.click(within(bar()).getByRole("button", { name: "CLEAR" }));
      expect(api.discardRecordCareStack).not.toHaveBeenCalled();
      expect(checked(/Album 6/)).toBe(false);

      await user.click(checkbox(/Album 6/));
      await user.click(within(bar()).getByRole("button", { name: "LOG CARE →" }));
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText("LOG CARE · 1 RECORD")).toBeTruthy();
      await user.click(within(dialog).getByRole("button", { name: /^SAVE FOR 1/ }));
      await waitFor(() =>
        expect(api.logRecordCareSession).toHaveBeenCalledWith(
          expect.objectContaining({ copies: [{ release_id: "rel-6" }] }),
        ),
      );
    });
  });

  it("names each panel by its tab", async () => {
    await renderPage();
    const panels = screen.getAllByRole("tabpanel", { hidden: true });
    expect(panels.map((panel) => panel.getAttribute("aria-labelledby"))).toEqual([
      "chores-tab-todo",
      "chores-tab-log",
    ]);
    expect(screen.getByRole("tab", { name: /TO DO/ }).id).toBe("chores-tab-todo");
  });

  it("switches to the care log tab", async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole("tab", { name: "CARE LOG" }));
    expect(screen.getByRole("tab", { name: "CARE LOG" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByRole("link", { name: "FULL CARE HISTORY →" }).getAttribute("href")).toBe(
      "/chore/history",
    );
    expect(screen.queryByRole("checkbox", { name: /Album 1/ })).toBeNull();
  });

  describe("logging care", () => {
    const logged = (stack: ReturnType<typeof stackFixture>) => ({
      session: { ...stack, status: "logged", logged_at: "2026-11-01T18:09:00Z" },
      actions: [],
      copies: [],
    });
    const dialog = () => screen.getByRole("dialog");
    const logCare = () => within(bar()).getByRole("button", { name: "LOG CARE →" });
    // jsdom applies the phone layout, where the log and the queue are tabs.
    const tab = (name: RegExp) => screen.getByRole("tab", { name });
    const afterSave = async (user: { click: (el: Element) => Promise<void> }) => {
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await user.click(tab(/CARE LOG/));
    };

    it("logs a pulled stack by id, and offers UNDO on the new entry", async () => {
      const stack = stackFixture([6, 7]);
      api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [stack] });
      api.logRecordCareSession.mockResolvedValue(logged(stack));
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));

      await user.click(logCare());
      expect(within(dialog()).getByText("LOG CARE · STACK 2 · 2 RECORDS")).toBeTruthy();
      expect(within(dialog()).getByText("Album 6 · Album 7")).toBeTruthy();
      api.listRecordCareStacks.mockResolvedValue(noStack);
      api.listRecordCareLog.mockResolvedValue({
        ...emptyLog,
        items: [logEntryFixture({ session_id: stack.id, stack_no: 2, record_count: 2 })],
        total: 1,
      });
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 2/ }));

      expect(api.logRecordCareSession).toHaveBeenCalledWith({
        friend_id: 7,
        stack_id: 50,
        action_types: ["cleaned"],
        occurred_at: expect.any(String),
      });
      await afterSave(user);
      expect(
        await screen.findByRole("button", { name: "UNDO STACK 2 · CLEANED · 2 RECORDS" }),
      ).toBeTruthy();
      await waitFor(() => expect(screen.queryByRole("article", { name: /PULLED/ })).toBeNull());
      expect(api.getRecordCareQueue.mock.calls.length).toBeGreaterThan(1);
    });

    it("logs an ad-hoc pick by copy, starting a sleeve change on the summary's sleeve", async () => {
      api.logRecordCareSession.mockResolvedValue(logged({ ...stackFixture([4]), stack_no: null }));
      const { user } = await renderPage();

      await user.click(checkbox(/Album 4/));
      await user.click(logCare());
      expect(within(dialog()).getByText("LOG CARE · 1 RECORD")).toBeTruthy();
      await user.click(within(dialog()).getByRole("button", { name: "SLEEVE CHANGE" }));
      expect((within(dialog()).getByLabelText("SLEEVE") as HTMLSelectElement).value).toBe("poly");
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 1/ }));

      expect(api.logRecordCareSession).toHaveBeenCalledWith(
        expect.objectContaining({
          friend_id: 7,
          copies: [{ release_id: "rel-4" }],
          action_types: ["cleaned", "sleeved"],
          sleeve_type: "poly",
        }),
      );
      await waitFor(() => expect(checked(/Album 4/)).toBe(false));
    });

    it("logs part of a stack copy by copy", async () => {
      api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [stackFixture([6, 7])] });
      api.logRecordCareSession.mockResolvedValue(logged({ ...stackFixture([6]), stack_no: null }));
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 7/)).toBe(true));

      await user.click(checkbox(/Album 7/));
      await user.click(logCare());
      expect(within(dialog()).getByText("LOG CARE · 1 RECORD")).toBeTruthy();
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 1/ }));

      expect(api.logRecordCareSession).toHaveBeenCalledWith(
        expect.objectContaining({ copies: [{ release_id: "rel-6" }] }),
      );
    });

    it("undoes a stack's log and re-selects the reopened stack", async () => {
      const stack = stackFixture([6, 7]);
      api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [stack] });
      api.logRecordCareSession.mockResolvedValue(logged(stack));
      api.voidRecordCareSession.mockResolvedValue({ session: stack, actions: [], copies: [] });
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));
      await user.click(logCare());
      api.listRecordCareStacks.mockResolvedValue(noStack);
      api.listRecordCareLog.mockResolvedValue({
        ...emptyLog,
        items: [logEntryFixture({ session_id: stack.id, stack_no: 2, record_count: 2 })],
      });
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 2/ }));
      await afterSave(user);
      const undo = await screen.findByRole("button", { name: /^UNDO STACK 2/ });

      api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [stack] });
      api.listRecordCareLog.mockResolvedValue({
        ...emptyLog,
        items: [logEntryFixture({ session_id: stack.id, stack_no: 2, voided: true })],
      });
      await user.click(undo);

      expect(api.voidRecordCareSession).toHaveBeenCalledWith(stack.id, 7);
      await waitFor(() => expect(screen.queryByRole("button", { name: /^UNDO/ })).toBeNull());
      await user.click(tab(/TO DO/));
      await waitFor(() => expect(checked(/Album 6/) && checked(/Album 7/)).toBe(true));
      expect(within(bar()).getByText("STACK 2 · 2")).toBeTruthy();
    });

    it("undoes an ad-hoc log and re-selects its copies", async () => {
      const session = { ...stackFixture([4]), id: 70, stack_no: null };
      api.logRecordCareSession.mockResolvedValue(logged(session));
      api.voidRecordCareSession.mockResolvedValue({
        session: { ...session, status: "logged", voided_at: "2026-11-01T18:10:00Z" },
        actions: [],
        copies: [{ id: 99, release_id: "rel-4" }],
      });
      const { user } = await renderPage();
      await user.click(checkbox(/Album 4/));
      await user.click(logCare());
      api.listRecordCareLog.mockResolvedValue({
        ...emptyLog,
        items: [logEntryFixture({ session_id: 70, stack_no: null, record_count: 1 })],
      });
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 1/ }));
      await afterSave(user);
      const undo = await screen.findByRole("button", { name: "UNDO CLEANED · 1 RECORD" });

      // Logging made the implicit copy real; the queue lists it by id now.
      api.getRecordCareQueue.mockResolvedValue({
        ...queueFixture({ backlog: [] }),
        backlog: { items: [queueItem(4, { copy_id: 99 })], total: 1, limit: 20, offset: 0 },
      });
      await user.click(undo);

      expect(api.voidRecordCareSession).toHaveBeenCalledWith(70, 7);
      await user.click(tab(/TO DO/));
      await waitFor(() => expect(checked(/Album 4/)).toBe(true));
    });

    it("counts restored copies the queue doesn't list yet", async () => {
      const session = { ...stackFixture([4]), id: 72, stack_no: null };
      api.logRecordCareSession.mockResolvedValue(logged(session));
      api.voidRecordCareSession.mockResolvedValue({
        session: { ...session, status: "logged" },
        actions: [],
        copies: [{ id: 98, release_id: "rel-gone" }],
      });
      const { user } = await renderPage();
      await user.click(checkbox(/Album 4/));
      await user.click(logCare());
      api.listRecordCareLog.mockResolvedValue({
        ...emptyLog,
        items: [logEntryFixture({ session_id: 72, stack_no: null, record_count: 1 })],
      });
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 1/ }));
      await afterSave(user);
      await user.click(await screen.findByRole("button", { name: /^UNDO/ }));
      await waitFor(() => expect(api.voidRecordCareSession).toHaveBeenCalled());
      await user.click(tab(/TO DO/));

      await user.click(within(bar()).getByRole("button", { name: "LOG CARE →" }));
      expect(within(dialog()).getByText("LOG CARE · 1 RECORD")).toBeTruthy();
      expect(within(dialog()).queryByText(/Album/)).toBeNull();
    });

    it("explains an undo blocked by another open stack", async () => {
      const session = { ...stackFixture([6]), id: 71 };
      api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [session] });
      api.logRecordCareSession.mockResolvedValue(logged(session));
      api.voidRecordCareSession.mockRejectedValue(new Error(ANOTHER_STACK_OPEN_MESSAGE));
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));
      await user.click(logCare());
      api.listRecordCareLog.mockResolvedValue({
        ...emptyLog,
        items: [logEntryFixture({ session_id: 71 })],
      });
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 1/ }));
      await afterSave(user);

      await user.click(await screen.findByRole("button", { name: /^UNDO/ }));

      expect(
        await screen.findByText("Another stack is open. Log or clear it, then undo this one."),
      ).toBeTruthy();
      expect(screen.getByRole("button", { name: /^UNDO/ })).toBeTruthy();
    });

    it("keeps the dialog open with the API's error", async () => {
      api.logRecordCareSession.mockRejectedValue(new Error("Record copy not found"));
      const { user } = await renderPage();
      await user.click(checkbox(/Album 4/));
      await user.click(logCare());
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 1/ }));

      expect((await within(dialog()).findByRole("alert")).textContent).toBe(
        "Couldn't save: Record copy not found",
      );
      expect(api.listRecordCareLog).toHaveBeenCalledTimes(1);
    });
  });

  describe("taking records out of the pulled stack (#1010)", () => {
    const replaced = (stack: ReturnType<typeof stackFixture>, session_id: number | null = 70) => ({
      stack,
      replacements: [],
      session_id,
    });
    const openStack = (releases: number[]) => {
      const stack = stackFixture(releases);
      api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [stack] });
      return stack;
    };
    const menu = async (
      user: { click: (el: Element) => Promise<void> },
      album: string,
      item: RegExp,
    ) => {
      await user.click(await screen.findByRole("button", { name: `Actions for ${album}` }));
      await user.click(await screen.findByRole("menuitem", { name: item }));
    };
    const dialog = () => screen.getByRole("dialog");
    const month = (value: string) =>
      fireEvent.change(within(dialog()).getByLabelText("Month"), { target: { value } });

    it("skips a record, refills the stack and keeps the whole stack selected", async () => {
      const stack = openStack([6, 7]);
      const refilled = { ...stack, items: [stack.items[1], { ...stack.items[0], id: 300 }] };
      api.replaceRecordCareStackItem.mockResolvedValue({
        ...replaced(refilled, null),
        replacements: [refilled.items[1]],
      });
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));

      api.listRecordCareStacks.mockResolvedValue({ ...noStack, items: [refilled] });
      await menu(user, "Album 6", /Skip for now/);

      expect(api.replaceRecordCareStackItem).toHaveBeenCalledWith(50, 100, {
        friend_id: 7,
        reason: "skipped",
      });
      expect(toaster.create).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Skipped for now",
          description: "The next record in the queue took its place.",
        }),
      );
      await waitFor(() =>
        expect(within(bar()).getAllByText(/STACK 2 · 2/).length).toBeGreaterThan(0),
      );
    });

    it("says so when the queue had nothing to fill the slot", async () => {
      openStack([6, 7]);
      api.replaceRecordCareStackItem.mockResolvedValue(replaced(stackFixture([7]), null));
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));

      await menu(user, "Album 6", /Skip for now/);

      await waitFor(() =>
        expect(toaster.create).toHaveBeenCalledWith(
          expect.objectContaining({
            description: "The queue has nothing left to fill the slot.",
          }),
        ),
      );
    });

    it("toasts a failed skip and leaves the stack alone", async () => {
      openStack([6, 7]);
      api.replaceRecordCareStackItem.mockRejectedValue(new Error("stack is not open"));
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));

      await menu(user, "Album 6", /Skip for now/);

      await waitFor(() =>
        expect(toaster.create).toHaveBeenCalledWith({
          title: "Couldn't skip",
          description: "stack is not open",
          type: "error",
        }),
      );
      expect(checked(/Album 6/)).toBe(true);
    });

    it("marks one record already done around a month, then offers UNDO", async () => {
      const stack = openStack([6, 7]);
      api.replaceRecordCareStackItem.mockResolvedValue(replaced(stackFixture([7])));
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));

      await menu(user, "Album 6", /Already done/);
      expect(within(dialog()).getByText("ALREADY DONE · 1 RECORD")).toBeTruthy();
      expect(within(dialog()).getByText("Album 6")).toBeTruthy();
      month("2025-03");
      await user.click(within(dialog()).getByRole("button", { name: "SLEEVE CHANGE" }));
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 1/ }));

      expect(api.replaceRecordCareStackItem).toHaveBeenCalledWith(stack.id, 100, {
        friend_id: 7,
        reason: "done",
        action_types: ["cleaned", "sleeved"],
        occurred_at: "2025-03-01T12:00:00.000Z",
        occurred_at_precision: "month",
        sleeve_type: "poly",
      });
      expect(api.logRecordCareSession).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(toaster.create).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Marked as done",
          description: "Logged as estimated. It counts as done, not as recent activity.",
        }),
      );
    });

    it("an exact date is marked done with no estimate note", async () => {
      openStack([6, 7]);
      api.replaceRecordCareStackItem.mockResolvedValue(replaced(stackFixture([7])));
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));

      await menu(user, "Album 6", /Already done/);
      await user.selectOptions(within(dialog()).getByLabelText("How exactly"), "exact");
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 1/ }));

      await waitFor(() =>
        expect(toaster.create).toHaveBeenCalledWith({
          title: "Marked as done",
          description: undefined,
          type: "success",
        }),
      );
      expect(api.replaceRecordCareStackItem.mock.calls[0][2]).not.toHaveProperty(
        "occurred_at_precision",
      );
    });

    it("keeps the form open with the reason when the save fails", async () => {
      openStack([6, 7]);
      api.replaceRecordCareStackItem.mockRejectedValue(
        new Error("An estimated date cannot be in the future"),
      );
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));

      await menu(user, "Album 6", /Already done/);
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 1/ }));

      expect(await within(dialog()).findByRole("alert")).toHaveProperty(
        "textContent",
        "Couldn't save: An estimated date cannot be in the future",
      );
    });

    it("closes the form without saving", async () => {
      openStack([6, 7]);
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));

      await menu(user, "Album 6", /Already done/);
      await user.click(within(dialog()).getByRole("button", { name: "CANCEL" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(api.replaceRecordCareStackItem).not.toHaveBeenCalled();
    });

    it("backfills the whole stack at once with one date", async () => {
      const stack = openStack([6, 7]);
      api.replaceRecordCareStackItems.mockResolvedValue(replaced({ ...stack, items: [] }));
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));

      await user.click(within(bar()).getByRole("button", { name: "ALREADY DONE" }));
      expect(within(dialog()).getByText("ALREADY DONE · 2 RECORDS")).toBeTruthy();
      await user.selectOptions(within(dialog()).getByLabelText("How exactly"), "year");
      fireEvent.change(within(dialog()).getByLabelText("Year"), { target: { value: "2024" } });
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 2/ }));

      expect(api.replaceRecordCareStackItems).toHaveBeenCalledWith(stack.id, {
        friend_id: 7,
        reason: "done",
        item_ids: [100, 101],
        action_types: ["cleaned"],
        occurred_at: "2024-01-01T12:00:00.000Z",
        occurred_at_precision: "year",
      });
      expect(api.replaceRecordCareStackItem).not.toHaveBeenCalled();
      expect(api.logRecordCareSession).not.toHaveBeenCalled();
    });

    it("backfills a pick of one stack record plus others: the stack first, the rest as an estimate", async () => {
      const stack = openStack([6, 7]);
      api.replaceRecordCareStackItems.mockResolvedValue(replaced(stackFixture([7])));
      api.logRecordCareSession.mockResolvedValue({
        session: { ...stackFixture([4]), id: 81, stack_no: null, status: "logged" },
        actions: [],
        copies: [],
      });
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));

      // Out of the whole stack's selection: keep Album 6, add Album 4, drop Album 7.
      await user.click(checkbox(/Album 7/));
      await user.click(checkbox(/Album 4/));
      await user.click(within(bar()).getByRole("button", { name: "ALREADY DONE" }));
      expect(within(dialog()).getByText("ALREADY DONE · 2 RECORDS")).toBeTruthy();
      month("2025-03");
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 2/ }));

      await waitFor(() => expect(api.logRecordCareSession).toHaveBeenCalled());
      expect(api.replaceRecordCareStackItems).toHaveBeenCalledWith(
        stack.id,
        expect.objectContaining({
          reason: "done",
          item_ids: [100],
          occurred_at_precision: "month",
        }),
      );
      expect(api.logRecordCareSession).toHaveBeenCalledWith({
        friend_id: 7,
        copies: [{ release_id: "rel-4" }],
        action_types: ["cleaned"],
        occurred_at: "2025-03-01T12:00:00.000Z",
        occurred_at_precision: "month",
      });
      await waitFor(() => expect(checked(/Album 4/)).toBe(false));
    });

    it("carries a note, and logs a record that has a real copy by its copy id", async () => {
      api.getRecordCareQueue.mockResolvedValue(queueFixture({ spun: [], fresh: [], backlog: [4] }));
      const queue = await api.getRecordCareQueue();
      queue.backlog.items[0].copy_id = 9;
      api.logRecordCareSession.mockResolvedValue({
        session: { ...stackFixture([4]), id: 81, stack_no: null, status: "logged" },
        actions: [],
        copies: [],
      });
      const { user } = renderWithProviders(<ChorePage />);
      await screen.findByRole("checkbox", { name: /Album 4/ });

      await user.click(checkbox(/Album 4/));
      await user.click(within(bar()).getByRole("button", { name: "ALREADY DONE" }));
      await user.type(within(dialog()).getByLabelText("NOTE"), "Before Chores");
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 1/ }));

      expect(api.logRecordCareSession).toHaveBeenCalledWith(
        expect.objectContaining({ copies: [{ copy_id: 9 }], notes: "Before Chores" }),
      );
      await waitFor(() => expect(checked(/Album 4/)).toBe(false));
    });

    it("estimates records that are not in a stack on their own", async () => {
      api.logRecordCareSession.mockResolvedValue({
        session: { ...stackFixture([4]), id: 81, stack_no: null, status: "logged" },
        actions: [],
        copies: [],
      });
      const { user } = await renderPage();

      await user.click(checkbox(/Album 4/));
      await user.click(within(bar()).getByRole("button", { name: "ALREADY DONE" }));
      await user.click(within(dialog()).getByRole("button", { name: /^SAVE FOR 1/ }));

      expect(api.replaceRecordCareStackItems).not.toHaveBeenCalled();
      expect(api.logRecordCareSession).toHaveBeenCalledWith(
        expect.objectContaining({
          copies: [{ release_id: "rel-4" }],
          occurred_at_precision: "month",
        }),
      );
    });

    it("clears the selection of a stack that emptied", async () => {
      const stack = openStack([6]);
      api.replaceRecordCareStackItem.mockResolvedValue({
        ...replaced({ ...stack, status: "discarded", items: [] }),
      });
      const { user } = renderWithProviders(<ChorePage />);
      await waitFor(() => expect(checked(/Album 6/)).toBe(true));

      await menu(user, "Album 6", /Skip for now/);

      await waitFor(() => expect(checked(/Album 6/)).toBe(false));
    });
  });
});
