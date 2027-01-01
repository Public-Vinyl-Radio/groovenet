# My Collection Search — Project Brief (for Claude Code)

## State Ownership

- See `docs/state-ownership.md` for the canonical state model.
- In short:
  - Zustand owns `Track`/`Album` entities
  - React Query owns request lifecycle, status, and lightweight query metadata
- See `docs/frontend-api-pattern.md` for the frontend API pattern (Zod/OpenAPI route contracts, typed `internalApi/*`, and shared `http` helpers instead of inline `fetch`).

## Overview

- Next.js app to browse, search, and manage a personal DJ track collection.
- Data sources: PostgreSQL (with pgvector) + PostgreSQL full-text + trigram search.
- Features: full-text search with infinite scroll, playlist views, track editing (rating, notes, links), audio analysis, AI helpers.

## Tech stack

- Framework: Next.js 16, React 19, TypeScript
- UI: Chakra UI v3
- Data: TanStack Query v5; search is Postgres full-text + trigram
- DB: Postgres (pgvector), migrations via node-pg-migrate
- Services: optional Essentia API (audio analysis) and GA service

## Run it

- Dev scripts (Node):
  - npm run dev — start Next.js
  - npm run build / npm start — production build/run
  - npm run migrate — run DB migrations (requires DATABASE_URL)
- Docker (recommended for DB + app):
  - docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d db
  - docker compose -f docker-compose.yml -f docker-compose.dev.yml run --rm migrate
  - docker compose -f docker-compose.yml -f docker-compose.dev.yml up app
- Key env vars (see docker-compose.yml and .env):
  - DATABASE_URL
  - Apple/Discogs/OpenAI credentials as needed

## Integration tests

