import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";
import { Box } from "@chakra-ui/react";
import { LuImage, LuListChecks, LuPlus } from "react-icons/lu";
import PageHeader from "@/components/layout/PageHeader";
import FilterChips, { queryChips, type FilterChip } from "@/components/FilterChips";
import HeaderMenu, { viewModeEntry } from "@/components/layout/HeaderMenu";
import type { TrackViewMode } from "@/hooks/useTrackViewMode";
import type { TrackSearchMode } from "@/api-contract/schemas";
import FiltersPanel from "@/components/FiltersPanel";
import {
  SearchModeSection,
  TrackFilterSections,
  showResultsLabel,
} from "@/components/TrackSearchOptionsModal";
import { searchModeChips } from "@/components/search/searchModes";
import { createEmptyFilters, type TracksFilter } from "@/lib/trackFilters";
import { DEFAULT_ALBUM_SORT, albumSortEntry } from "@/components/AlbumSortMenu";
import { AlbumFilterSections, showAlbumsLabel } from "@/components/AlbumFiltersModal";
import { CommandPaletteProvider, usePaletteScope } from "@/providers/CommandPaletteProvider";

/**
 * The desktop list header (#794, compacted in #1419): the page row (search
 * button, FILTERS, ⋯) and the chip row, every control outlined with a mono
 * label. The search button opens the palette; here it only has a scope to name.
 * View at 1280–1440px.
 */
const meta: Meta = {
  title: "App/List header",
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <CommandPaletteProvider>
        <Story />
      </CommandPaletteProvider>
    ),
  ],
};

export default meta;
type Story = StoryObj;

const initialChips: FilterChip[] = [
  { key: "genre:latin", label: "Latin", active: true },
  { key: "bpm", label: "BPM 110–130", active: true },
  { key: "missingAudio", label: "Missing audio", active: true },
];

function Header({ title, albums }: { title: string; albums?: boolean }) {
  const [view, setView] = useState<TrackViewMode>("card");
  const [query, setQuery] = useState("monkey god");
  const [chips, setChips] = useState(initialChips);
  const [mode, setMode] = useState<TrackSearchMode>("semantic");
  const [panelOpen, setPanelOpen] = useState(false);
  const [missing, setMissing] = useState<TracksFilter>(createEmptyFilters());
  const [sort, setSort] = useState<string>(DEFAULT_ALBUM_SORT);
  const [albumMissing, setAlbumMissing] = useState<Record<string, boolean>>({});
  const [selecting, setSelecting] = useState(false);
  usePaletteScope({ id: albums ? "albums" : "tracks", label: title, query, onSearch: setQuery });

  const filters = albums ? (
    <FiltersPanel
      open={panelOpen}
      onOpenChange={setPanelOpen}
      scope="Albums"
      activeCount={chips.length}
      onReset={() => setChips([])}
      showLabel={showAlbumsLabel(81)}
    >
      <AlbumFilterSections
        genres={[]}
        onAddGenre={() => {}}
        onRemoveGenre={() => {}}
        includeSimilar={false}
        onIncludeSimilarChange={() => {}}
        missing={albumMissing}
        onToggleMissing={(key) => setAlbumMissing((prev) => ({ ...prev, [key]: !prev[key] }))}
        activeCount={chips.length}
        resultCount={81}
        onReset={() => setChips([])}
      />
    </FiltersPanel>
  ) : (
    <FiltersPanel
      open={panelOpen}
      onOpenChange={setPanelOpen}
      scope="Tracks"
      activeCount={chips.length}
      onReset={() => setChips([])}
      showLabel={showResultsLabel(81)}
    >
      <SearchModeSection mode={mode} onModeChange={setMode} first />
      <TrackFilterSections
        genres={[]}
        onAddGenre={() => {}}
        onRemoveGenre={() => {}}
        includeSimilar={false}
        onIncludeSimilarChange={() => {}}
        attributes={{}}
        onAttributesChange={() => {}}
        missing={missing}
        onToggleMissing={(key) => setMissing((prev) => ({ ...prev, [key]: !prev[key] }))}
        activeCount={chips.length}
        resultCount={81}
        onReset={() => setChips([])}
      />
    </FiltersPanel>
  );

  const menu = albums ? (
    <HeaderMenu
      label="Albums actions"
      entries={[
        {
          type: "action",
          value: "add",
          label: "Add album…",
          icon: <LuPlus aria-hidden="true" />,
          accent: true,
          onSelect: () => {},
        },
        viewModeEntry(view, setView, { list: "row", grid: "card" }),
        albumSortEntry(sort, setSort),
        {
          type: "action",
          value: "artwork",
          label: "Album artwork review",
          icon: <LuImage aria-hidden="true" />,
          onSelect: () => {},
        },
      ]}
    />
  ) : (
    <HeaderMenu
      label="Tracks actions"
      entries={[
        viewModeEntry(view, setView, { list: "row", grid: "card" }),
        {
          type: "toggle",
          value: "select",
          label: "Select tracks",
          icon: <LuListChecks aria-hidden="true" />,
          checked: selecting,
          onChange: setSelecting,
        },
      ]}
    />
  );

  const allChips = [...queryChips(query), ...(albums ? [] : searchModeChips(mode)), ...chips];
  return (
    <Box maxW="1160px">
      <PageHeader list>
        <PageHeader.Title meta="4,044 results">{title}</PageHeader.Title>
        <PageHeader.Actions
          search
          desktop={
            <>
              {filters}
              {menu}
            </>
          }
        />
      </PageHeader>
      <FilterChips
        chips={allChips}
        onToggle={(key) => {
          if (key === "query") setQuery("");
          else if (key === "search-mode") setMode("lexical");
          else setChips((prev) => prev.filter((c) => c.key !== key));
        }}
        onClearAll={() => {
          setQuery("");
          setMode("lexical");
          setChips([]);
        }}
      />
      <Box h="240px" borderWidth="outline" borderColor="border.ink" boxShadow="md" />
    </Box>
  );
}

export const Tracks: Story = { render: () => <Header title="Tracks" /> };

export const Albums: Story = { render: () => <Header title="Albums" albums /> };
