# #1390: one AI call per album, or one per track?

Album mode in the `/enrich` wizard asks for every track's genres, descriptors
and notes in one structured call (`POST /api/providers/openai/album-metadata`,
one web search per 15 tracks) instead of one search-backed call per track
(`POST /api/providers/openai/track-metadata`). This harness checks that the
album call is cheaper and faster without losing quality, before it is trusted.

Both routes now report `usage` (model calls, input and output tokens, web
search calls), which is what the numbers below are built from.

## Run it

Needs a running app with `OPENAI_API_KEY` set, and `albums.json`: a JSON list of ~10 Discogs
release ids from the library (mixed genres, a few with 12+ tracks, one over 15
to exercise the split).

```bash
# 1. both arms, per album: cost and wall time (per-track calls run one after another, as the wizard makes them)
node evaluations/1390/run.mjs --base-url http://localhost:3000 --friend-id 6 \
  --albums evaluations/1390/albums.json
# 2. the blind sheet: two tracks per album, sides shuffled
node evaluations/1390/review.mjs
#    judge review.md into judgments.json: { "<id>": "A" | "B" | "same" }
# 3. totals and the preference, with a sign test
node evaluations/1390/score.mjs
```

Prices default to gpt-5-mini's list price and $0.01 per web search call; pass
`--price-input`, `--price-output` and `--price-search` to `run.mjs` to change
them. `albums.json`, `results.json`, `review.md`, `review-key.json` and `judgments.json` hold
library data and stay out of the repo.

## Decision rule

Album calls stay the default if they win or tie the blind review. If the owner
prefers per-track suggestions (sign test p < 0.05), album mode keeps its one
screen but fires the per-track calls in parallel when it opens instead.

## Results

Not run yet: the worktree this was built in has no OpenAI key. The PR carries
the numbers once the owner has run the three steps above.

## Clicks for a typical 10-track album

AI, Apple Music and YouTube on; every lookup confident.

|                       | Before (track mode)                         | After (album mode)                  |
| --------------------- | ------------------------------------------- | ----------------------------------- |
| Start                 | 1                                           | 1                                   |
| Per track             | Save & Next × 10                            | none                                |
| Save                  | (in the above)                              | Save all × 1                        |
| **Total**             | **11**                                      | **2**                               |
| Waiting on lookups    | 10 times, one track at a time               | once, every track in parallel       |
| A link to fix         | +1 click (pick another result)              | +1 (pick from the row's menu)       |
| Using a Discogs video | +2 per track (Load from Discogs, then pick) | 0: matched to the tracklist already |

Track mode (a single track, or a selection across albums) is unchanged apart
from prefetching the next two tracks' lookups, so Save & Next lands on results.