Database tests are `src/**/*.integration.test.ts`, gated on `RUN_DB_TESTS=1`, and
found by `vitest.integration.config.ts` (#1636). `just db-test [filter]` starts a
throwaway migrated Postgres and runs them; CI runs the same glob
(`npm run test:integration`), so a new file needs nothing else. Each file gets its
own database cloned from the migrated one (`src/test/integrationSetup.ts`), so
files run in parallel and cannot see each other's rows; don't rely on data another
file left behind. Suites that roll the schema back are listed with a reason in
`vitest.integration.shared.ts` and run alone (`just db-destructive-test`), as do the
Redis suites (`just redis-test`). `scripts/integration-glob.test.ts` fails when a file
would run nowhere.

## Structure (key folders)

- src/components — UI (e.g., SearchResults, TrackResult, PlaylistViewer)
- src/hooks — data hooks, mutations, cache helpers
- src/lib — queryKeys, helpers
- src/server/repositories — backend DB access (*Repository.ts files)
- src/server/services — backend-only services (DB, Redis, external APIs)
- src/services — frontend-only: http.ts, aiService.ts, backupService.ts, internalApi/
- src/providers - React context providers
- src/types — domain types (Track, etc.)
- migrations — node-pg-migrate scripts

## Data model highlights

- Track (src/types/track.ts):
  - star_rating?: number
  - bpm/key/danceability (string-ish), notes, tags, urls, duration_seconds, username

## Query keys (centralized)

- src/lib/queryKeys.ts
  - tracks: (args) => ["tracks", args]
    - args: { q?, filter?, limit?, mode?, page? }
  - playlistTrackIds: ["playlist", playlistId, "track-ids"]
  - playlistTracks: ["playlist-tracks", ...ids]
  - playlistCounts: ["playlistCounts", ids]

## Search results shape

- Infinite search returns pages of: { hits: Track[], estimatedTotalHits, offset, limit }
- Single-page mode uses the same page shape (no pages array).

## Caching and optimistic updates

- Refer to `docs/state-ownership.md` for current rules.
- Summary:
  - Query hooks fetch/hydrate into Zustand stores
  - Entity reads render from Zustand
  - React Query cache updates are for non-entity metadata/refs and invalidation

## UI notes

- TrackResult renders star rating as controlled value (reflects cache updates).
- SearchResults uses useSearchResults (infinite/page) and intersection observer for loadMore.
- Playlist views use playlistTrackIds + playlistTracks.

## UI conventions

- **Command palette (#1141):** pages register search and existing action handlers
  with `usePaletteScope` from `CommandPaletteProvider`. The latest mounted scope
  wins; updates keep its priority and unmount restores the previous scope. List
  pages own their query/filter URL writes. **List pages search only through the
  palette (#1419, reversing #1143's "inline search stays"):** Tracks, Albums, Artists,
  Genres and Playlists have no search field. Their scope passes `query` (the page's
  current words) and `onSearch`; opening the palette pre-fills `query` and highlights
  "Search <scope> for …". The page shows the words as the first chip (`queryChips`,
  "Search: cumbia"), which clears them, as does Clear all; `?q=` deep links still work.
  Desktop headers open it from `PaletteSearchButton variant="desktop"` (a 240px
  "Search <scope> ⌘K" outline button, first in the actions, via
  `PageHeader.Actions search`). Track detail opts its header menu into
  registration with `paletteScope`; menus on cards never register. Backspace in
  an empty palette input clears the scope until the next opening. Palette usage
  analytics carry only command and scope enums, never search text.
  **Phone (#1145):** below `md` the palette is a full-screen sheet sized to
  `visualViewport` (published as `--palette-vh`/`--palette-top` on `<html>`), and
  every `PageHeader` carries a search button (`PaletteSearchButton`). An empty
  query shows now playing, recent opens/searches (`lib/paletteRecents`, per-device
  `localStorage`, capped at 8) and page actions. Row play and ⋯ buttons are
  siblings of the cmdk item; long-press or ⋯ opens a `RetroDialog` action sheet.

- **Keyboard shortcuts (#1421):** `src/lib/shortcuts.ts` is the registry (id, label, default
  combo, `rebindable`) and the one combo matcher (`matchesCombo`; `Mod` is ⌘ on Mac, Ctrl
  elsewhere). Settings → Keyboard shortcuts lists every entry, rebindable ones with a
  recorder; overrides are per browser (`localStorage["gn-shortcuts"]`, no API). To add a
  shortcut: add an entry to `SHORTCUTS`, read it with `useShortcut(id)`, match events with
  `matchesCombo`, and put its handler in a hook like `useSidebarShortcut` (quiet while the
  palette or a dialog is open, below `md` when it needs the sidebar, and in `contenteditable`
  fields; `preventDefault` only when it fires). Add an `AnalyticsEvents` palette `command` if
  the palette offers it too. The palette and player keys are listed but still handled in
  `CommandPalette`, and are not rebindable.
- Display art goes through `artworkOf` (client) / `coverUrlSql` (server): `audio_file_album_art_url` first, then `album_thumbnail`, then the placeholder.
- **Page headers (#995):** one `PageHeader` per page and one h1, supplied by
  `PageHeader.Title`. Keep raw Chakra `Heading as="h1"` inside
  `components/layout/PageHeader/` only; ESLint enforces this boundary. Use
  Display 600 at 28/36 on desktop and 20/24 in the phone bar. Put an optional
  count or summary on the title baseline in the Labels face, 13/20, muted.
  Close the header with a 2px ink rule on desktop and phones; tabs replace the
  rule when present. Context, title, actions, tabs and toolbar compose from
  `PageHeader` parts. The audited route inventory and migration notes are in
  [`docs/design/headers-audit.md`](docs/design/headers-audit.md).
  **Long names (#1214):** detail pages whose names run long (track, album,
  playlist) pass `phoneTitle` ("Track", "Album", "Playlist"): below `md` the
  52px bar shows that label (`aria-hidden`) while the h1 keeps the full name,
  visually hidden, for screen readers; from `md` up the bar shows the name as
  before. Such a page shows the full name as the first line of its content on
  phones: Body face, semibold, 20/26, wrapping to at most 3 lines, never a
  heading. Pages that don't pass it are unchanged. Artist and genre names stay
  in the bar.
- **Empty library (#1246):** `useLibraryEmpty` answers "loading", "empty" or "ready" from the
  libraries list (never from a page's search or filters), and Home, Albums and Tracks render the
  one shared `EmptyLibrary` for "empty": no library selected yet, or one with no albums. It
  carries the Discogs import (the same import job as Settings → Libraries, via
  `useDiscogsImport`), says what is missing when `GET /api/friends/libraries` reports
  `discogs_token_set: false` or no username, and offers "Resume import" after a failure. After an import started there, Home shows `FirstImportChecklist` until dismissed
  (per device, `lib/firstImport.ts`); its steps come from `firstImportSteps.ts`, which reads
  `/api/status` for Essentia, the GA service and embeddings and names the key or profile each
  needs.
- **Section headings (#995):** use `SectionHeading` for display-face section
  titles at 18/24, with `level` choosing h2 or h3. Use `SectionLabel` for
  Labels-face strips, overlines and bars; choose its variant and explicit line
  height. The recap strip is a `SectionLabel`, not a `SectionHeading`.

Storybook: run `just storybook` separately from the repo root for component dev
on port 6006; set runtime `STORYBOOK_URL=http://localhost:6006` in the dev app.
App images build and verify `public/storybook` automatically before Next.js,
then serve it at `/storybook/index.html`. Never mount a host Storybook directory
over that image path. `just build-storybook` is for optional local inspection;
generated output must stay untracked. See the root README's Storybook workflow.

Chakra UI v3 on `src/app/chakraTheme.ts`, which makes colour palette-driven.
Reference only tokens that exist: an undefined one (`brand.0` was) compiles to
an invalid value the browser drops, so it fails silently.

- **Colour:** semantic tokens over raw scales — `bg`, `bg.subtle` (toolbars,
  active nav), `bg.muted` (row hover), `bg.panel` (inputs, popovers, dialogs),
  `fg`, `fg.muted` (secondary text), `border` (`border.ink` for the 2px outline of
  controls and containers; it reads `--gn-outline`, not `--gn-ink`, so a fill or
  text is `fg`, never `border.ink`). All of them read `--gn-*`
  variables, so they follow the palette; raw scales (`gray.500`, `blue.500`)
  do not, and ESLint rejects them (`no-restricted-syntax` in
  `eslint.config.mjs`) in colour props and `colorPalette`.
- **One accent:** `accent.solid` or `colorPalette="accent"` for the primary
  action, selection and playback progress. Toggles that are on (the filter
  modal's missing chips, LIST / GRID) are the exception: a solid ink fill
  (`colorPalette="neutral"`). A `Switch` that is on is an accent fill with a
  checked knob; off is an empty box with a small hollow knob (#899). Never two solid
  accent buttons side by side; `colorPalette="danger"` only for destructive
  actions. `colorPalette="neutral"` for inactive chips and plain badges.
  `overlay.*` tokens (`overlay.fg`, `.fg.muted`, `.track`, `.scrim`,
  `.backdrop`) are for content over artwork or scrims; they don't change with
  palette or mode.
- **Palettes:** a palette is a block of `--gn-*` CSS variables chosen by
  `data-palette` on `<html>` (server-rendered in `layout.tsx`, so no flash),
  independent of the `.dark` class that `ColorModeProvider` sets. The variable
  list is `paletteVariableNames` in `src/app/palettes/types.ts`: `--gn-ground`
  (page), `--gn-surface` (panels), `--gn-ink` (text and ink fills), `--gn-outline`
  (the strong 2px outline; equal to ink in every preset), `--gn-ink-muted`, `--gn-border`,
  `--gn-accent-{solid,fg,subtle,contrast,muted,emphasized,focus-ring,border}`,
  `--gn-shadow`, and `--gn-status-{missing,analysis,genre,success}-{fg,subtle,border}`.
  Every palette defines every variable in light and dark. To add one: create
  `src/app/palettes/<id>.ts` exporting a `Palette`, register it in
  `palettes/index.ts`; `chakraTheme.ts` emits `[data-palette="<id>"]` and
  `[data-palette="<id>"].dark`, and `palettes.test.ts` checks completeness and
  WCAG contrast and that the status colours differ in lightness. The presets
  are Sleeve (default), Riso (cream, fluorescent pink, teal), Midnight (navy,
  cream, amber) and Mono (black and white). An optional `contrast: "AA" | "AAA"`
  on a `Palette` (default AA) sets the bar: AA is 4.5:1 for text pairs, AAA is
  7:1 (Mono declares it); borders, focus rings and icon-sized pairs stay at
  3:1 either way. A failure names the palette, mode and pair. Nothing else to wire up: Settings →
  Appearance builds its picker from the registry (a card per palette, named
  from its id), and `PUT /api/settings/appearance` validates against it. The
  palette is a shared server setting (`appearance_settings`), read by the root
  layout; light/dark/system is per device in localStorage via
  `ColorModeProvider`. An unknown `data-palette` falls back to
  the default palette (Sleeve), which is also declared on `:root`. Every
  palette's values are provisional until #664 is signed off; change them in the
  palette's own file only.
- **Custom palette (#671):** one saved palette, shared like the preset choice,
  with the reserved id `custom` (`customPaletteId` in `src/app/palettes/custom.ts`;
  never in the registry). `appearance_settings.palette` may be `custom` only while
  a valid `custom_palette` is stored; otherwise every reader falls back to Sleeve.
  - **Stored shape (`CustomPalette`, nullable `custom_palette jsonb`):** `base`
    (a preset id, supplying the status colours) plus, for `light` and `dark`,
    exactly six colours `ground`, `surface`, `ink`, `outline`, `accent`, `shadow`
    (`outline` may be missing in stored or submitted data and then equals `ink`, so palettes saved
    before it existed render unchanged; parsed output always has it). Inputs only;
    everything else is derived at render time, so a better derivation reaches
    palettes already saved. Never store or accept free-form CSS.
  - **Validation:** every colour must match `^#[0-9a-fA-F]{6}$` (lowercased on the
    way in). `customPaletteSchema` (zod, in `custom.ts`) is the one definition: the
    PUT body, the response, `parseCustomPalette` on the DB value and the layout all
    use it. Invalid input is a 400; an invalid stored row is "no custom palette"
    (default palette), never an error. The values end up in a `<style>`, which is
    why `customPaletteCss` throws on anything that isn't `#rrggbb`. The API accepts
    `{ palette, fonts, customPalette }`, all optional; `customPalette: null`
    deletes it (and resets `palette` to the default if it was in use).
  - **Rendering:** when the saved palette is `custom`, `layout.tsx` renders
    `<style id="gn-custom-palette">` in `<head>` with `:root[data-palette="custom"]{...}`
    and `:root[data-palette="custom"].dark{...}`. The extra `:root` outranks the
    default palette's `:root` block whatever the stylesheet order. On the client
    `applyCustomPaletteStyle` (in `useAppearanceSettings`) injects or removes the
    same element when a palette is chosen, saved or deleted, and the hook's
    rollback restores it.
  - **Derivation (`derivePalette`, pure, deterministic):** `ink-muted` and `border`
    are ink mixed toward ground (`border`, the soft divider, deliberately not from `outline`: a weak
    outline would drag every divider below 3:1); `outline` is the typed colour, never altered; accent tint/muted/emphasized are ground mixed toward
    the accent; `accent-fg`, `focus-ring`, `accent-border` start at the accent;
    `accent-contrast` is the first of ground, ink, white, black that reads on the
    accent. Status colours are the base preset's, unchanged. Derived colours are
    pulled toward ink (or, for the tint, ground) in 2% steps until their AA pair
    passes. **Colours the user typed are never altered:** a failure caused by them
    (ink near ground, an accent near the ground, status text on a new ground) is
    reported by `checkContrast`/`contrastFailures`, which hold the same pairs as
    `palettes.test.ts` at AA (outline on ground and surface at 3:1). Saving is never blocked: the editor lists failing
    pairs per mode, asks to confirm, and stores nothing about the warning.
  - **Changing the derivation safely:** it changes how saved palettes look, so
    edit `deriveMode` in `custom.ts` only with `custom.test.ts` open: the pinned
    Sleeve outputs there will move (update them deliberately), and "a custom palette
    copied from each preset passes every AA pair the preset passes" must still
    hold. Add a variable to `paletteVariableNames` and `deriveMode` must produce it
    (the completeness test fails otherwise). Keep every output `#rrggbb`.
  - **Editor:** `CustomPaletteEditor` (Settings → Appearance). The live preview
    scopes the draft by setting `--gn-*` inline on its wrapper, so the page is
    untouched until Save. Catppuccin/Nord presets (#689), Classic (#672),
    import/export and several saved palettes are out of scope.
- **Per-device appearance (#1251):** the saved palette, corners, shadows, custom palette
  and fonts are the _default_; each device may override any field in one
  versioned localStorage key (`gn-appearance`, `src/app/appearanceOverride.ts`).
  Resolution per field: override, then saved, then built-in default; an invalid
  stored field is dropped alone (validated by the same registries and
  `parseCustomPalette`). An inline `<head>` script (`appearanceScript.ts`, after
  the server's custom `<style>`) applies it before first paint; it takes the
  request's `x-nonce` and accepts a stored custom-palette stylesheet only if it
  matches `customCssPattern` (hex declarations only). `useDeviceAppearance`
  edits the device; "Use as the default for everyone" is the existing PUT, then
  clears those fields. Storage that throws falls back to the saved value, and
  writes then live in memory for the page. The API and OpenAPI are unchanged.
- **Status** tokens `status.{missing,analysis,genre,success}.{fg,subtle,border}`
  carry the badge meanings below.
- **House style (#667):** the whole look lives in `src/app/houseStyle.ts`
  (shape tokens, shadows, font tokens, recipe overrides, focus ring), wired in
  by `chakraTheme.ts`. Components don't restyle themselves: reach for a
  token or variant, not a literal. Values there are provisional until #664 is
  signed off; tuning is a one-file change. There is no Classic style switch.
- **Shape:** every radius token reads `--gn-radius`: `0` by default, `6px` under
  `data-corners="rounded"` (the Corners setting: `src/app/corners.ts`, the
  `appearance_settings.corners` column, server-rendered on `<html>` next to
  `data-palette`, `cornerBlocks` in `chakraTheme.ts`). So `borderRadius="md"`/`xl`/...
  are all the same step; use a token, never a pixel literal (CSS: `var(--gn-radius)`).
  Don't pick a size on a new component. `full` stays for round things only
  (avatars, dots). Controls and containers carry a 2px outline
  (`borderWidth="outline"`, `borderColor="border.ink"`); a literal `1px` is for
  ruled dividers inside a block (`borderWidth="rule"`).
  A child flush against a rounded outline uses `innerRadius` (`src/app/corners.ts`)
  or the frame clips (`overflow="clip"`): a strip, row, band or image with its own
  fill otherwise paints over the border's inner curve at the corners.
- **Shadow:** hard offsets, no blur, never a literal (`shadowLiterals.test.ts`
  fails on a `box-shadow` literal outside `houseStyle.ts`). `boxShadow="sm"` (3px) for
  compact controls, `md` (6px) for containers: cards, dialogs, popovers, menus,
  drawers, the list block. They read `--gn-shadow`, which a palette must keep
  opaque (`palettes.test.ts` checks it). Hover is a background step, never a lift.
  Every offset is `calc(<offset> * var(--gn-shadow-scale))`, and the solid
  button's press shift is scaled the same way: the scale is 1, and 0 under
  `data-shadows="off"` (the Shadows setting: `src/app/shadows.ts`, the nullable
  `appearance_settings.shadows` column where null means on, `shadowBlocks` in
  `chakraTheme.ts`, server-rendered on `<html>` next to `data-corners`). So off
  needs no per-component change; a new shadow is a token, never a literal.
  **Room for the shadow:** a block that reserves space on its right or bottom for its
  6px shadow (`pr`, `mr`, `pb`) uses `var(--gn-shadow-room)` (6px, or 0 when off), never
  a `6px` literal, so blocks stay centred with shadows off.
- **Player (#792):** solid `bg` surfaces, never artwork behind text. Transport is
  `TransportStrip` (`components/player/TransportControls.tsx`): previous,
  play-pause and next as one outlined row of keys with one hard shadow, the
  play-pause key solid ink; the mini player and the queue use its 48px
  `SquarePlayButton`. Sliders are `RetroSlider`: 10px outlined track, accent
  range, square ink thumb, named for keyboard and screen readers. Times and
  meta (`A1 · 134 BPM · 7A`) are mono. Phones: mini player, then a full-screen
  Now playing / queue; desktop: a bar docked full width under the sidebar, and
  a 400px queue panel that sets `data-queue-panel` (`--queue-panel-w`). Player covers
  (mini player, docked bar, Now playing) use the 1px `rule` border, set through
  `--gn-cover-border-width` (`playerCoverBorder` in `houseStyle.ts`) on those surfaces' roots;
  every other cover keeps 2px. From xl
  (1280px) it also sets `data-queue-docked` (`--queue-w`, which the shell's
  content padding makes room for); between md and xl it overlays the page with
  a scrim instead of squeezing it. Clearing the queue is one tap and an
  Undo toast, never a dialog.
- **App shell (iOS PWA):** `viewport-fit=cover` + `black-translucent`, so the page
  draws under the status bar; an opaque `--safe-top` strip in `AppShell` caps it.
  The bottom chrome publishes `--tabbar-h`, `--player-h`, `--chrome-bottom`,
  `--queue-w` (`houseStyle.ts`, driven by `data-player` / `data-tabbar-hidden` /
  `data-queue-panel` on `<html>`):
  size content padding and fixed overlays from those, never from literals.
  `PageHeader` (`components/layout`) is the phone page title bar: 52px
  (`--header-h`), sticky at `top: var(--safe-top)`, 2px ink rule. Mounting one
  sets `data-page-header` on `<html>`, which swaps the shell's `--content-pt`
  (safe-top + 28px) for plain safe-top; pages not yet migrated keep the old gap.
- **Lists:** a list is ONE outlined block with ruled dividers and ONE shadow for
  the whole stack (the track rows in `SearchResults`, record care, spins), never
  a shadow per row; 50+ results stay calm that way.
- **Buttons:** `size="sm"` by default, `xs` inside cards and dense rows;
  `variant="outline"` is the default and `ghost` the low-weight action
  (`color="fg.muted"` for tertiary): both are quiet, with no shadow. `solid` is
  the one primary action: ink outline, hard shadow, and a press that shifts it
  2px down and right while the shadow shrinks (nothing moves under
  `prefers-reduced-motion`). Every variant, ghost included, labels in the mono face: the line is action versus
  content, so a ghost button whose text is data (a playlist's name) opts out at the
  call site with `fontFamily="body"`, never in the recipe. Icon-only
  buttons need an `aria-label`.
- **Focus:** a solid 2px ring in the palette's focus colour, offset 2px so the
  border never hides it. Recipes use `focusVisibleRing="outside"`; the global
  `:focus-visible` rule covers anything else, including custom controls. Don't
  write `outline: none` without a replacement. The default `gray` palette's
  `focusRing` is remapped to the accent ring, so unstyled controls meet 3:1.
- **Badges** have six roles (#963), each a component in `components/ui`, styled
  by its recipe in `houseStyle.ts` (`roleRecipes`). Product code renders a role,
  never Chakra's `Badge` or `Tag` or a hand-built tag: ESLint rejects both
  (`no-restricted-imports`, and a `no-restricted-syntax` heuristic for a ring at a
  tag's height). Pick by meaning, not by look:
  - `StatusTag tone="missing|analysis|success|neutral"`: a state to notice or act
    on (No BPM, Failed, Paused, Sleeve unknown). Never solid.
  - `CategoryTag`: genre, style, mood, and nothing else uses the genre purple.
    Track genres, Discogs genres and styles look the same; `unreconciled` is
    dashed; `count` reads "Cumbia · 12". Genres go through `GenreBadge`.
  - `MetaTag`: a value (key, BPM, era, a count with its noun). `variant="id"` is
    the library ID, the one accent tag; `variant="raw"` keeps a path's case in mono.
  - `SourceTag stroke="solid|dotted|dashed|double|fill"`: provenance and output
    (Vinyl, Via CLI, Auto, On Lounge), a 2px ink ring that reads without colour.
  - `CountTag variant="plain|strong|dot"`: a bare number; `dot` (accent) is a
    notification.
  - `FilterChip`: pressable and removable (see Filter chips below).

  Every tag uses the Labels face, uppercased by CSS: write labels in sentence
  case. sm is 20px (11px text), xs 16px (10px). Passive tags have a 1px `rule`
  ring; source tags and chips a 2px `outline`. A tag rendered `asChild` as a
  link or button gets an underline on hover and the focus ring, nothing more.
  Roles name their tokens, never `colorPalette.*`: `badgeRoles.test.ts` checks
  every colour a role recipe uses exists in every palette, light and dark.
  Always text, never colour alone. A keyboard hint (⌘K) is a `kbd`, not a tag.
  Storybook: **Design/Badge roles** (palette and mode controls, plus the
  migration map from the 18 audited looks).

- **Track rows** (`TrackResult layout="row"`, `TRACK_ROW_HEIGHT` = 80, also the
  virtualiser's `estimateSize`; cover `LIST_ROW_COVER_SIZE` = 60px, shared with the
  album row so LIST views match; the dense card keeps `TRACK_DENSE_CARD_COVER_SIZE`): three-line first cell (title, artist,
  `Album · Year`), then a Release cell that holds what must never clip (library
  ID as an `id` MetaTag, side/position, extras) and wraps instead of truncating. The
  key cell is `KeyChip`, a MetaTag that keeps its wheel dot. Header and rows share
  `trackRowGridCss`; Rating, then Genre and Key, drop off as the list block (a
  `container-type: inline-size` ancestor) narrows (Track is capped between 780 and 1040px so the
  spare width goes to Genre). Rows flag only a low-confidence BPM or key with "!" (no neutral
  "i"), and their menu is the cards' quiet ghost `xs` icon button with a 44px hit area
  (`TrackRowContext`). Anything that can overflow ends
  in an ellipsis with a `title` tooltip; never cut a badge or tag mid-glyph.
  A list that offers Rows/Cards uses `useTrackViewMode` (persisted `searchViewMode`,
  phones always cards) and `TrackViewToggle`; search, the track page's Related
  tracks and the playlist page do. Unvirtualised rows go in one outlined block
  with a single shadow. Playlist rows are draggable (`DraggableTrackList` draws
  the block itself for standard-density rows, numbers them with `listPosition`,
  and gives the lifted row its own outline); `onRowClick` fires only for clicks
  on bare row, never on links, buttons or popovers.
- **Track identity (#1063):** a track's title, artist, album and cover go through
  the shared parts in `components/TrackIdentity.tsx` (`TrackIdentity`,
  `TrackTitleLink`, `TrackCoverLink`, `trackHref`), never hand-built links or
  plain text. Title → `/tracks/{id}`, artist → `ArtistLink` (the one place
  `artistHref` changes for artist pages), album → `AlbumLink`; a part missing its
  id is plain text. Links stop propagation, so a clickable or draggable row fires
  `onRowClick` only on bare row. The cover link is `aria-hidden` and `tabIndex={-1}`:
  never two tab stops for one target. Dense phone rows pass `links="title"` or
  `"none"`. Pickers, menus, dialogs, toasts and forms stay plain text, and a link is
  never nested in a button (give the row a sibling overlay button instead, as
  `QueueList` does).
- **Track page** (`/tracks/[id]`, `TrackHeader`; #1214): on phones the card opens
  with the full title across its width, above the cover. Under the library ID (the one
  accent `id` tag) the file's format is a mono meta line with units (`AAC · 267 kbps`),
  a quiet ghost `xs` button with a file icon that opens File info (`FileInfo
trigger="meta"`), never a tag. The last fact reads **Side** (`A1`) only when the
  position starts with a side letter, else **Track** (`9`) (`trackPositionFact`, on
  `parseTrackPosition`). Genres are one labelled row per source (`TrackGenresSection`):
  **Genres** (the track's, linked), **Album** (Discogs genres and styles), **File** (the
  audio file's tags, plain), the Labels-face label in a fixed column; empty rows are
  left out and a genre shows once. Lyrics live in a `RetroDialog` (`TrackLyricsDialog`,
  full screen on phones) opened from the ⋯ menu's **Lyrics** / **Add lyrics** item
  (`onOpenLyrics`), offered only once the lyrics read says the track is the owner's
  (#1176), never as a page section. Each fact shows once (#1231): the trail ends at the album
  (`Tracks / <album>`, every crumb a parent, so the h1 alone names the track) and the title has no
  meta line, since the card holds the ID, duration, BPM and key. The rating sits in the info
  column, always visible (`TrackHeaderRating`): the stars at rest on desktop, a 44px tap opening
  `TrackRatingDialog` on phones. On phones Ranking and Libraries sit in
  `SuggestionSettingsDialog`, opened from the sliders button on the Suggestions heading row, and
  the summary line names both (`5 of 116 · Selector · This library`). The Suggestions scope toggle
  (`SuggestionScopeToggle`) sizes to its content at the right end of the summary line,
  with a 44px hit area from an invisible extension on phones. The playlist's Suggestions
  panel has no toggle: Ranking and Libraries are in `SuggestionSettingsDialog` in every form.
- **Playlist Suggestions panel** (`SuggestionsPanel`; #1233): one component in three forms, chosen
  by `useSuggestionsForm` from the width of the block that holds the list (`splitRef` in
  `PlaylistViewer`), not the viewport: a bottom sheet below `md`, the docked sidebar from
  `SUGGESTIONS_DOCK_MIN_WIDTH` (the list's `TRACK_ROW_MID_MIN_WIDTH` of 780px, so it keeps
  Release, Time, BPM / Key and Genre, plus a 16px gap and the panel's 400px), a modal in between.
  The form is measured in a layout effect when the panel opens and the panel renders nothing
  until then, so it never paints one form and flips; it also follows the container's resizes.
  Header: title, settings button, close. Body: the target line (`Suggesting for: whole playlist ·
adds to the end` or `Suggesting after: “Title” (3) · adds after it` with a × back to the whole
  playlist), one summary line (`17 suggestions · 134 BPM · 3B · Default · This library`), the two
  inline filters. Opening from the page menu starts on the whole playlist; a row offers `Suggest
after` on hover or focus (icon, desktop row layout) and in its menu. The modal and the sheet stay
  open across adds and confirm in the footer (`Added “X” after “Y” · 2 added`). **The list never
  reloads on an add:** `usePlaylistTracksQuery` keeps the previous data while a changed list loads
  (`keepPreviousData`), `PlaylistViewer` is keyed by playlist so skeletons are for the first load
  of a playlist only, and an added `Track` goes into the store so its row draws at once.
- **Track cards** (`TrackResult`, the default `layout`; #722): the container is a 2px
  `border.ink` outline with `shadow-md`, so a grid of them needs `padding: 0 var(--gn-shadow-room) var(--gn-shadow-room) 0`
  and a 20px gap (14px between stacked cards; the title is in the Body face; the card carries `mb: 14px`, a caller with
  a row gap tops it up). Artwork is 120px on desktop and 64px on a phone; the corner
  menu is an `xs` outline button on desktop and an absolutely positioned 44px target on a
  phone, where the title and artist rows reserve 32px for it. The meta line is plain text
  in this order: library ID (label face, bold, `accent.fg`), side, duration, `N BPM`,
  key (dot, bold Camelot code, key name, which phones drop to the tooltip), notes icon.
  On a card the key is plain text, not a tag; a "!" follows it, and the BPM, only below
  the confidence threshold. Genre tags go through `GenreBadgeRow` (Category tags):
  one fitted line on desktop (`GenreBadgeRow fitDesktop`), one line with the first three on a
  phone, and in both the hidden rest behind `OverflowTags`' "+N". **Fixed heights (#1419):** the
  meta line (`TRACK_CARD_META_LINE_H`) and tag line (`TRACK_CARD_TAG_LINE_H`) never wrap, so
  every card is `TRACK_CARD_MIN_H`, shared with album cards so the two grids match. The "+" and the star rating
  show on hover on desktop only. On a phone a rated track shows `★4` on the meta line
  after the key (#1119); it is a sibling button (never inside a link) that stops
  propagation and opens `TrackRatingDialog`, five 44px stars plus "Clear rating", saving
  through the same `saveTrack` path on tap. Unrated cards show nothing there: they rate from
  the card menu's Rating row, which sits right under the action tiles and which
  `TrackActionsMenu` recognises through `TrackCardContext`.
- **Album cards** (`AlbumResult layout="card"`; #1121): one album card everywhere, the
  Track card's shape (title in the Body face; outline, `shadow-md`, `mb: 14px`, the 120/64px cover beside title,
  artist, label · country (year), meta line, genre tags, hover rating, corner menu). Its tag line
  is the ownership, market, Bandcamp and missing tags, then genres: fitted with "+N" from `md`
  (`FittedTagList`), one scrolling line on phones; on phones label joins the artist line.
  Grids use the full card **at every width, phones included** (one column), through
  `AlbumCardGrid`: one column, two from `md`, 20px column gap, room for the shadow. The
  Albums GRID, a genre's Albums tab and the artist page share it. `size="compact"` is only
  for horizontal scrollers (Home's and the genre index's New arrivals on phones): a
  vertical tile, cover edge to edge, then title and artist in the full card's type scaled
  down and one meta line; the whole tile is one link (`aria-label="Open <title>"`) with no
  link inside it (the artist is plain text), no menu and no rating, so it doesn't load the
  card's action hooks. `size` takes a responsive value (`{ base: "compact", md: "full" }`)
  instead of an `isMobile` branch. `meta` is the caller's slot: on compact it replaces the
  mono `year · format` line (Home passes plays + the rating chip); on full it is its own
  line under the meta line (the artist page's "Appears on"). `layout="row"` is the album
  table, the Albums LIST view; there are no other album layouts. Its rows are exactly
  `TRACK_ROW_HEIGHT`, content centred, with the ownership, market, Bandcamp and missing tags
  fitted into the Release column after the library ID (#1419).
- **"+N" (`OverflowTags`, `components/ui`; #1419):** wherever a tag line is cut short
  (`FittedTagList` / `FittedGenreList`, `GenreBadgeRow`'s phone line, album cards and rows) the count
  is a button that opens a Chakra popover listing the hidden tags as the row draws them (genres stay
  links): an overline heading ("2 more genres"), at most 280px wide, scrolling past 240px. Its clicks
  stop at the wrapper, so a row's own click never fires; no native `title`.
- **List header** (Tracks, Albums, Artists, Genres, Playlists; #794, compacted in #1419): two
  rows, no toolbar box, every control a 40px, 2px outline with mono capital labels
  (`components/layout/ListHeader.tsx`, `PageHeader list`).
  1. Page row: the search button, then FILTERS (Tracks, Albums; keeps its `· N` count), then
     the ⋯ `HeaderMenu`. Nothing else. Phones keep the header search icon and kebab.
  2. Chip row: `FilterChips`, query chip first, with the mono result count (`summary`) at its
     right end. Artists' A–Z row stays directly under the rule.

  Spacing is `pageHeader.list` in `houseStyle.ts`: rule → chips 12px, chips → list 16px, rule →
  list 16px when there are no chips (the chip line keeps the 4px difference).
  **`HeaderMenu`** (`components/layout/HeaderMenu.tsx`) is the header ⋯: entries are actions
  (`accent` for the page's primary one, e.g. "Add album…" first on Albums), labelled radio groups
  (View via `viewModeEntry`, Albums' Sort by via `albumSortEntry`, Playlists' Show) and toggles,
  with a separator between kinds; `placement="phone"` is the 44px kebab. Reuse it for any header's
  secondary controls (Downloads, Home, the genre page) rather than adding buttons to the page row.
  A non-default choice that filters (Playlists' owner, Tracks' search mode) also shows a chip.
  Downloads and Home use it too (#1421): pass `desktop={<HeaderMenu .../>}` and
  `phone={<HeaderMenu placement="phone" .../>}` to `PageHeader.Actions` (not
  `actions` with `desktop: "menu"`). Downloads' ⋯ holds Refresh jobs and Clear all jobs;
  its state strip (`SegmentedControl framed`, counts and filter in one, writing `?state=`)
  replaced the select and stat cards. Home's ⋯ holds the owner-only "Sync with Discogs"
  (`useHomeSync`: primary account only, disabled with the reason when Discogs isn't
  configured, "Syncing… <progress>" while it runs, a failure toast with Resume import)
  and "View sync log", which links to Settings → Libraries because `DiscogsSyncDialog`
  needs Settings' providers.

  The genre page (#1420) is an exception too: its header holds the Albums / Tracks toggle (no
  counts; the header meta has them, and phones show them in a line under a full-width toggle)
  then the ⋯ (`Genre actions`: View on desktop Tracks, Play all, Shuffle). A disabled action
  can carry a `reason` (its tooltip).

  The playlist page is the other exception (#1231): its View (List / Grid) and Order by live in the
  kebab menu, not the header, because that header holds the playlist's own actions and Order by
  only matters at the moment you sort.

- **Filters** live in one place per page: a `*FilterControls` object the page builds
  once and spreads into both the phone modal (`TrackSearchOptionsModal`,
  `AlbumFiltersModal`, titled "Sort & filter" on Albums) and the desktop `FiltersPanel` (a 460px popover under FILTERS,
  the modal's shell: ink label strip, `*FilterSections`, fixed `FiltersFooter`). Never
  give the panel its own state. Changes apply as they're made; "Show N" only closes. Albums' sort
  is the exception to "same sections in both": phones get a "Sort by" dropdown section at the top of the
  modal (`AlbumSortSection`, from the page's one sort state; Reset leaves it alone) and desktop has it
  as the ⋯ menu's Sort by radio group, so the panel never renders sort. Tracks' search mode is the
  first section of both the panel and the phone modal (`SearchModeSection`); a non-Keyword mode is
  also a chip ("Mode: Semantic").
- **Filter chips** (`FilterChips`): square, outlined, surface fill, an x, named
  "Remove filter …"; "Clear all" is an underlined text button. "+ Similar genres" is
  its own chip while Include similar is on; once the results say it added nothing,
  the chip reads "No similar genres" instead (#899). Give a chip `count` where the data already
  has one (genre chips take the facet counts); the label becomes "Genre · 41". Don't
  add a count query for it.
- **Type:** four user-selectable roles, each with a curated list in the
  registry `src/app/fontChoices.ts`: **Display** (the `heading` token: page
  titles, section headings), **Body** (`body`: UI text), **Labels** (`label`:
  buttons, tags and chips, tabs, navigation, overlines and section strips) and
  **Data** (`data`: IDs such as LP-342, numbers and counts, BPM and key, times,
  the player meta line, file paths, code and prompts). Words are Labels; numbers
  and IDs are Data, with `fontVariantNumeric: "tabular-nums"`. **Display is for page titles
  (`PageHeader.Title`) and section headings (`SectionHeading`) only**: anything repeated
  in a list (card, row and tile titles) uses Body and gets its hierarchy from weight and
  size, so a Display or Body choice never makes a grid read as headlines. Each role lists a curated
  set of choices (Labels and Body run long, #1245); the first (`default`) is the app's own face and the last is
  `system` (`system-ui` / `ui-monospace`, no file). Body also offers the mono
  faces (`plex-mono`, `jetbrains-mono`, `space-mono`, `iosevka`, `iosevka-charon-mono`,
  `martian-mono`, `monaspace-xenon`, `commit-mono`, `courier-prime`, `dm-mono`, `maple-mono`, `system-mono`) and the
  proportional `space-grotesk` and `iosevka-charon`; ids are unique per role. A face with fewer
  weights than the role uses (Space Mono and Courier Prime: 400/700; Charon: 400/500/700) is
  declared with only the cuts that exist, so the browser picks the nearest real one and never
  synthesises bold. `fontRoleIds`,
  `isFontChoiceId`, `resolveFontChoice(role, value)` (unknown, missing or
  another role's id is the default) and `fontChoiceIdsFor(role)` derive from it,
  and so do the `PUT /api/settings/appearance` validation, the OpenAPI enums,
  the Settings → Appearance → Typography picker and the CSS.
  - **Data and the `mono` token:** Data's `default` is **"Same as Labels"**
    (`var(--gn-font-label)`), so an install is consistent on upgrade and the Labels
    and Data faces never show as two different monospaces; choosing a face splits
    them. The `mono` token is an alias of `data` (`var(--gn-font-data)`), so
    existing `fontFamily="mono"` call sites follow the Data choice and are left
    alone; new code says `fontFamily="data"`. There is no hard-coded IBM Plex Mono.
  - **Featured choices:** a choice with `featured: true` is in the picker's short
    list (3–6 per role, the default among them, `fontChoices.test.ts`). The rest sit
    behind **More fonts…**, which expands the full grouped list in place. No choice
    is removed and the API accepts every id; a saved or overridden choice that isn't
    featured is added to the short list so it still shows as selected.
  - **Scheme:** `layout.tsx` renders `data-font-display|body|label|data` on `<html>`
    next to `data-palette` (from the shared `appearance_settings` row, nullable
    `font_*` columns, null = default; `font_data` is additive for blue/green, #1477), so there is no flash. `chakraTheme.ts`
    (`fontBlocks`) emits `[data-font-<role>="<id>"] { --gn-font-heading|body|label|data: ... }`
    per choice, with each role's default also on `:root`, so a missing or unknown
    attribute still gets the default. The font tokens read those variables.
  - **Cascade rule:** `fonts.ts` loads every face through `next/font/local`
    under its own `--face-<id>` variable (`--face-plex-sans`, `--face-inter`,
    ...) and never sets a `--gn-font-*` variable. next/font's class has the same
    specificity as an attribute selector, so defining `--gn-font-*` there would
    win or lose by stylesheet order. A choice's value is
    `var(--face-<id>, <role stack>)`, so a missing face degrades to the stack
    (Storybook). Alternative faces set `preload: false`: the browser fetches a
    woff2 only when a rule applies it (the chosen face, or the picker's cards).
  - **Add a face:** commit a latin-subset woff2 per needed weight (400/500/600,
    fewer if the face needs fewer) and its OFL/Apache licence as
    `src/app/fonts/OFL-<Family>.txt`; add a literal `localFont` call in
    `fonts.ts` with `variable: "--face-<id>"`, `display: "swap"`,
    `preload: false` and a metric-matched `adjustFontFallback`; list it in the
    role's `choices` in `fontChoices.ts`. `fonts.test.ts` checks the faces match
    the registry and that files and licences exist. Check it in Storybook (the
    toolbar has Display/Body/Labels/Data font switchers) and in the app at 390px: buttons, chips, tags,
    tabs and track rows must hold. Inputs use 16px text so iOS doesn't zoom.
  - **Picker (#1294):** each role is one Chakra `Select` (`FontRoleSelect`): options in
    their own face, grouped by each choice's `kind` (`sans | mono | slab | system`, required
    in the registry), the trigger in the current face, a live preview line under it. The last
    option, "Font on this device…", opens `LocalFontPanel`: `queryLocalFonts` search on
    Chromium after a click (it prompts), a text field elsewhere or if denied; the preview and
    the installed check (`isLocalFontInstalled`, canvas width against three generics, never
    `document.fonts.check`) warn but don't block.
  - **Device fonts are override-only:** `AppearanceOverride.localFonts[role]` (`localFont.ts`)
    beats `fonts[role]` for that role (setting one clears the other), is never in the API or
    `overrideAsDefaultPatch`, and `useDeviceAppearance().canSetAsDefault` ignores it. The
    name must match `localFontFamilyPattern` (Unicode letters, digits, space, `-`, `_`; 1–64
    chars), is always emitted as `"Family", <role fallback>`, and reaches the page as an
    inline `--gn-font-*` property (`applyLocalFonts`; the pre-paint script does the same with
    `style.setProperty`, validating with the same pattern) — never as stylesheet text.
    Nothing here may relax that pattern; the injection tests in `localFont.test.ts` and
    `appearanceScript.test.ts` pin it. A new API font id also goes in
    `packages/groovenet-contracts/src/settings.ts`, then `just site-tokens`.
- **Leaving unsaved work (#1231):** a page with unsaved edits calls `useUnsavedChangesGuard`,
  which asks in a `RetroDialog` (Save and leave, Leave without saving, Stay) before an in-app link,
  back, or a programmatic route change leaves it; reload and closing keep the browser's own
  prompt. Navigation in code goes through `useGuardedRouter`, never a bare `useRouter().push`,
  wherever it can leave such a page (the palette, menu actions).
- **Copy:** terse sentence case, DJ vocabulary ("112 BPM", "D major (10B)",
  "B2", "LP-342"), no emoji in the UI. No page taglines: the header title and meta
  say what the page is.
- **Layout:** every page sits in `PageContainer`, one 1360px width with no size
  option, so page edges line up across the app (constrain a form or block
  inside the page, never the container); phones use `RetroDialog` modals for filters, menus, forms
  and the More navigation menu. `QueueDrawer` is the only intentional drawer.

## How to extend safely

- Always use queryKeys helpers (don’t build keys by hand).
- When you change Track fields shown across lists, update useTracksCacheUpdater to patch all relevant caches.
- Prefer predicates targeting ["tracks", {…}] to avoid over-invalidation.
- For optimistic UI:
  - Build minimal patches with only defined fields
  - Cancel, snapshot, patch, rollback pattern

## Common tasks

- Add field to Track card: change TrackResult props, map field from Track
- Add new search filter: include in args for queryKeys.tracks, propagate to useSearchResults, backend query
- Patch track after action (e.g., rating): call updateTracksInCache({ track_id, star_rating })

## Gotchas

- defaultValue UI controls won’t reflect cache changes; use controlled value instead.
- Mixed cache shapes: infinite queries have pages[], single-page has { hits } — handle both.
- Keep patches narrow (avoid undefined) to prevent clobbering fields.

## Analytics

- Feature code calls `analytics.track(event, props)` from `@/lib/analytics/client`
  (components, hooks) or `@/lib/analytics/server` (routes). ESLint rejects a direct
  `posthog-js`/`posthog-node` import anywhere outside `src/lib/analytics/`.
- New event: add it to `src/lib/analytics/events.ts` first — it is the catalogue of
  everything collected, and `track` only accepts what it declares.
- **IDs only** (#345): properties are IDs, counts, enums and durations — never
  names, usernames, notes or queries. The rule heads `events.ts`.
- On the server, pass `{ request }` so the event joins the browser's PostHog person
  (read from its `ph_<key>_posthog` cookie); without it the id is `"server"`.
- Server events never set `source` themselves: the entry point derives it from the
  request's `X-Groovenet-Client` header (`cli`/`mcp`, sent by `@groovenet/client`;
  `worker`, sent by download-worker, is `pipeline`), `web` for any other request,
  `pipeline` when there is no request at all.
- Download outcomes: download-worker POSTs `/api/jobs/{jobId}/outcome` (no body)
  once a download job is terminal in Redis; the route reads the job and records
  `track_download_completed`/`_failed`, once per job (`markOutcomeReported`).
  A provider job (#1677) never calls it: `providerResultService` records the outcome itself
  through the same `reportJobOutcome` (`jobOutcomeService.ts`), which reads `result.provider`
  and still understands `downloader`/`source_url_key`.
- **Provider queues (#1677).** `providerJobService.ts` owns `download_queue:<id>` (job ids),
  `download_processing:<id>`, the lease zset `download_leases:<id>`, the payload
  `download_job:<jobId>` and `provider_claimed:<id>` (set by `jobs/next` and progress; routing
  only picks a provider that set it recently, so a heartbeat alone is never enough). `claim`
  moves a job with LMOVE; the reaper (an `instrumentation.ts` timer, safe in both colours: it
  acts only on a job it takes off a processing list) requeues an expired lease up to 3
  attempts, then moves to the track's next link, then fails with `lease_expired`.
  `createDownloadJob` falls back to `download_queue` exactly as before when nothing routes
  (also when the registry cannot be read). Files arrive in `<AUDIO_DIR>/.incoming/<provider>/
<job_id>-<attempt>/`; `providerResultService` validates the paths, attaches through
  `audioAttachService` (no cover-art job: the downloaders never queued one) and removes the
  directory; a sweeper removes any left after a day. `provider_settings` holds the options a
  job carries; `/api/settings/gamdl` still writes `gamdl_settings` for the previous release and
  mirrors into it. `src/test-utils/fakeRedis.ts` is the in-memory Redis the unit tests use.
- `ANALYTICS_PROVIDER=none|posthog`, `POSTHOG_KEY`, `POSTHOG_HOST` are read at
  runtime. The browser gets its config from the root layout (`AnalyticsInit`), not
  from `NEXT_PUBLIC_` vars, because CI builds the image before any deploy config
  exists. Do Not Track / Global Privacy Control turn client analytics off.
- posthog-js posts to the same-origin `/ingest` proxy
  (`src/app/ingest/[...path]/route.ts`), which returns 404 while analytics is off.
- Tests: `setAnalyticsProvider(new MemoryAnalyticsProvider())` and assert on
  `.events`; don't mock the SDK.
- Unhandled errors go to Sentry only (`capture_exceptions: false`).

## Ranking

One ranker scores every ranked surface (#1191, epic #1190). The suggestion panels
and the track page's Related tracks run it in the browser, through `rankSuggestions`.
`/api/recommendations/candidates?breakdown=true` runs it on the server.

- **Contract:** `@groovenet/contracts` `ranking.ts`, implemented in
  `src/lib/ranking/ranker.ts`, which is pure so it runs on both sides. A `Ranker` takes a
  seed (a track, or a playlist scored against its last track), candidates with their
  features and similarities, a context (`surface`, `friendId`, the genre overlap context)
  and a `RankingConfig`. It returns one `CandidateRanking` per candidate, in input
  order: `score`, `passed` and `failed` constraint ids, the `prior` it used, and each
  signal's `value`, `weight` and `contribution`.
  `score = (prior ?? best weighted base signal) + Σ weight × value`. Constraints never
  change a score.
- **Signals:** `SIGNAL_REGISTRY` in `src/lib/ranking/signals.ts`, keyed by
  `RANKING_SIGNAL_IDS`. Each is computed once per candidate, normalised to [0, 1], or
  null without data. Profiles key on these ids, so never rename one.
  **Identity and vibe similarity are ranked within the pool (#1218):**
  `computePoolSignals` runs once per `rank()` call, over every candidate ranked
  together (before constraints, so a filter toggle never rescales the rest), and
  replaces each raw `1 − d/2` with `poolRank`: the share of the other candidates it is
  at least as similar as (best 1, worst 0, ties share the higher rank, a pool of one
  is 1, null stays null). The raw value is the breakdown's `detail` (`raw 0.9871`).
  Raw, vibe bunched within ~0.006 in a pool, so every other weight swamped it and the
  `max(identity, vibe)` base always picked vibe. Rank, not min–max: a near-duplicate
  pressing at the top of a pool squeezed min–max's median identity candidate to 0.09
  (`evaluations/1218/README.md`). `scoreCandidate` on its own is a pool of one. To add a signal,
  add its id to the end of `RANKING_SIGNAL_IDS` and a registry entry built on an
  existing calculation, with tests for null and edge values. Registry order is
  summation order.
- **Configs** are JSON data validated by `rankingConfigSchema` (`version` 2 since
  #1218; a v1 weight scaled a raw similarity), in
  `src/lib/ranking/configs.ts`. `default` is today's suggestion ranking: the better of
  identity and vibe similarity by pool rank, then key +0.02/+0.01 and tempo up to +0.01, with the
  ±6% and compatible-key toggles as constraints (`withSuggestionFilters`). `blend`,
  `mixable` and `strict` are the pre-scorer's modes, kept as internal configs
  (`ranker=strict` on the breakdown API), not presets. `DEFAULT_CONFIG_BY_SURFACE` is
  the fallback when nothing is chosen.
- **Constraints:** `bpm_window` (`ratio` or `bpm`, optional `half_double`, which the
  tempo signal reads too, so ×2 and ×½ count as close), `key_rule` (`keyRuleForMode`
  maps `same | adjacent | any` onto wheel ≤ 0, wheel ≤ 1 or none), `genre_floor`, and
  `energy_range` (`max_drop`/`max_rise` from the seed's energy). Unknown data on either
  side passes, except the genre floor.
- **Profiles (#1192):** a profile is a `RankingConfig` plus `name`, `description`,
  `surfaces` and `kind` (`rankingProfileSchema`, strict, bounded: the API, storage and
  #1195's import all parse it). Presets live in code (`src/lib/ranking/profiles.ts`):
  **Default** (`DEFAULT_RANKING_CONFIG` unchanged), **Beatmatcher** (mixable, then genre:
  ±6% with half and double time and adjacent keys as constraints; inside them genre 0.9,
  era 0.3 and energy 0.5 lead tempo 3 and key 0.3, over a 0.15 similarity base) and
  **Selector** (vibe and genre first: genre 1.8 and vibe 1, both added, no identity and no
  base; era 0.3, energy 0.48, faint tempo, no constraints). Both re-tuned in #1218 for
  pool-ranked similarity. Selector's genre lead is what the owner chose in the #1196 blind
  review, and Beatmatcher's genre pull (#1217) is that review's rule: genre has to match
  even when beatmatching. A `genre_floor` would starve slow and fast seeds, so it is a
  weight. They are read-only; tuning one means copying it. Their orderings are
  pinned in `__tests__/presets.test.ts` on `presetFixture.ts`.
- **Storage:** `ranking_profiles` (per friend, `config` jsonb plus `version`, at most 50)
  and `ranking_profile_selections` (one preset id or profile id per friend and surface;
  deleting a profile deletes its selections). `rankingProfileRepository` returns rows
  unvalidated and `rankingProfileService` parses them. **An unreadable stored profile is
  Default, never an error:** listed with `invalid: true` and Default's config, resolved
  with `fallback`, and a choice naming a deleted, unknown or off-surface profile reads as
  `default`. An invalid profile in a request is a 400.
- **How the active profile reaches each surface:** the Suggestions panel and Related
  tracks call `useRankingProfile(surface)`, which ranks with Default until the list
  loads and passes the config to `rankSuggestions`; its picker saves the choice
  (optimistically) per surface. The panels' toggles switch that profile's own key and
  BPM constraints and are hidden when it has none (`suggestionFilterLabels`). The
  breakdown API uses `ranker` (a preset, built-in config or stored id) or, omitted, the
  library's active `recommendations` profile; POST also takes a whole `ranking_config`,
  which the Settings → Ranking editor uses to preview an unsaved draft.
  `ranking_profile_chosen`/`_edited` carry the preset id or `custom`, never a name.
- **Playlist ordering (#1193):** the surface `playlists` is the order ga-service builds.
  Every preset lists it. `POST /api/playlists/genetic` orders by the library's active
  `playlists` profile (`friend_id`, else the first track's), or by `ranking` (a
  `rankingRefSchema` ref) for one request; the response's `ranking` says which
  profile ordered it, with `fallback`. The playlist page has an "Order by" picker beside
  the actions (in the phone actions `RetroDialog`, with Sort) and says "Ordered by
  Beatmatcher" after an optimise, until anything reorders the playlist.
  `playlist_sorted` carries `profile` (preset id or `custom`). ga-service stays
  storage-agnostic: `toOptimizerRanking` (`src/lib/ranking/ordering.ts`, pure, with the
  mapping table) translates a config into ga-service's own terms: vibe and identity →
  `embedding` (the larger when both are `max` base signals; `ranking.version` 2 ranks
  ga-service's embedding term over the request's track pairs, #1218), `genre_overlap` →
  `metadata`, `energy` + `danceability` → `energy`, `bpm_distance` → `bpm`,
  `key_relation` → `key`; `era` and `rating` have no term; negatives count as 0;
  scaled to sum to ga-service's 0.93. **Constraints are penalties in ordering**, since
  they can't drop a track: each failed `bpm_window`, `key_rule` or `energy_range` costs
  `CONSTRAINT_PENALTY` (1, more than the best transition earns); `genre_floor` has no
  equivalent there. **Default sends no `ranking`**, so its request is the one from
  before profiles (pinned in the route test). `orderingMetrics.ts` (BPM jumps, key
  clashes, vibe distance) measures an ordering for #1196; ga-service's
  `tests/fixtures/preset_orderings.json` pins Beatmatcher's and Selector's orderings
  and metrics for both sides.
- **Sharing (#1195):** `/ranking-profiles` lists presets, own and imported profiles, links
  from Settings → Ranking, and uses `RetroDialog` for file imports. Portable files use
  `rankingProfileFileSchema` in contracts: format `groovenet-ranking-profile`, version 2,
  draft settings and optional author, with no local ids or collection data.
  `parseRankingProfileFile` is pure and shared with the CLI: 32 KiB UTF-8 limit,
  depth/node limits, forbidden prototype keys, finite bounded numbers and strict fields.
  Only unknown signal ids (weights and base) are dropped with warnings. Migration steps
  are pure vN→vN+1 functions (`RANKING_FILE_MIGRATIONS`). 1 → 2 (#1218) keeps the
  weights and warns (`RANKING_FILE_MIGRATION_WARNINGS`): no rescaling reproduces a
  raw-similarity ranking on ranks. Stored rows took the same step in migration
  `1794800000000_ranking-profiles-pool-similarity`.
  Import streams are bounded before JSON parsing. Exports have deterministic field order.
  `ranking_profiles.author`, `origin` and `source_handle` preserve attribution separately
  from ranking config; source handles never enter exported files. Friend sharing reuses
  the server-wide friends registry: source membership and profile ownership are both
  checked, with 404 for a non-friend or wrong source. Copies become active independently;
  no live link survives. Unreadable stored rows still fall back to Default.
  Export/import/use-friend routes have shared Zod and OpenAPI contracts. Server analytics
  `ranking_profile_exported`, `_imported`, `_used_from_friend` carry only analytics ids
  (`custom` or preset) and signal/warning counts, never text or library ids.
- **Golden tests:** `src/lib/ranking/__tests__/ranking.golden.test.ts` pins Default's
  ordering. A refactor must leave its snapshots untouched. A deliberate ranking change
  updates them in its own commit and explains why in the PR.

## Embeddings

- Identity and audio_vibe generation goes through `EmbeddingProvider`
  (`src/lib/embeddings/provider.ts`, OpenAI implementation in
  `openaiProvider.ts`) instead of each call site building its own OpenAI
  client. The legacy free-text `tracks.embedding` ("prompt") column was
  removed in #393; ga-service's genetic optimizer now reads `audio_vibe`
  vectors from `track_embeddings` at the serving model.
- **Multi-model + switching a model is documented in
  `docs/IDENTITY_EMBEDDINGS.md`** ("Multi-Model Embeddings", #386): each
  `track_embeddings` row records its `model`/`dims`, every similarity query
  filters to one model, and a switch is two settings
  (`target_model`/`serving_model` in `embedding_model_settings`, via
  `src/lib/embeddings/config.ts` and `GET`/`PATCH
/api/settings/embedding-model`) so the new model's set builds alongside the
  old one instead of overwriting it in place.
- `track_embeddings.embedding` is an **unconstrained** `vector` column —
  pgvector can't index it directly, so each `(embedding_type, model)` pair
  gets its own partial expression index, added in the migration that
  introduces that model. See the doc before adding a model that needs ANN
  search at scale. That migration builds the ivfflat index on an empty set,
  so it has to be rebuilt once the first backfill finishes ("Re-indexing
  After Bulk Inserts" in `docs/IDENTITY_EMBEDDINGS.md`).

## Genre reconciliation

Turns free-text `local_tags` into taxonomy links (#372, epic #368). Three
steps, each separate on purpose:

```
POST /api/genres/reconciliation/runs   split → normalise → exact → batched AI → proposals
PATCH /api/genres/proposals/{id}       a person accepts, rejects or edits
POST /api/genres/proposals/apply       accepted → track_genres + descriptors + genre_aliases
```

Review (`groovenet genres review`, #373) uses `POST
/api/genres/proposals/decisions` to decide a group in one transaction (all or
none), `POST /api/genres/proposals/restore` to undo with the snapshots that
returned, and `GET /api/genres/proposals/{id}/tracks` for examples.

- **One proposal per normalised value**, global like the taxonomy, so one
  decision covers every track and friend using that spelling.
  `src/lib/genres/localTags.ts` splits on `,` `·` `•`, never `/` (#369).
- **Scope is per run, apply and coverage** (`friend_id`, null for everyone).
  Proposals, aliases and created genres stay global; a scoped run only
  proposes values from that friend's tracks, `track_count` describes the
  latest run's scope, and a scoped apply only links that friend's tracks.
- **A run never overwrites a review.** Reviewed rows keep their decision and
  only refresh their counts; a pending AI proposal is kept unless `refresh`, so
  a re-run doesn't pay twice. An exact match always replaces a pending one.
- **The run is in-process and in the background**, like nothing else here: the
  POST returns 202 and `executeRun` carries on. A partial unique index allows
  one `running` run; a run with no heartbeat for 15 minutes (a restart) is
  written off by the next start.
- **Exact matching is also loose**: a value that equals a name or alias once
  spaces and hyphens are dropped (`blues-rock`, `synth pop`) is an exact
  proposal at confidence 0.95, when that points at exactly one genre. Cheaper
  and more reliable than asking the model.
- **The model only proposes.** The taxonomy is a JSON-schema enum, every name
  is resolved again server-side, and a `new_genre` for a value on fewer than
  `new_genre_min_tracks` tracks becomes a map to its parent.
- **Apply is additive and repeatable.** Links are inserted, never replaced,
  with `source = 'reconciliation'`; `local_tags` is untouched; an alias is
  added only for a one-to-one mapping. Merging a genre rewrites proposals'
  `target_genre_ids` (a `uuid[]`, so no foreign key does it).
- Cost per run is logged and stored on the run row, priced from
  `GENRE_RECONCILIATION_*_USD_PER_MTOK`.

`just db-test genre` runs it against real Postgres.

## Genre similarity

A ranked, explainable "similar genres" list per genre (#377, part of epic
#368), stored in `genre_similarity` and shown on the genre page's "Related
genres" section (`genrePageService.ts`), falling back to taxonomy siblings
until the table has rows for a genre.

```
score = w_taxonomy * taxonomy_base + w_cooccur * max(npmi, 0)
```

- **Two independent signals.** Taxonomy position — a fixed base score for a
  sibling (same parent) and a smaller one for a direct parent/child — plus how
  often the two genres actually appear together in the collection, as
  normalised PMI (NPMI, range `[-1, 1]`) over **distinct albums**, not tracks:
  enrichment tags an album's tracks with 4–6 genres each (#448), so a per-track
  count over-links, and a heavily-tagged album should count once per genre,
  not once per track. An album's genre set is its tracks' `track_genres` links
  plus its effective album genres/styles mapped onto the taxonomy by name or alias.
- **Ancestor/descendant pairs never get the co-occurrence signal** (e.g.
  Cumbia ↔ Latin) — they always co-occur because of the hierarchy itself, so
  it says nothing new. A direct parent/child pair still gets the taxonomy
  signal; anything further apart gets no score at all.
- **A minimum support floor** (`GENRE_SIMILARITY_MIN_SUPPORT_ALBUMS`, default 3) drops a non-taxonomy pair that shares too few albums to mean anything.
- The pure scoring function, `computeGenreSimilarity`
  (`src/lib/genres/genreSimilarity.ts`), takes counts in and returns a ranked
  list — no I/O, unit-tested on a fixture rather than a database.
- **Computed over every collection**, not scoped to one friend (a later
  refinement); recomputed whole-table in one transaction by
  `genreSimilarityService.recomputeGenreSimilarity`, idempotent by
  construction (the same inputs score the same way).
- **Refreshed two ways**: immediately but fire-and-forget
  (`triggerGenreSimilarityRefresh`) after a genre merge, a reparent, or a
  reconciliation apply that linked tracks — all of which change the taxonomy
  or the collection's genre links — and nightly as a backstop
  (`startGenreSimilarityRefresh` in `instrumentation.ts`,
  `GENRE_SIMILARITY_REFRESH_INTERVAL_MINUTES`, default 1440) for anything else
  that moved the inputs, such as a Discogs sync.

`just db-test genre` includes its gated integration test (recompute against real
Postgres, including the ancestor-exclusion and minimum-support end-to-end).

## Album taxonomy overrides

Album `genres` and `styles` remain imported source arrays. Imports refresh
those columns; manual album upserts preserve them on conflict. Full replacements
are stored per `(release_id, friend_id, kind)` in `album_taxonomy_overrides`,
with taxonomy foreign-key links in `album_taxonomy_override_genres`. A header
without links is deliberately empty; no header follows Discogs. Genre merges
move these links to the survivor before deleting the source genre.

`effective_album_taxonomy_values` is the shared SQL resolver for read projections,
filters, facets, embedding inputs and genre similarity. Album responses carry
`effective_genres`/`effective_styles` alongside the raw source and nullable
`genre_override_ids`/`style_override_ids`. Track reads carry `album_genres` and
`album_styles`; their own taxonomy links and descriptors retain their meanings.
Track filters still prefer own links; album filters still apply the one-third
share rule to tagged tracks. Similarity still includes live track links.

`PATCH /api/albums` and the album edit upsert accept replacement taxonomy UUID
arrays: omission preserves, `null` resets that category, and `[]` clears it.
Legacy upsert `genres`/`styles` names resolve as replacements; they never overwrite
an existing album's source. The editor shows source values separately and stages
reset until Save Changes. Both mutation paths refresh genre similarity and queue
identity/context embeddings after commit. Collection writes retain their existing
API access rules and scope every override by album and friend.

`just db-test genre` covers persistence through Discogs re-sync, reset, empty lists,
metadata saves, friend isolation, effective consumers and taxonomy merges against
Postgres. `scripts/test-generated-album-overrides.py` round-trips the generated
Python contracts using the bootstrapped download-worker environment.

## Security headers and rate limiting (#1074)

- **Headers** come from `next.config.mjs` `headers()`, built in `config/securityHeaders.mjs`
  (plain ESM, because the config loads it and the Docker build copies `config/` first).
  Enforced on every route: `X-Content-Type-Options`, `X-Frame-Options: SAMEORIGIN`,
  `Referrer-Policy`, `Permissions-Policy`, and a CSP of just `frame-ancestors 'self'`,
  `base-uri`, `form-action` and `object-src 'none'`. HSTS only when the request carries
  `X-Forwarded-Proto: https` (a `has` condition), six months, no `includeSubDomains`.
- **The full CSP is `Content-Security-Policy-Report-Only`**, deliberately: there are no
  nonces, so `script-src` needs `'unsafe-inline'` for Next's bootstrap and `style-src`
  for emotion, and a missed host would break a page. Pages, the track page, settings
  and Storybook report nothing today. To enforce it, move the string to
  `Content-Security-Policy` in `securityHeaderRules`. Anything that loads from a new
  host needs the directive widened first: check the browser console for
  `[Report Only]` lines. `/api/docs` alone may load Swagger UI from unpkg.
- **Rate limits** are `withRateLimit(RATE_LIMIT_POLICIES.<policy>, handler)` from
  `src/server/security/rateLimit.ts`: a fixed window counted in Redis per client,
  429 with `Retry-After`, **fail open** if Redis is slow or down. Applied to the Discogs
  import, album download enqueueing, `POST /api/audio/ingest` and the paid APIs
  (OpenAI, Apple Music, YouTube, genre reconciliation, embedding backfill). A new route
  that spends money or can be abused wraps its handler the same way. The client key is
  `clientKey(req)`: the address a trusted proxy saw (`TRUSTED_PROXY_HOPS`, default 1);
  **#569: return `user:<id>` there** once requests carry a login, and use the `login`
  policy on the sign-in route. `RATE_LIMIT_DISABLED=true` turns it off (the vitest
  config sets it, so route tests need no Redis).
- A listener that gets a 429 from the ingest route should treat it as retryable, like
  any unknown status.

## Discogs import jobs (#1274)

The Discogs import is a background job, not a request. `POST /api/discogs/imports` queues one
(`discogs_imports`, Postgres); `discogsImportWorker`, started from `instrumentation.ts`, claims
it, runs `discogsImportRunner` (listing, repair, cleanup, ~1.2 s per release, checkpoints and
ingest every 25 releases) and writes the phase, counters and `last_error` to the row and the
progress text to `discogs_import_log`.

- **One active import per username** is a partial unique index; a second POST gets the first
  back (200, `created: false`). The UI never offers a second while one runs.
- **One worker per import:** `claimNext` uses `FOR UPDATE SKIP LOCKED` and a lease
  (`DISCOGS_IMPORT_LEASE_SECONDS`, renewed every quarter of it); every write checks
  `lease_owner`. A restart stops the renewals, so once the lease runs out the next poll
  (`DISCOGS_IMPORT_POLL_SECONDS`) resumes it from the manifest checkpoint. The API reports such a
  row as `stalled`. After 3 claims it is `interrupted`, and Resume queues a new one.
- **The UI reads the job**, never a stream: `useDiscogsImportsQuery` (2 s while one runs, 15 s on
  pages that offer an import), `librarySyncProgress(job)` for the one-line label,
  `useDiscogsImportLog` for the Settings dialog, and the root `DiscogsImportWatcher` refreshes
  the library, Home, Albums and Tracks when an import ends or saves a batch.
- **`GET /api/discogs`** stays for `curl` and the clean-install test: it queues or joins the job
  and streams its log until the job ends.
- `just db-test discogsImport` runs the index, SKIP LOCKED and lease SQL against real Postgres.

## Album ownership and the wantlist (#1384, epic #1383)

`albums.ownership` is `owned | wanted | passed` (default `owned`), with `wanted_at`/`passed_at`.
Wanted and passed albums live in the same library as owned ones.

- **Opt-in per library:** `library_settings.import_wantlist` (off by default; Settings → Libraries,
  `PATCH /api/friends/libraries/{friendId}`). Off means the wantlist is never requested.
- **Import:** `readWantlist` pages `GET /users/{u}/wants` through `discogsApiClient`; wanted
  releases go through the normal release pipeline, listed in their own manifest
  (`getWantlistManifestPath`, which `getManifestFiles` never matches). A failed or partial read
  returns null and changes no ownership.
- **Sync rules** (`albumOwnershipRepository.syncOwnership`, end of each import, idempotent):
  collection wins (→ owned); wantlist only → wanted with the want's `date_added`; wanted and
  gone from both → passed; passed and back on the wantlist → wanted. Exact `release_id` only;
  nothing is deleted.
- **Cleanup never deletes a wanted or passed album:** `cleanupDiscogsReleases` and
  `deleteAlbumsByFriendAndReleaseIds` only delete `ownership = 'owned'` rows, and the runner and
  `delete-releases` route keep their files (`keptReleaseIds`).
- **Notes and rating** follow the want's only while the album's value still equals the last
  value Discogs sent (`discogs_want_notes`/`discogs_want_rating`), or was blank before the first
  import; an owner edit is never overwritten, whichever path wrote it.
- **Owned only:** use `ownedAlbumSql(alias)` / `ownershipFilterSql` from `src/lib/albumOwnership.ts`
  (indexed by `albums_not_owned_idx`). Album search defaults to owned + wanted; track reads carry
  `album_ownership`. Badges go through `OwnershipTag` (Wanted: MetaTag; Passed: neutral StatusTag).
- **Another pressing bought (#1387):** each import ends with `albumPromotionService.detectAfterImport`,
  which records a pending `album_promotions` row for an owned album sharing a Discogs master with a
  wanted one (never the same release, never without a master). Nothing moves until the owner
  decides (notice on Albums and the album page, `groovenet albums promotions`). Any recorded pair,
  whatever its status, is never detected again. Track mapping is pure (`lib/albumPromotion/trackMapping.ts`):
  owner fixes, position + title, unique title, unique base title, then position only (flagged).
  Promote is one transaction (`albumPromotionRepository.movePromotion`, the table inventory as SQL):
  only mapped pairs move; audio pointers move, files never; the wanted album becomes passed, or is
  removed when nothing is left on it. A promoted, passed album is not flipped back to wanted by
  `syncOwnership`. A new table keyed by a track or album belongs in `movePromotion` and in
  `just db-test albumPromotion`.

## Bandcamp lookup for wanted albums (#1397)

Opt-in per library (`library_settings.bandcamp_lookup`, off by default, separate from
`track_market`; Settings → Libraries, labelled unofficial). Badges only, no alerts.
Bandcamp has no public catalogue API, so this reads its search box JSON and the
`data-tralbum` / ld+json data its album pages embed. Either can change without notice.

- **One door out:** `BandcampHttp` (`bandcampHttp.ts`), a sibling of `OpenDataHttp` (which still
  refuses Bandcamp). It checks the library's setting before every request, allows only
  https `bandcamp.com` / `*.bandcamp.com`, treats a redirect off those hosts as an error,
  paces all of Bandcamp as one host (4 s, process-wide), retries 429/503 with Retry-After and
  sends `OPEN_DATA_USER_AGENT`. Never fetch Bandcamp any other way. Off means zero requests.
- **Pure parsing and matching:** `src/lib/bandcamp/` (`parse.ts`, `matching.ts`), tested on
  recorded pages in `__tests__/fixtures/` (see its README for which are derived). A parse
  failure becomes "Bandcamp lookup unavailable" in the panel; the Discogs rows still render.
  A search hit is only a candidate: at most 3 album pages are fetched, and the page's
  tracklist is compared with Discogs'. `matched` needs title, artist and tracklist to agree
  (bonus tracks allowed); `possible` shows a link and never a price; `none` otherwise.
  Thresholds are in `THRESHOLDS`.
- **Storage:** `album_bandcamp` (one row per wanted album, with claim and failure columns) and
  `album_bandcamp_rejections` (canonical URL, so a rejected page is never offered again).
  Both cascade with the album and are in `movePromotion`'s inventory.
- **Refresh:** `runBandcampRefresh` runs on the hourly market tick after `runMarketRefresh`,
  10 albums per tick, `BANDCAMP_REFRESH_DAYS` (7); a failure waits 6 h, a claim lasts 15 min.
  `POST /api/albums/{id}/bandcamp` refreshes one; `PATCH` (owner only) confirms or rejects.
- **Read:** `AlbumMarket.bandcamp` carries the row, so one GET serves both providers.
  Album search hits carry `on_bandcamp` for a confirmed or matched page with an LP in stock.
  `groovenet albums market <id>` shows it; `--refresh` covers both providers.
- `just db-test albumBandcamp` runs the tables against real Postgres.

## Wantlist writes (#1416)

`POST /api/wantlist` and `DELETE /api/wantlist/{releaseId}` add to and remove from the Discogs
wantlist. They change the owner's **real** Discogs account, so they need the owner profile and
only ever target the server account (`DISCOGS_USERNAME` with `DISCOGS_USER_TOKEN`): there is no
`friend_id`, and a friend's album page only offers "Add to my wantlist", which creates the owner's
own row. **Never call `putWant`/`deleteWant` against a real account from tests, scripts or an agent**;
tests mock `http` or inject the service's `deps`.

- **Order:** Discogs first (`discogsApiClient.putWant`/`deleteWant`, 429s retried like the reads;
  a DELETE 404 is already gone), then Groovenet catches up at once through
  `wantlistWriteService.addToWantlist`/`removeFromWantlist` (plain functions; Weekly Dig calls the
  first). Nothing local changes if Discogs refuses.
- **One ingest:** a new release is fetched, saved, and ingested by `ingestReleaseBatch`
  (`discogsReleaseIngest.ts`), the same function the import runner calls per batch, then added to
  the wantlist manifest. A good PUT with a failed ingest answers `outcome: "not_imported"` with
  the reason, never success; the next import picks it up.
- **Same state as the sync:** `albumOwnershipRepository.markWanted`/`markPassed` write the columns
  `syncOwnership` writes (`wanted_at`, `passed_at`, `discogs_want_*`, a NULL rating to 0), so the
  next import changes no row. A passed album returns to wanted; an owned one is rejected before
  Discogs is called; a repeat is a no-op. `just db-test wantlistWrite` proves it with a sync after each write.
- **UI:** `WantlistActions` (album page: friend's album, wanted album with a confirm) and the
  "Want this pressing" row in `WhereToBuy` (unchecked "Also remove the current want"); both gated
  by `wantlistActionFor` (owner profile + the library's `is_account`).

## Discogs exploration (#1418, epic #584)

Discographies, label catalogues, style searches and masters from Discogs, each item marked
owned / wanted / passed against the owner's library. `GET /api/discogs/artists/{id}/discography`,
`/labels/{id}/releases`, `/search`, `/masters/{id}`; owner profile, 409 `no_token` without
`DISCOGS_USER_TOKEN`. Read-only GETs; never a wantlist or collection write.

- **Service:** `src/server/services/discogsExploreService.ts` exports typed functions
  (`getArtistDiscography`, `getLabelReleases`, `searchDiscogsMasters`, `getMasterDetail`,
  `getArtistProfile`, `libraryStatusFor`, `artistLibraryCounts`, `discogsStylesForGenre`); routes
  are thin wrappers (`exploreRouteUtils.ts`). Pure parsing, the format filter and cache rules are
  in `src/lib/discogs/explore.ts`, tested on `__tests__/fixtures/explore/` (docs-derived; see its
  README). The genre → Discogs name mapping is `src/lib/genres/discogsStyles.ts`.
- **Requests:** through `discogsApiClient` only, one process-wide pacer (`EXPLORE_PACE_MS`, 1.1 s)
  plus the 429 retry. At most `max_pages` pages of 100 (default 5, max 20); `source.truncated`
  says when more exist. Never on a page view.
- **Cache:** `discogs_artist_discography`, `discogs_label_releases` (`DISCOGS_EXPLORE_CACHE_DAYS`, 30) and `discogs_search_cache` (`DISCOGS_EXPLORE_SEARCH_CACHE_DAYS`, 7; rows over 90 days are
  pruned). `refresh` bypasses. Masters extend `discogs_masters`: listings upsert
  `status = 'listed'` rows (counts, no year), which `listMissingMasters` still treats as missing;
  a master fetch writes the year as `found` and reruns `refreshOriginalYears`.
- **Library status:** owner library (`DISCOGS_USERNAME`), master id first via
  `album_release_facts.master_id`, then release id; several matches rank owned > wanted > passed.
- **Dismissals** come from the exploration log (#1437, below): `defaultExploreDeps.dismissed` reads it
  (`explorationDismissedLookup`, lazily imported); `setDismissedLookup` swaps it in tests, null restores it.
- `just db-test discogsExplore` runs the tables against real Postgres.

## Exploration log (#1437, epic #584)

`exploration_events`: one append-only row per step of a dig, per household profile (`profile_id` →
`users`, cascade; `friend_id` the owner library, set null when it goes). `kind` is `shown | viewed |
wanted | unwanted | passed | not_interested | already_have | note`; `source` is `genre_explore | mcp |
cli | album_page | wantlist`. Subject: any of the four Discogs ids (plus our `release_id`); only a
`note` may have none (a CHECK). `topic` (genre id or free text) is grouped by the generated
`topic_key` (lower, trimmed). No update or delete anywhere; sessions, taste (#1438) and a history page
derive from it.

- **Service:** `explorationService.ts`. `logExplorations` (batch), `logExplorationSafely` (never
  throws), `listExplorations`, `explorationTopics`, `explorationSubjects`; `summariseTopics` and
  `summariseSubjects` are pure. A subject's `last_action` is its latest action kind; `dismissed` while
  that is unwanted, passed or not_interested, so a later want undoes a pass.
- **Writes:** automatic from `wantlistWriteService` (`wanted` on add, `unwanted` on remove, after
  Discogs succeeded; a failed log never fails the call). Both take `topic`/`source`/`profileId`; a
  topic also goes into the want's notes as `Dig: <topic>` (`notesWithTopic`). Explicit through `POST
/api/explorations/events` (owner profile, batches of up to 500).
- **Source:** `sourceFor`: the caller's, else `X-Groovenet-Client` (cli, mcp), else the route's
  default (`album_page` for the wantlist, `genre_explore` for events).
- **Reads** are the current profile's own: `GET /api/explorations` (topic, kind list, since, limit),
  `/topics`, `/subjects?ids=master:1,release:2`.
- `just db-test explorations` runs it against real Postgres and prints the row size (~300 B tuple,
  ~530 B with indexes).

## Explore on genre pages (#1438, epic #584)

Albums the owner doesn't have, by artists they like or new artists linked by label, people or
scene, ranked by taste within the genre. The genre page's third view (`SegmentedControl`: Albums /
Tracks / Explore), offered only to the owner profile with a Discogs token (`useExploreAvailable`);
`groovenet explore genre` and MCP `explore_genre` are the same service.

- **Pure parts, in `src/lib/explore/`:** `taste.ts` (album signal: owned 1, wanted 0.5, passed −1,
  rating from 3★ up, the profile's track ratings, plays capped, promoted; affinities per artist,
  label, credited person and country × decade scene, in the genre first, then a half-weight
  library-wide fill), `scoring.ts` (exclusion, `weightedScore` = affinity 0.4 · significance 0.3 ·
  fit 0.2 · novelty 0.1 with unknown parts at 0.5, variety caps of 2 per artist and 3 per label per
  page, ×0.8 affinity per pass of the same link in the topic), `reasons.ts` (one template per
  source, from the pick's evidence only) and `events.ts` (the log events, shared with the browser).
- **Candidates come only from #1418's reads** (`discogsExploreService`, its paced client and
  cache): favourite artists' discographies, favourite labels' catalogues (new artists only; label
  ids resolved from saved release files with `resolveLabelRef`), credited players' and producers'
  own records, and a want-sorted style search per favourite scene. Masters are then settled in
  provisional order (`getMasterDetail`, with versions when the format is unknown): singles drop,
  label, people and scene picks outside the topic's styles drop, styles set fit.
- **Request cap and resume:** `countedDeps` counts every Discogs request against
  `DEFAULT_REQUEST_CAP` (60; `request_cap` per call). A unit whose cost doesn't fit is skipped
  unless #1418's cache would serve it free, and `build.skipped` says what was left; the next
  build re-uses every cached unit, so it carries on.
- **Storage:** `explore_results` (per profile and `topic_key`, generated like the log's): the
  candidate pool, a taste summary and the build. Saved after each unit, so the web polls `GET`
  (`building` carries the progress, kept in memory per process) and shows results as they arrive.
- **Reads re-rank, never fetch:** `readExplore` excludes owned / wanted / passed (library status
  plus the log), dismissed, already have, and "ignored" (shown 3+ times with no action in 30 days),
  then scores and pages. `GET /api/explore` logs nothing; the tab logs each page as `shown` once
  (`genre_explore`), and `exploreNow` (MCP, CLI) logs the page it returns.
- **Actions:** Want is `POST /api/explore/want` → `addToWantlist` with the topic (never call it
  against a real account from tests); Not interested and Already have are exploration events.
- **Singles in discographies:** Discogs lists an artist's masters without a format.
  `discographyAlbumCheck` calls one with an `A / B` title a single, else asks the stored master's
  main release format (`masterPressings`); `groovenet discogs discography` uses the same rule.
- `just db-test exploreResults` runs the taste query, the upsert and the passes against Postgres.
  `scripts/eval/explore-blind-review/` is the owner's blind review of the weights.

## Background work

`src/instrumentation.ts` is where anything periodic starts, once per server
process, guarded by a `globalThis` flag because Next can run server code in more
than one process:

- `startBackupScheduler()` — restic snapshots on a cron.
- `startIngestSweeper()` — retention for the vinyl ingest volume (#269).
- `startIngestReaper()` — writes off audio chunks stuck past their stall
  window so their file can be released.
- `startFingerprintBackfill()` — two passes keeping the reference index
  true (`fingerprintBackfillService.ts`, #303):
  - **missing**, every 30 min: tracks with audio but no fingerprint.
  - **changed**, hourly (`FINGERPRINT_VERIFY_INTERVAL_MINUTES`): every
    fingerprinted track, re-checked against its audio. `fingerprint-service`
    stats each file and hashes only those whose size or mtime moved, so this
    is a directory walk, not a 150 GB read — except once after deploy, when
    rows from before #303 are hashed to record their stats.

  The missing pass never looks at a track that already has a fingerprint, so
  without the changed pass, audio replaced behind an unchanged path — a
  re-rip — left the index matching audio that was gone. The fast path is
  immediate: `PATCH /api/tracks` queues a track's fingerprint whenever its
  `local_audio_url` gains or **changes** value (`trackFingerprintTrigger.ts`).
  Losing audio does not trigger: the fingerprint describes the record.

- `startPlayAggregation()` — turns recent confident detections into spin
  sessions (`playAggregationService.ts`), the backstop for #304. The fast path
  is immediate here too: `ingestLifecycleService.report()` aggregates a
  source's detections the moment it records a confident one. #279 built the
  grouping/dedup logic and neither trigger existed until #304 — detections
  landed in `play_detections` and nothing ever turned them into a spin.
  Both are bounded by `PLAY_AGGREGATION_LOOKBACK_MINUTES` (default 60). The
  fast path looks back from each window's **capture** time, not from now, so a
  listener catching up on a backlog (a DNS failure, a reboot) still makes
  spins; the periodic pass looks back from now. Anything older than both
  needs `POST /api/spins/aggregate` (`since`, optional `source_id`) or
  `groovenet vinyl aggregate --since <date>`.

  **What counts as a play** (`isRealPlay`): at least `PLAY_MIN_WINDOWS` (2)
  windows, and — where positions are known — a position that advances with
  the clock (median step rate 0.75–1.25). Real use showed every false spin was
  a single window at a track boundary, and idle-chain hiss that matched the
  same spot of one track window after window: long enough for a window
  minimum, but a rate of 0. `playAggregationService.test.ts` replays that
  evening. Raw detections are unfiltered — every window still shows on
  `/vinyl`, now with its level (`level_dbfs`).

All of the above tick every 60s and decide internally whether it is time to
act, so each interval is configurable without restarting a timer.

**Two processes run them at once during a deploy (#1477).** The new app colour
starts while the old one drains, so every timer must be safe to run twice: a
database claim or lease (`FOR UPDATE SKIP LOCKED`), a unique key (automatic
spins), a lock file on a shared volume (backups) or an idempotent pass. On
SIGTERM, `drainState.ts` marks the process as draining; a long job checks
`isDraining()` before it starts (the backup scheduler does) and leaves it to the
new colour.

The sweeper's rules live in `selectForDeletion`, which is pure and takes the
directory listing plus the matching `audio_ingests` rows. The one that matters:
a file whose record is `received` or `processing` is never deleted, whatever the
size pressure — deleting underneath a live job is how a half-file reaches the
matcher. The exception is age, which is the backstop for a worker that died and
left its record wedged. `GET /api/audio/ingest/retention` reports what the next
sweep would do without doing it.

## Banner notifications (#1577, epic #1576)

Alert banners on the iOS app, per household profile, over direct APNs. Triggers call
`enqueueNotification({userId, category, title, body, deepLink?, dedupeKey?})`
(`src/server/notifications/notificationService.ts`) and nothing else: it inserts a row in the
`notifications` outbox. Every app process runs `NotificationDrainer` (started in
`instrumentation.ts`, every 10 s and on each new row; no timer at all without `APNS_*`).

- **Claim:** `notificationRepository.drain` selects due rows `FOR UPDATE SKIP LOCKED` and
  marks each sent, rescheduled (30 s doubling, at most an hour) or given up (`failed_at`, after
  6 attempts or with no targets) in the same transaction, so both blue/green colours can drain
  and each row goes out once. `just db-test notifications` races two drainers to prove it.
- **Targets:** `notification_targets` (`POST`/`DELETE /api/push/alert-tokens`, household-token
  auth via `householdDeviceRoute`, shared with the lock-screen tokens). Kept apart from
  `now_playing_push_tokens`. A 410 / `BadDeviceToken` deletes the target; a revoked household
  token takes its targets out.
- **APNs environment (#1610):** each token goes to its own host. The app sends
  `environment: "sandbox" | "production"` with `POST /api/push/alert-tokens` and
  `/api/push/now-playing-tokens`; it is stored in a nullable `environment` column on
  `notification_targets` and `now_playing_push_tokens`. `ApnsClient.sendTo` keeps one HTTP/2
  session per host (opened lazily, one shared JWT). Null means unknown (older build, or stored
  before): it goes to the `APNS_ENV` host, and on `BadDeviceToken` is retried once on the other
  host; the host that accepts is stored. Dropped only when both refuse, or on 410; a known
  environment that gets `BadDeviceToken` is dropped with no retry. `APNS_ENV` is therefore only
  the default for null-environment tokens.
- **Delivery** is behind `Notifier` (`notifier.ts`); `ApnsNotifier` sends through
  `ApnsClient.send(token, payload, { type: "alert" })` (topic = bundle id, priority 10, 5 when
  passive). `deep_link` rides beside `aps`; the app routes it through its deep-link handling.
- **Dedupe:** a `dedupe_key` is unique per profile only among rows still waiting.
- **Test hook:** `POST /api/notifications/test` (owner only), `groovenet notify test "hello"`.
  It shows a real banner: never run it from an agent against a server with APNs.
- **Triggers (#1578)** live in `triggers.ts`: `download_failed` (from the worker's
  `POST /api/jobs/{id}/outcome`, terminal failures only) and `wantlist_price` (the hourly market job
  only, never the album page or CLI refresh). A library's banners go to the profile whose
  `discogs_username` matches, else the owner. The outbox dedupes only unsent rows, so triggers also
  check for an earlier row with the key (`alreadyQueued`).
- **Categories and preferences (#1579):** one registry, `NOTIFICATION_CATEGORIES` in
  `@groovenet/contracts` (`notifications.ts`): id, label, description, `default`, `interruptionLevel`
  (`active` or `passive`; nothing time-sensitive), `configurable`, `collapsesByKey`. The API, web and
  iOS Settings and the payload builder all read it; **a new category is added there only** and starts
  off (`default: false`) until opted in. `test` is always on and not listed; an unregistered category is
  off. Choices live in `notification_preferences` (user, category, enabled; no row = the default), read
  and written through `GET`/`PUT /api/notifications/preferences` (cookie or household token, so the web
  and the iOS app share state). `enqueueNotification` creates **no row** for a category the profile has
  off (`skipped: true`), so switching it back on delivers no backlog.
- **Payload (#1579):** `thread-id` = category; `interruption-level` from the registry (`test` is
  passive: priority 5, no sound); `apns-collapse-id` for categories with `collapsesByKey`
  (`download_failed`, per album, from its dedupe key; hashed to sha-256 hex over 64 bytes); never a
  `badge`. The app clears any badge when it becomes active. `groovenet notify prefs [category on|off]`.
- **Startup validation (#1616):** `readApnsConfig` turns push **off** with one warning that names the
  setting and the rule, never the value: `APNS_TEAM_ID` and `APNS_KEY_ID` must be 10 uppercase letters
  or digits after trimming, `APNS_TOPIC` a bundle id (`[A-Za-z0-9.-]+`, `.push-type.nowplaying`
  stripped). A trailing `.` in the team id once turned push on with a bad issuer.
- **Provider token health (#1616):** one `ApnsProvider` per `teamId:keyId` per process
  (`apnsProviderFor`, on `globalThis`) holds the JWT and its health, shared by the banner notifier and
  the lock-screen sender and by both APNs hosts. The JWT is rebuilt **only** on `ExpiredProviderToken`,
  and never within 20 minutes of the last one. `InvalidProviderToken`, `MissingProviderToken`, a
  too-soon `ExpiredProviderToken` and `429 TooManyProviderTokenUpdates` are configuration, not age:
  no rebuild, the client goes unhealthy for 5 minutes (doubling, capped at an hour) and every send
  fails fast with `provider token refused: <status reason>` without calling Apple. One log per state
  change, not per send; a 200, 410 or `BadDeviceToken` clears it.
- **Apple's reason:** `ApnsClient.sendTo` returns `reason` (e.g. `403 InvalidProviderToken`);
  `Notifier.send` returns `{ outcome, reason? }`; `deliver` writes `notifications.last_error` as
  `N target(s) failed: <distinct reasons with ×counts>`, redacted.
- **Status:** `GET /api/notifications/status` (owner only), `groovenet notify status [--json]`: push on or
  off and the default environment, provider token health (of the answering process), live devices by
  environment, notification counts for 7 days (sent, retrying, given up) and the latest five with
  `last_error`. No tokens, no settings.
- Device tokens are credentials: never log them (`redactTokens`).

## Audio ingest

`POST /api/audio/ingest` is where automatic vinyl play tracking starts (#275):
a listener device posts a ~15s chunk as `multipart/form-data`, and the app
validates it, stores it on the ingest volume and queues it for
`fingerprint-service`.

Three rules worth knowing before changing it:

- **The filename is never trusted.** `AudioProcessor` probes the media with
  ffprobe and everything — duration, rate, channels, codec, and the extension
  the file is stored under — comes from what it found. A device sending a JPEG
  called `chunk.wav` has to fail here, not three services downstream where the
  only symptom is an unexplainable decode error.
- **The upload is streamed to disk and the size limit enforced as it writes.**
  Buffering each 20 MB body to measure it is how several listeners at once
  takes the app down.
- **`(source_id, session_id, sequence)` is idempotent.** The Pi retries on
  network loss; a retry that already landed returns the original `ingest_id`
  rather than a second row and a second copy of the audio.

The `error` strings in a rejection are a contract, not prose. The device has no
screen and uses them to tell "this chunk is bad, drop it" from "retry later" —
don't reword them. `202` rather than `200` because what the audio _is_ will not
be known for a second or two.

Which codes mean "drop it" and which mean "keep it" is part of that contract:

| Status | `error`                                                                                                                            | Listener should                      |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| 400    | `missing_audio_file`, `missing_source_id`, `unsupported_audio_format`, `invalid_audio_stream`, `audio_too_short`, `audio_too_long` | **Permanent** — discard the chunk    |
| 413    | `audio_too_large`                                                                                                                  | **Permanent** — discard the chunk    |
| 408    | `upload_incomplete`                                                                                                                | **Retryable** — keep, retry, backoff |
| 5xx    | `internal_error`                                                                                                                   | **Retryable**                        |

`upload_incomplete` (#1224) is a `req.formData()` failure where the body never
fully arrived: the body stream errored (an aborted or timed-out connection —
Node's `ECONNRESET`, "aborted") or ended short of `Content-Length`. The runtime
does not separate these from a malformed body by what it throws, since a body
that merely ends early is the same `TypeError` as a complete non-multipart one,
so the route watches the stream. A complete body that is not multipart, or has
no `audio` part, stays `missing_audio_file` / 400. Unknown codes and unparseable
bodies are the listener's to retry.

### Lifecycle

```
received ──claim──▶ processing ──report──▶ processed
   │                    │                     failed
   └────────────────────┴───────reap──────▶ failed
```

`fingerprint-service` drives the first two: it POSTs `.../claim` when it picks
a chunk up and `.../result` when it finishes. The claim exists only so a chunk
nothing ever collected can be told from one a worker took and died on — one
means restart the worker, the other means the worker is crashing on that audio.
Losing a claim costs diagnosis, not the result, so the worker treats it as
best-effort.

Three rules in `ingestLifecycleService`:

- **Every window produces a detection row, including the no-match ones.** A gap
  in matches is how #279 finds the boundary between one play and the next, so
  an empty `candidates` with `status: "processed"` is data, not an absence.
- **Detections are written before the status moves.** Dying between the two
  leaves an ingest in `processing` with rows already stored, which the reaper
  recovers; the other order leaves a `processed` ingest with no rows, which is
  indistinguishable from a genuine no-match.
- **A terminal state always releases the file**, even if the status transition
  lost a race. A chunk kept because of a race is one nothing will ever return
  for.

The reaper writes off anything stuck past `AUDIO_INGEST_STALL_MINUTES`. Its
status guard is what makes it safe beside a live worker — a chunk that finished
a millisecond before the deadline is not dragged back on top of its real
result. It also retires the age backstop the retention sweeper carries for
wedged records.

### Debugging it

```
GET /api/audio/ingest/recent    chunks and what became of them
GET /api/detections/recent      windows, with the track resolved
GET /api/audio/ingest/stats     index, queue, match rate, failures, spin backlog,
                                rejections by reason, capture-to-spin latency
```

**Following one chunk (#280).** Every stage writes one JSON line through
`logIngestEvent` (`src/lib/ingestLog.ts`), keyed on `ingest_id`, and
`fingerprint-service` writes the same shape, so one grep follows a chunk
across both containers:

```bash
docker compose logs app fingerprint-service | grep <ingest_id>
```

| event                                  | written by               | when                                         |
| -------------------------------------- | ------------------------ | -------------------------------------------- |
| `ingest.rejected`                      | route                    | refused; `reason` is the device's error code |
| `ingest.error`                         | route                    | the app failed (500); `stage` says where     |
| `ingest.accepted` / `ingest.duplicate` | `audioIngestService`     | stored and queued, or a retry                |
| `ingest.enqueue_failed`                | `audioIngestService`     | stored, but Redis refused the job            |
| `ingest.claimed`                       | `ingestLifecycleService` | the worker picked it up                      |
| `ingest.processed` / `ingest.failed`   | `ingestLifecycleService` | terminal, including `stage: "reap"`          |
| `play.confirmed`                       | `playAggregationService` | a spin was made; `latency_ms` from capture   |

Every failure names a `stage`: `upload`, `validation`, `store`, `enqueue`,
`claim`, `report` or `reap` on this side; `parse`, `resolve`, `decode` or
`match` from the service, which sends its stage back as `error_stage`.

The fields are an **allowlist**: anything not in `IngestLogFields` is dropped,
only scalars survive, and free text is truncated and scrubbed of anything
credential-shaped. Add a field there, not by passing an object — that is what
keeps audio and tokens out, and the tests assert it.

Counts Postgres cannot answer — rejections before a row exists, duplicates,
confirmed plays and their latency — are kept by `ingestMetricsService` in
five-minute Redis hash buckets (`ingest:metrics:<bucket>`, eight-day TTL), and
`stats` returns them as `counters`. Everything else stays derived from the
tables. Increments are fire-and-forget: a Redis outage costs a count, never an
upload.

Or `groovenet vinyl status | detections | ingests`, or the `/vinyl` page (gated
behind `ENABLE_DEVELOPER_TOOLS`, linked from `/developer`) — index status,
ingest health and a live-polling detection timeline, in the browser rather
than a terminal.

Two things to preserve if you touch these:

- **No-match windows are included by default.** `listRecent` LEFT JOINs the
  track; an inner join would silently drop every window that matched nothing,
  which is both the most common healthy state and the signal #279 uses to find
  the boundary between one play and the next.
- **`stats` reports the index first, and says `empty` outright.** An empty
  reference index makes every other number look healthy while nothing can
  match. It should not be inferable from a zero among other counters.

## Set derivation

A tracklist derived from a whole recorded set (#282), and a diff against the
playlist that was planned for it. The offline sibling of audio ingest: the same
reference index and matcher, a three-hour file instead of a 15 s chunk.

```
CLI ──HEAD/PUT /api/set-recordings/{sha256}──▶ set_recordings (volume + table)
CLI ──POST /api/set-derivations──────────────▶ set_derivations ──▶ fingerprint_set_queue
fingerprint-set-worker ──claim / result─────▶ set_derivations.windows
CLI ──GET /api/set-derivations/{id}?playlist_id=──▶ tracklist + unidentified + diff
```

**Recordings are content-addressed.** The CLI hashes the file locally and asks
`HEAD` first, so a recording the server holds is never sent twice. `PUT`
streams the raw body (not multipart — a 250 MB file must not be buffered),
hashing as it writes; only a body whose sha256 matches the path is renamed
into place, so a truncated upload can never become a recording. The stored
name is `{sha256}.{ext}`, the extension from ffprobe, never the filename.

**A run is the recording x engine x window settings — not the playlist.** The
worker stores raw per-window matches, which do not depend on any plan. The
tracklist, unidentified regions and diff are computed on read by
`setTracklist.ts` (pure), so one run answers for any playlist, and a playlist
corrected since reads back with a smaller diff. A repeat `POST` for the same
key returns the existing run (`200`, `reused: true`) unless it failed or has
sat unfinished past `SET_DERIVATION_STALL_MINUTES`; `force: true` always
starts a new one.

**Grouping is #279's rule**, via `groupWindows` in `playAggregationService`,
with one addition only this path turns on: `maxDriftSeconds` splits a run of
one track whose offset stops tracking the recording's clock (the record dropped
back to the start, or played twice). Each play reports `rate` — track seconds
per recording second, ~1.0 at pitch.

Drift only splits once **`driftConfirmWindows` (4) consecutive windows agree on
the new alignment**. Loop-based music matches a _repeat_ of the same section
now and then — one or two windows jump, then the play carries on — and the
first cut of this split three tracks of #271's set into eleven plays. Two rules
hold that line; `derivePlays on the #271 set` pins both against the real
matcher output in `__tests__/fixtures/set-271-windows.json` (41 plays):

- The reference is the play's **established** alignment, followed window by
  window — not its first window.
- **An offset of 0 says nothing about alignment.** It is where the matcher
  clamps a window that began before the track did — a play's first window, a
  restart's needle drop — so it neither sets the reference nor counts as drift,
  and a confirmed restart takes those windows with it.

**The diff**, against `playlist_id` or `live_set_id`:

- _played as planned_ — flagged `out_of_order` when outside the longest run
  that kept the plan's order. A record resumed after a gap is the same slot.
- _played instead of_ — an unplanned play paired with an unplayed entry **on
  the same release**, nearest in the plan to where it was played. #271's six
  wrong playlist entries were all this shape.
- _played but not planned_, _planned but not played_ — the rest. Planned
  entries carry `fingerprinted`: "not played" and "not in the index" otherwise
  look the same.

Unidentified stretches over 60 s are listed with the unfingerprinted tracks on
the releases played either side — usually the answer.

Two things to keep if you touch it:

- **`transitionStatus` passes "is terminal" as its own parameter.** Reusing
  `$2` in `CASE WHEN $2 IN (...)` makes Postgres deduce two types for it and
  refuse. `just db-test setDerivation` runs these statements against a real
  database; a mocked `dbQuery` accepts them either way.
- **`writeHashed` is a `pipeline`, and must stay one.** Any stage failing —
  the file not opening, the size limit, the client leaving — tears the whole
  transfer down and cancels the request body. A hand-rolled loop here waited
  for a `drain` an errored file stream never emits: on a volume the app could
  not write, the handler stopped reading and never answered, and the CLI hung
  at ~12 MB. `pipeline` also waits for every stream to close, so a file
  opened mid-failure cannot outlive the caller's cleanup.
- **The app must own `/app/set-recordings`.** The app runs as `nextjs` (1001) and
  the `volume-perms` service in `docker-compose.yml` chowns the writable volumes
  to it on every `up`; a new volume the app writes to needs adding to that
  service's mounts and loops too (`entrypoint.sh` still does it for the dev
  target, which starts as root).

## Now playing (MQTT)

The display-facing sibling of audio ingest (#465): what shairport-sync's
`publish_parsed`/`publish_cover` does for AirPlay, but for whatever one
listener hears off the mixer's rec output — a blend between decks, or a
digital source played through the mixer. `playAggregationService`'s spin is
accurate but arrives only once a play is aggregated, too late for a display;
this path watches the same per-window detections live, as
`ingestLifecycleService.recordDetections` records them, through
`nowPlayingTrackerService.observe()`.

```
idle ──(1 confident match)──▶ candidate ──(PLAY_MIN_WINDOWS consistent)──▶ playing
playing ──(different track confirmed)──▶ playing (new track)
playing ──(silence for PLAY_AGGREGATION_GAP_SECONDS)──▶ stopped
stopped ──(NOW_PLAYING_CLEAR_SECONDS)──▶ idle (display clears)
stopped ──(same or new track confirmed)──▶ playing
```

It reuses `isRealPlay` and `windowRate` from `playAggregationService` rather
than re-deriving the confidence floor / minimum-windows / rate rule — a stray
window at a track boundary is exactly as harmless here as it is for a spin.
`stopped`/`idle` are wall-clock timeouts, swept every 15s by
`nowPlayingTrackerService.tick()`, so they fire even if the listener goes
completely silent and sends nothing further. State lives in memory, per
`source_id`; a restart just costs the next confirmation.

`nowPlayingPublisherService` turns a state/track change into retained MQTT
topics under `MQTT_TOPIC_PREFIX` (default `groovenet/now_playing`), one set
per `<source_id>`: `state`, `title`, `artist`, `album`, `position`, `cover`
(a ~240px baseline JPEG), `cover_url`, and `json` (everything, plus
`offset_seconds` + `observed_at` so a display can draw a progress bar locally
without per-second messages). Published **only on state or track changes,
never per window** — an e-ink panel's refresh is slow and wears the panel.
Off entirely unless `MQTT_URL` is set; a broker that is down or unreachable
never slows or fails ingest — every publish call swallows and logs its own
error, and reconnection is `mqtt`'s own default behaviour. Home Assistant MQTT
discovery (`homeassistant/sensor/groovenet_now_playing_<source_id>/config`) is
published once per source unless `MQTT_HA_DISCOVERY=false`.

AirPlay and vinyl stay separate topics — groovenet never subscribes to
shairport. Merge them in Home Assistant with a template sensor that prefers
AirPlay while it is playing, otherwise shows whichever of the two most
recently went `playing`:

```yaml
template:
  - sensor:
      - name: "Now playing"
        state: >
          {% if states('sensor.aswitch_shairport') == 'playing' %}
            {{ state_attr('sensor.aswitch_shairport', 'title') }} — {{ state_attr('sensor.aswitch_shairport', 'artist') }}
          {% elif states('sensor.groovenet_now_playing_living_room_vinyl') in ['playing', 'candidate'] %}
            {{ state_attr('sensor.groovenet_now_playing_living_room_vinyl', 'title') }} — {{ state_attr('sensor.groovenet_now_playing_living_room_vinyl', 'artist') }}
          {% else %}
            Nothing playing
          {% endif %}
        attributes:
          source: >
            {% if states('sensor.aswitch_shairport') == 'playing' %}
              airplay
            {% elif states('sensor.groovenet_now_playing_living_room_vinyl') in ['playing', 'candidate'] %}
              vinyl
            {% else %}
              none
            {% endif %}
```

Out of scope for #465 (tracked as follow-ups): a `/now-playing` SSE kiosk
page, a grayscale/dithered cover for e-ink, a single merged AirPlay+vinyl
topic published by groovenet itself, and multiple simultaneous sources — the
topic layout already carries `<source_id>` for when that lands.

## API reference

**Do not hand-maintain endpoint lists here.** The OpenAPI spec is generated from
`src/api-contract/` and is the accurate reference:

- **Swagger UI:** `/api/docs` on a running app; raw spec at `/api/openapi.json`
- **Regenerate the file:** `just generate-spec` → `openapi-generated.json`
- **Source:** `src/api-contract/routes.ts` (paths, OpenAPI schemas) and
  `src/api-contract/schemas.ts` (Zod schemas used at runtime)

Every documented response carries a realistic example. Those examples come from
`src/api-contract/exampleFromSchema.ts` plus the shared property vocabulary in
`propertyExamples.ts` — when you add an endpoint whose field names already
appear elsewhere, the examples fill themselves in. Add genuinely new recurring
names to `propertyExamples.ts` rather than to individual schemas.

Frontend calls go through typed wrappers in `src/services/internalApi/`, not
inline `fetch`. See `docs/frontend-api-pattern.md`.

Error shape: `http<T>()` throws `Error(message)` when `!res.ok`, taking the
message from the body's `error` or `message` field, else `HTTP <status>`.

## Conventions

- TS strict, path alias @/* (see tsconfig paths)
- Avoid any; keep types aligned with src/types/track.ts
- Minimal diffs; don’t reformat unrelated code

## Contact points

- If you need details about auth, missing envs, ask for DATABASE_URL and provider credentials.
- If a list doesn’t update after a mutation, check its query key and include it in useTracksCacheUpdater.

## Database schema (PostgreSQL)

Tables

- tracks
  - Primary key: (track_id, username) — compound PK
  - Columns:
    - id integer (legacy sequence id)
    - track_id varchar(255)
    - username text (kept for backwards compatibility)
    - friend_id integer NOT NULL (references friends.id)
    - title varchar(255) NOT NULL
    - artist varchar(255) NOT NULL
    - album varchar(255)
    - year varchar(10)
    - styles text[]
    - genres text[]
    - duration varchar(20)
    - position varchar(20)
    - discogs_url text
    - apple_music_url text
    -
    - youtube_url text
    - soundcloud_url text
    - album_thumbnail text
    - local_tags text
    - bpm real (nullable)
    - key varchar(255) (nullable)
    - danceability real
    - mood_happy real, mood_sad real, mood_relaxed real, mood_aggressive real
    - duration_seconds integer
    - notes text default ''
    - local_audio_url text
    - embedding vector(1536) (pgvector; optional)
  - Indexes/constraints:
    - tracks_compound_pk on (track_id, username)
    - Non-unique index on track_id (tracks_track_id_idx)
    -
    - Index on friend_id (idx_tracks_friend_id)
    - Foreign key: friend_id → friends.id

- playlists
  - id integer primary key (sequence playlists_id_seq)
  - name varchar(255) NOT NULL
  - created_at timestamp default current_timestamp

- playlist_tracks (join table)
  - playlist_id integer NOT NULL
  - track_id varchar(255) NOT NULL
  - friend_id integer NOT NULL (references friends.id)
  - position integer
  - Indexes/constraints:
    - Index on friend_id (idx_playlist_tracks_friend_id)
    - Foreign key: friend_id → friends.id
  - Note: No explicit PK; combination typically treated as unique in code

- friends
  - id serial primary key
  - username varchar(255) UNIQUE NOT NULL
  - added_at timestamp default current_timestamp

Extensions

- pgvector (vector type) enabled for track_embeddings.embedding

Notes

- The compound PK allows the same track_id to exist for multiple users.
- friend_id columns added to normalize references to friends table (replacing username strings).
- username columns kept temporarily for backwards compatibility during transition.
- PostgreSQL is the source of truth for both storage and search.

Migration Scripts

- migrations/1737641200000_add_friend_id_columns.js — adds friend_id to tracks and playlist_tracks
- scripts/validate-friend-id-migration.js — validates data integrity after migration

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Artist import credits

Discogs import carries structured artist ids into `album_artists` and
`track_artists`; tracks inherit release credits only when they have no own
artists. `source = 'legacy'` flags string-only credits for review, including
imports without a Discogs payload. Never split these strings on punctuation.
`Various` and `Unknown Artist` have `is_placeholder = true`.

The review tool must write reviewed credit sets with `source = 'manual'` when
merging or splitting identities. Import preserves the entire credit set if any
manual credit exists, so a re-import cannot undo a review or recreate the
merged source artist. Automatic replacement owns only `discogs` and `legacy`
credits; canonical names and existing aliases stay under review-tool control.

## Artist page

`/artists/[slug]` (#707) reads `GET /api/artists/{slug}?friend_id=`
(`artistPageService`, `artistPageRepository`). The artist is shared; every list
follows the albums' and tracks' owner, so the page shows what the current
friend can see. Albums credited on the album come first; albums where the artist
is credited only on tracks carry `appears_on_tracks` and render as "Appears on".
Top tracks rank by spins (vinyl and digital), else album order
(`top_tracks_by: "albums"`). Placeholders (`is_placeholder`) come back flagged
and empty, and the page redirects to the album search. Collaborators never
include placeholders. Entities go to the Zustand stores; React Query keeps refs.
Artist names link through `ArtistLink` (#708): see below.

## Artists in the API (#710)

`GET /api/artists` searches by name or any alias (`artistListRepository`):
exact name or alias matches first, then sort name; merged artists and, unless
`include_placeholders`, placeholders are hidden. With `friend_id` it lists only
artists credited in that collection and counts there. `album_count` is album
credits; `track_count` is direct track credits only.

Album detail and track detail responses carry `artists`, the structured
credits (`withArtistCredits`, one batched query per kind): a track's own
credits, else its album's, the artist page's rule. `artist` stays the display
string. Track search, track batch and album search hits carry them too.

`ArtistLink` takes the display string plus `credits`. With credits, each
credited artist links to `/artists/{slug}`, found in the string by the spelling
the release credits, so the joiner stays (`A & B`); placeholders and strings
with no credits render as plain text. With `credits` omitted (not loaded) it
falls back to the album search. A function child styles each link and
must return inline content (a string or `as="span"`); the caller wraps the whole `ArtistLink` in one
truncating `Text` so "A / B" is one line (#1119). Command
palette results stay plain text: cmdk items are themselves the action.

## Artist filter and index (#709)

`artist` on `GET /api/tracks/search` (every mode, and its genre facets) and
`GET /api/albums` takes slugs or ids, repeatable and ORed, and matches through
the credit tables, never the artist string (`resolveArtistFilter`, then
`trackArtistFilterClause` / `albumArtistFilterClause` in `trackFilterSpec.ts`).
A track matches on its own credits, else its album's (the artist page's rule);
an album matches on its own credits or any live track's, so a `Various`
compilation is found through its track artists. Merged artists resolve to their
survivor; an unknown value is a 400. Responses echo `filter_artists` for the
chips. Free-text `q` is unchanged. `GET /api/artists?letter=` is the `/artists`
A to Z index by sort name (first letter accent-folded, `#` for the rest). The
command palette lists artists through the same endpoint. `just db-test artist`
covers the filter and the letters against real Postgres.

## Artist reconcile (#705)

`POST /api/artists/reconcile` (`groovenet artists reconcile`) backfills
credits for albums and tracks that have none, through the same
`ArtistImportRepository` an import uses: the stored Discogs payload where one
exists (`getReleasePath`), else the artist string as one `legacy` credit.
Rows with any credit are skipped, which is what makes a second run free.
`dry_run` writes nothing; `ArtistResolutionTally` predicts the Discogs-id /
name / new split in processing order, and the integration test checks that
prediction against the rows the real run creates. The review queue
(`needsReview`, `src/lib/artists/reconcile.ts`) is every string-only credit
with a separator, written or pending, excluding reviewed aliases, never placeholders and never a bare
`Name, The` inversion. Synchronous: a collection is a few thousand albums.
`just db-test artist` runs the artist integration tests against real Postgres.

## Artist review (#706)

`groovenet artists review` extends the reconcile command with manual decisions.
The queue uses the same `needsReview` predicate and hides reviewed identities.
Inspect a reviewed artist explicitly with `--artist ID`. File evidence loads
on demand; scripts use action flags, `--dry-run`, and `--json`.

Merges retain their source artist as a `merged_into` redirect (including its
Discogs ID), move aliases, and save before/after credit snapshots in
`artist_merges`. Imports follow redirect chains; splits persist an ordered
`credit_override` for new imports and backfills. Re-imports preserve existing
manual credit sets. Undo (`--unmerge MERGE_ID`) restores the snapshot only
while both artists are unchanged, so it cannot discard later work.

Artist review schemas live in `@groovenet/contracts`; the API, client and CLI
share them. `just db-test artist` includes merge survival and undo against real
Postgres. See the CLI README for action examples and evidence limits.

## Household identity (#1282)

`getCurrentUser(request)` in `src/server/auth/currentUser.ts` resolves household
users independently of libraries: bearer, device cookie, mapped Tailscale login,
then the sole profile. Pass the request through owner-sensitive services. Star ratings
are per profile (#1283): `track_ratings` keyed `(user_id, track_id, friend_id)`.
A route that returns tracks passes them through `withViewerRatings` /
`withRequestRatings` (`trackRatingService.ts`), which set `star_rating` to the
viewer's rating (`resolveRatingViewer`: current profile, else the owner) and add
`other_ratings`. Filters and ranking read `viewerRatingSql` or the retriever's
`ratingViewerId`. The old `tracks.star_rating` column is gone (#1302). Playlists have an
owner and a `visibility` (#1284): every query that lists playlists or takes a
playlist id filters with `playlistVisibleSql` (`playlistRepository.ts`) for the
viewer from `resolveViewer` (`src/server/auth/viewer.ts`), so someone else's
private playlist is a 404, never a 403. Only the owner changes visibility
(`PlaylistForbiddenError`, 403); the household still edits the rest.
`just db-destructive-test` checks the backfill and every such query. API
scope enforcement is centralized in Next 16's Node proxy, and is off unless
`AUTH_REQUIRE_TOKENS=true`; `AUTH_PROFILE_PICKER=false` (#1657) also removes the tokenless picker and
refuses a cookie without a token. See [household profiles](../docs/configuration/household-profiles.md)
for cookie/token storage, the ingest allowlist and client configuration.

## About this record (#1331)

Album facts parsed from the saved Discogs release (epic #1335): credits by role,
original year vs. this pressing, cleaned notes and companies. Public release data;
the owner's own `albums.album_notes` is separate and untouched.

- **Parsing is pure and shared:** `src/lib/discogs/releaseFacts.ts` (credits, companies,
  notes segments, `resolvePressing`, `groupCompanies`) on the role helpers in
  `src/lib/discogs/credits.ts`. `scripts/discogs-data-coverage.mjs` imports that `.ts`
  directly (Node strips the types), so keep `credits.ts` erasable TypeScript with no imports.
  Bump `RELEASE_FACTS_VERSION` when parsing changes; the backfill then rewrites every album once.
- **Storage** (`albumFactsRepository`): `album_release_facts`, `album_credits` (one row per
  role; release-level `tracks` or a track's `track_position`) and `album_companies`, all keyed
  by `albums.id`, so each library's copy has its own rows and they go with the album. Not
  columns on `albums`: album reads select `a.*` into every list. `discogs_masters` holds the
  one fact the release file lacks, the master's year, once per master for every library.
- **Written at import** (`upsertAlbum`, when the album came from a release) and by the
  backfill (`POST /api/albums/about/backfill`, `groovenet albums about-backfill`), which reads
  every album's file through `getReleasePath` (never build a filename), skips an unchanged
  parse by `source_hash`, and can be scoped by `friend_id`.
- **Master years are the only Discogs call:** fetched per import batch and by the backfill's
  second phase, one request per `MASTER_REQUEST_DELAY_MS`, only with `DISCOGS_USER_TOKEN`.
  A 404 is stored as `not_found`; any other failure stores nothing, so the next run retries.
  Never on a page view.
- **Reissue rule** (`resolvePressing`): master year before release year is a reissue
  whatever the format says; the same year is not, even if the format says "Repress";
  without usable years the format descriptions decide; a master never fetched is unknown.
- **Reading** (`GET /api/albums/{id}/about`, `albumAboutService`): credits grouped by class
  (instrument, vocal, production, other), then person, then role with its tracks. A credit
  links to `/artists/{slug}` only when its Discogs id maps to a reconciled, non-placeholder
  artist (through merges) credited in that library. Notes keep their text; `[a123]`, `[l…]`,
  `[r…]`, `[m…]` and `[url=…]` become links (an artist page or an album in the library, else
  Discogs). Companies drop copyright and publishing; studios first, the rest collapsed.
- **UI:** `AboutThisRecord` on the album page (`#about`), rendering only the parts that
  exist and nothing at all for a release with none; `TrackAlbumAboutLink` on the track page
  links to it instead of repeating it.
- `just db-test albumFacts` runs the tables, the write and the master queue against Postgres.

## Your copy (#1332)

`GET /api/albums/{id}/your-copy?friend_id=` (`albumYourCopyService`) summarises the owner's
history with a record from data already stored: `albums.date_added` with price and condition,
spins (`spin_sessions`: first, latest, true count, never listed), record care per copy and
action type, and the playlists its tracks are in. One request, five reads. Events come back
oldest first and only the ones that exist. Playlists use `playlistVisibleSql` for the viewer
from `resolveViewer`, so another profile's private playlist is neither listed nor counted.
Care is labelled by copy only when the record has several. The header no longer shows price,
condition, date added or the last spin (they are here, each fact once); spin and care
mutations invalidate the query (`isAlbumYourCopyKey`). `just db-test albumYourCopy` runs the SQL.

## Original year (#1338)

`albums.year` stays the pressing year (varchar, `"0"` = unknown, what the editor writes);
`albums.original_year` is when the music first came out, with `original_year_source`
`master` or `manual`.

- **One rule:** `resolveOriginalYear` (on `resolvePressing`) gives the master year when it is
  no later than the pressing year or the pressing year is unknown, else null (bad data).
  `albumFactsRepository.refreshOriginalYears` applies it; it runs when facts are written, when
  a master year is fetched (`fillMasterYears`, import and backfill) and on every album upsert.
  The migration's SQL fill is a one-off copy, checked against the rule in `just db-test albumOriginalYear`.
  Every `albums about-backfill` run ends by recomputing its scope (all albums without
  `friend_id`) and reports `original_years_updated`, so after loading master years by hand
  (`\copy`), `groovenet albums about-backfill --friend-id 6 --no-masters` brings them in.
- **Manual beats master:** the editor's "Original year" sets `manual`, which nothing derived
  overwrites; clearing it (`null`) hands the album back to its master.
- **Sort and filter** on `COALESCE(original_year, album_pressing_year(year))` (`albumYearSql`,
  indexed per library); tracks use their album's original year, else `tracks.year`
  (`trackYearSql`). `year_min`/`year_max` on `/api/albums` and `/api/tracks/search`.
- **Display:** `src/lib/albumYear.ts`. The album header shows the original year alone (the
  About line says the pressing) except for a manual year; cards and rows show
  "1959 · this pressing 2024"; track rows and the track page show the original year only.
- Ranking (`eraBucket`) and embedding text still read the pressing year: that change is gated
  on a blind review (#380).

## Artist context from open sources (#1333)

Wikipedia, Wikidata, MusicBrainz and Commons, opt-in per install
(`open_data_settings`, off by default; Settings → Open data, `groovenet open-data`).

- **One door out:** `OpenDataHttp` (`openDataHttp.ts`) checks the setting before every
  request, allows only the open-data hosts over HTTPS, paces each host (MusicBrainz
  1.1 s), retries 429/503 with Retry-After, and sends the generic `OPEN_DATA_USER_AGENT`.
  Never call these sites any other way, and never Bandcamp (its Discogs link is shown,
  `parseDiscogsLinks`).
- **Rules are pure:** `src/lib/openData/matching.ts`, tested on the recorded payloads in
  `__tests__/fixtures/`. Discogs `urls` → Wikipedia summary → Wikidata item; confidence
  1.0 when the item lists the Discogs ID (P1953), 0.3 (not confident) when it lists another,
  0.9 for a person or group, 0.5 otherwise. A disambiguation page never matches. A name
  search is never confident (a CHECK enforces it) unless the MusicBrainz artist links back
  to the Discogs ID. Text and images come only from a confident item.
- **Storage:** `artist_external_ids`, `artist_wiki_summaries` (`hidden` survives re-fetches),
  `artist_images` (one row per source: discogs, commons, manual) and
  `artist_profiles.image_choice` (`resolveArtistImage`: choice, else manual → Discogs → Commons).
- **Fetching is the backfill only** (`artistContextBackfillService`, `POST
/api/artists/context/backfill`, `groovenet artists context-backfill`): one run under a
  Redis lease, scoped and capped, saved per artist, re-matching after
  `OPEN_DATA_REFETCH_DAYS` (180). Never on a page view. `just db-test OpenData`.

## Album context from open sources (#1371)

The album half of #1333, behind the same `open_data_settings` switch and through the same
`OpenDataHttp` (Wikidata and Wikipedia only; no MusicBrainz request).

- **Keyed by the work, not the copy:** `album_open_data` has one row per Discogs master
  (`discogs_master_id`, from `album_release_facts.master_id`), else per Discogs release for a
  master-less album; a CHECK allows exactly one. Every pressing in every library reads that row.
  Albums never parsed (no facts, so the master is unknown) and non-numeric release IDs have no
  key and are skipped. No foreign key to `discogs_masters`: that table only exists once a Discogs
  token fetched the year, and matching needs only the ID.
- **Rules are pure:** `src/lib/openData/albumMatching.ts`. Only albums with an artist whose
  Wikidata ID is confident (`artist_external_ids`) are matched; their discography is one
  `haswbstatement:P175=<artist> P31=<album kinds>` search plus `wbgetentities` batches of 50,
  cached per run. Confident: exactly one item lists this master (P1954, 1.0), else exactly one
  normalised title match whose item lists no other master (0.9). Several (0.4) or a title whose
  item lists another master (0.3) is a hint: stored, never shown. `normaliseAlbumTitle` folds
  case, diacritics and punctuation, drops edition notes and bracketed years and a leading "The";
  Wikipedia titles lose their "(album)" qualifier first. The summary is kept only when the
  article is a standard page whose `wikibase_item` is the matched item. P436 gives the
  MusicBrainz release group with no MusicBrainz call.
- **Storage:** `album_external_ids`, `album_wiki_summaries` (`hidden` survives re-fetches and is
  kept when the article goes). Hiding is owner only (`PATCH /api/albums/{id}/wikipedia`), since
  one summary serves every library.
- **Fetching is the backfill only** (`albumContextBackfillService`, `POST
/api/albums/context/backfill`, `groovenet albums context-backfill`), sharing the artist run's
  Redis lease (`openDataLease.ts`) so the two never run at once; skips fresh works, re-matches
  after `OPEN_DATA_REFETCH_DAYS`, reports `skipped_no_artist`. `GET /api/albums/{id}/context`
  reads; "About the album" (`AboutTheAlbum`) sits above "About this record" and shows the summary
  (`WikipediaSummary`, shared with the artist page), confident Wikidata/MusicBrainz links and
  each album artist's Bandcamp link from their stored Discogs links (never fetched).
  `just db-test OpenData` covers both halves.

## Album facts from a local model (#1334)

`scene`, `region`, `vocals`, `instrumentation[]` and `notable[]`, extracted from the text already
stored for an album. **Models extract; they don't recall:** every value cites a source and a passage,
and the code decides what is kept.

- **One door out:** `OllamaClient` (`ollamaClient.ts`) calls only `OLLAMA_URL`, after
  `checkOllamaUrl` (`src/lib/localModel/ollamaHost.ts`) finds every resolved address loopback or
  private (RFC 1918, CGNAT, 198.18.0.0/15, IPv6 ULA), and follows no redirects. Unset means
  unavailable. Per-install opt-in in `local_model_settings`, off by default (Settings → Local model,
  `groovenet local-model`). Never send album text anywhere else, and never on a page view.
- **Prompt and checks are pure:** `albumFactPrompt.ts` (system prompt, JSON-schema `format`,
  temperature 0, seed 0, `think: false`, `PROMPT_HASH`, `inputHash`) and `albumFactChecks.ts`. A fact
  survives only if its passage is found (normalised) in the source it cites, the value's words are in
  the passage (not for `notable`), it isn't from a pressing/copyright line, an instrument isn't a
  studio or plant, and it doesn't restate genres, styles, year, label, country, format, companies or
  credits. Malformed JSON is a stored failure; empty input makes no call. Bump `PROMPT_VERSION` or
  `CHECKS_VERSION` when either changes: stored results then re-extract. Tests use the recorded replies
  in `src/lib/localModel/__tests__/fixtures/`.
- **Storage** (`albumExtractedFactsRepository`): `album_fact_extractions` per Discogs **release**
  (release notes differ between pressings, and a fact cites its passage), recording model, digest,
  prompt hash, options and input hash; a rerun with the same ones is a no-op. `album_extracted_facts`
  rows carry `status` `extracted | edited | hidden`; owner edits and hides survive re-extraction
  (matched by `value_key`). Owner only (`PATCH /api/albums/{id}/extracted-facts/{factId}`).
- **Backfill only** (`albumFactsBackfillService`, `groovenet albums extract-facts`): its own Redis
  lease, scoped, capped, resumable; `GET …/backfill/estimate` gives the pending count and a time from
  the median of the last 50 extractions. `AlbumExtractedFacts` on the album page shows each value with
  its passage on hover or tap. `just db-test albumExtractedFacts`; spot check in `evaluations/1334/`.
