# Discogs exploration fixtures (#1418)

None of these was recorded live. While building #1418 the worktree had no
`DISCOGS_USER_TOKEN`, and Discogs now answers `GET /artists/{id}/releases` and
`GET /labels/{id}/releases` without one with 401 "You must authenticate to
access this resource" (checked once each, 2026-12-08). `/database/search` has
always needed a token.

- `artist-releases.documented.json`: the example in Discogs' API docs for
  `GET /artists/{id}/releases`, plus one `role: "Appearance"` row. **No
  community counts**: this is the missing-counts case.
- `artist-releases.with-stats.json`: **synthetic**, the same shape with the
  per-row `stats.community.in_wantlist`/`in_collection` object that current
  artist listings are understood to carry. Ids and counts are invented; the
  shape is what matters. Replace it with a recorded page once a token is at hand.
- `label-releases.documented.json`: the docs' `GET /labels/{id}/releases`
  example, extended with a Various compilation, a bare `12"`, and one row with
  `master_id` (the docs show none; the parser keeps it when present).
- `search-masters.documented.json`: shaped like the docs' `/database/search`
  result, as `type=master` rows with `community.want/have`, a Various row and a
  row with no counts and an empty year.
- `master.documented.json`: the docs' `GET /masters/1000` example, with a
  heading row added to the tracklist. Masters carry no community counts.
- `label-1.documented.json`: the docs' `GET /labels/1` example.

The artist profile parser runs on the recorded artist payloads one directory up
(`../artist_30724.json`, `../artist_1.json`).
