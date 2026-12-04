// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { AlbumExtractedFacts, ExtractedFact } from "@groovenet/contracts";
import { renderWithProviders } from "@/test/renderWithProviders";

const m = vi.hoisted(() => ({
  query: { data: undefined as AlbumExtractedFacts | undefined },
  useHousehold: vi.fn(),
  updateAlbumExtractedFact: vi.fn(),
}));
vi.mock("@/hooks/useAlbumExtractedFactsQuery", () => ({
  useAlbumExtractedFactsQuery: () => m.query,
}));
vi.mock("@/providers/HouseholdProvider", () => ({ useHousehold: m.useHousehold }));
vi.mock("@/services/internalApi/albums", () => ({
  updateAlbumExtractedFact: m.updateAlbumExtractedFact,
}));

import AlbumExtractedFactsBlock, {
  AlbumExtractedFactsView,
  sourceLabel,
} from "../AlbumExtractedFacts";

const fact = (over: Partial<ExtractedFact>): ExtractedFact => ({
  id: 1,
  field: "region",
  value: "San Francisco",
  extracted_value: "San Francisco",
  source: "discogs_notes",
  source_name: null,
  source_url: null,
  passage: "Recorded at: Wally Heider Recording Studio, San Francisco.",
  status: "extracted",
  ...over,
});
const data: AlbumExtractedFacts = {
  release_id: "1065960",
  friend_id: 6,
  extraction_available: true,
  extraction: {
    status: "extracted",
    model: "qwen3.5:9b-q4_K_M",
    model_digest: "d",
    prompt_hash: "p",
    options: {},
    input_hash: "h",
    dropped: 0,
    duration_ms: 1,
    error: null,
    extracted_at: "2026-12-04T05:23:33.000Z",
  },
  facts: [
    fact({}),
    fact({ id: 2, field: "instrumentation", value: "Kalimba", extracted_value: "Kalimba" }),
    fact({
      id: 3,
      field: "notable",
      value: "The band's first album to top the Billboard 200",
      extracted_value: "The band's first album to top the Billboard 200",
      source: "wikipedia_album",
      source_url: "https://en.wikipedia.org/wiki/Abraxas_(album)",
      passage: "became the band's first album to top the Billboard 200",
      status: "edited",
    }),
    fact({ id: 4, field: "notable", value: "Original copies include a poster.", status: "hidden" }),
  ],
};
const owner = (is_owner: boolean) =>
  m.useHousehold.mockReturnValue({ data: { current: { is_owner } } });
beforeEach(() => {
  vi.resetAllMocks();
  m.query = { data };
  owner(true);
});

describe("Extracted facts (#1334)", () => {
  it("names each source", () => {
    expect(sourceLabel({ source: "discogs_notes", source_name: null })).toBe(
      "Discogs release notes",
    );
    expect(sourceLabel({ source: "wikipedia_album", source_name: null })).toBe(
      "Wikipedia, about the album",
    );
    expect(sourceLabel({ source: "wikipedia_artist", source_name: "Santana" })).toBe(
      "Wikipedia, about Santana",
    );
    expect(sourceLabel({ source: "wikipedia_artist", source_name: null })).toBe(
      "Wikipedia, about the artist",
    );
  });

  it("renders nothing without facts, or with only hidden ones for others", () => {
    const { container, rerender } = renderWithProviders(
      <AlbumExtractedFactsView data={null} isOwner />,
    );
    expect(container.textContent).toBe("");
    rerender(
      <AlbumExtractedFactsView data={{ ...data, facts: [data.facts[3]] }} isOwner={false} />,
    );
    expect(screen.queryByText("Extracted facts")).toBeNull();
  });

  it("shows each fact once, by field, with hidden ones for the owner only", () => {
    const { rerender } = renderWithProviders(
      <AlbumExtractedFactsView data={data} isOwner={false} />,
    );
    expect(screen.getByText("Extracted facts")).toBeTruthy();
    expect(screen.getByText("Region")).toBeTruthy();
    expect(screen.getByText("Instruments")).toBeTruthy();
    expect(screen.queryByText("Original copies include a poster.")).toBeNull();
    expect(screen.getByText("Edited")).toBeTruthy();
    expect(screen.getByText(/Extracted by qwen3.5:9b-q4_K_M/)).toBeTruthy();
    rerender(
      <AlbumExtractedFactsView
        data={{ ...data, extraction_available: false, extraction: null }}
        isOwner
      />,
    );
    expect(screen.getByText("Original copies include a poster.")).toBeTruthy();
    expect(screen.getByText("Hidden")).toBeTruthy();
    expect(screen.getByText(/Extraction is off; these were extracted earlier./)).toBeTruthy();
  });

  it("opens the passage on tap, and on hover with a mouse", async () => {
    renderWithProviders(<AlbumExtractedFactsView data={data} isOwner={false} />);
    fireEvent.click(screen.getByRole("button", { name: "San Francisco: extracted, show source" }));
    const pop = await screen.findByTestId("fact-passage");
    expect(pop.textContent).toContain("Extracted from Discogs release notes");
    expect(pop.textContent).toContain("Wally Heider Recording Studio");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    const notable = screen.getByRole("button", { name: /first album to top.*show source/ });
    fireEvent.pointerEnter(notable, { pointerType: "mouse" });
    await waitFor(() => expect(screen.getByText("Read the article")).toBeTruthy());
    expect(screen.getByText(/Extracted as/)).toBeTruthy();
    fireEvent.pointerLeave(notable, { pointerType: "mouse" });
    fireEvent.pointerEnter(notable, { pointerType: "touch" });
  });

  it("lets the owner edit, hide, show and reset", async () => {
    const onChange = vi.fn();
    renderWithProviders(<AlbumExtractedFactsView data={data} isOwner onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "San Francisco: extracted, show source" }));
    fireEvent.click(await screen.findByRole("button", { name: "Hide" }));
    expect(onChange).toHaveBeenLastCalledWith(data.facts[0], { hidden: true });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const input = screen.getByRole("textbox", { name: "Edit region" });
    fireEvent.change(input, { target: { value: "  Bay Area " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onChange).toHaveBeenLastCalledWith(data.facts[0], { value: "Bay Area" });

    onChange.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "San Francisco: extracted, show source" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "a" });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "San Francisco: extracted, show source" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.submit(screen.getByRole("textbox").closest("form")!); // unchanged: nothing saved
    fireEvent.click(screen.getByRole("button", { name: "San Francisco: extracted, show source" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /first album to top.*show source/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Reset" }));
    expect(onChange).toHaveBeenLastCalledWith(data.facts[2], { value: null });
    fireEvent.click(screen.getByRole("button", { name: /poster.*show source/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Show" }));
    expect(onChange).toHaveBeenLastCalledWith(data.facts[3], { hidden: false });
  });

  it("saves through the API and updates the page", async () => {
    m.updateAlbumExtractedFact.mockResolvedValue({
      ...data,
      facts: [{ ...data.facts[0], status: "hidden" }],
    });
    renderWithProviders(<AlbumExtractedFactsBlock releaseId="1065960" friendId={6} />);
    fireEvent.click(screen.getByRole("button", { name: "San Francisco: extracted, show source" }));
    fireEvent.click(await screen.findByRole("button", { name: "Hide" }));
    await waitFor(() =>
      expect(m.updateAlbumExtractedFact).toHaveBeenCalledWith("1065960", 6, 1, { hidden: true }),
    );
  });
});
