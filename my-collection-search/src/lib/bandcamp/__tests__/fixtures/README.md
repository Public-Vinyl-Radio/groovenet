# Bandcamp fixtures (#1397)

Recorded 2026-12-06 with the project User-Agent: two searches and five album
pages, 5–6 seconds apart. Bandcamp did not block them. Each page is trimmed to
what the parser reads (the `data-tralbum` attribute and a slimmed
`application/ld+json` block); the shape of both is unchanged.

| File                         | Source                                                      | What it shows                                                  |
| ---------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------- |
| `search-khruangbin.json`     | real search, `Khruangbin Con Todo El Mundo`                 | four editions of two albums                                    |
| `search-noise.json`          | real search, `Sault Nine` (trimmed to 10 of 50 results)     | a fuzzy search with no real hit                                |
| `album-lp-in-stock.html`     | real: Khruangbin, Con Todo El Mundo (N & S America Edition) | CD, LP in stock (138), cassette sold out (0), digital $10      |
| `album-lp-variants.html`     | real: Khruangbin, Hasta El Cielo (N & S America Edition)    | sky blue LP sold out, black LP in stock, CD                    |
| `album-double-lp.html`       | real: Khruangbin, Hasta El Cielo (Excluding N & S America)  | 2 x Vinyl LP in stock, CD, two bonus tracks, prices in GBP     |
| `album-no-vinyl.html`        | real: October Burns Black, fault line                       | one CD, sold out; no vinyl                                     |
| `album-lp-sold-out.html`     | **derived** from `album-lp-variants`                        | every LP at quantity 0                                         |
| `album-digital-only.html`    | **derived** from a real page (Katie Haverly, Fault Line)    | `packages: []`, digital $7                                     |
| `album-no-package-data.html` | **derived** from the same page                              | no `packages` key at all                                       |
| `album-markup-changed.html`  | hand-written                                                | a page without `data-tralbum`: what a markup change looks like |

A derived fixture is a real page with one field edited; I did not find a real
all-sold-out LP or a pure digital-only page in the handful of requests the
issue allows.

Prices and stock are a snapshot: they change on Bandcamp and are never asserted
against the live site.

## `/music` pages (#1430)

| File                 | Source       | What it is                                                                                       |
| -------------------- | ------------ | ------------------------------------------------------------------------------------------------ |
| `music-artist.html`  | hand-written | an artist grid: `data-client-items` JSON plus the grid markup, a repeat, merch, an off-site link |
| `music-label.html`   | hand-written | a label grid: releases by other artists on their own subdomains, an off-site and an http link    |
| `music-unknown.html` | hand-written | a page with no music grid: what a redesign looks like                                            |

No live page was fetched: these follow the shape the parser reads (`ol#music-grid`,
`data-client-items`, `li.music-grid-item`), written from what Bandcamp's grid is known to
embed, with invented names. If Bandcamp's real markup differs, the parser throws and the lookup
answers "unavailable"; record a real page (once, through `BandcampHttp`) to replace these.
