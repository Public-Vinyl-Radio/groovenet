# Artist fixtures (#1066)

Recorded on 2026-11-28 through `getArtistDetails` in the worktree app:

- `artist_30724.json`: Santana, a group with members and multiple images.
- `artist_1.json`: The Persuader, a person with a profile and images.
- `artist_empty.json`: Sonia López Y Su Conjunto, saved from the bounded smoke
  backfill's raw database payload; no image or profile.
- `artist_partial.json`: **synthetic**, shaped like the documented artist
  response, for a primary image without a usable URI and a usable secondary.

The stack reported no `DISCOGS_USER_TOKEN`. The two recorded rich responses
nevertheless contained image arrays; image URLs are retained. No authorization
headers or query tokens are recorded. Artist id 194 returned 404 while recording;
404 behaviour is covered with the mocked client.
