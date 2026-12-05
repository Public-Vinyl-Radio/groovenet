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

## Results (2026-12-05)

10 albums from the owner's library, 115 tracks (Black Star, Scientist, La Clave,
Costa Brava, David Lewiston, Hermanos Gutiérrez, Commodores, Hot Rats, and
Arepa 3000 and Debí Tirar Más Fotos to exercise the split at 19 and 17 tracks):

| Arm               | Model calls | Web searches | Input tokens | Output tokens | Cost   | Wall time |
| ----------------- | ----------- | ------------ | ------------ | ------------- | ------ | --------- |
| Per track (today) | 230         | 140          | 2,173,642    | 37,129        | $2.018 | 766.2 s   |
| Per album (#1390) | 17          | 20           | 208,695      | 41,611        | $0.335 | 409.6 s   |

**Album calls are 6× cheaper and 1.9× faster**, and every call returned 200.
Each album call took 24–54 s against about 6 s per track call, so the gain in
time comes from making 12 calls instead of 115 one after another. Smaller
chunks running in parallel would cut it further, at one more search per chunk.

**The run found a bug that predates #1390.** gpt-5-mini counts its reasoning
tokens against `max_output_tokens`, and the per-track call's 300 were all spent
on reasoning and a search, leaving no answer (`incomplete: max_output_tokens`;
at 2,000 it ran five searches and still never answered). The parse error said
"Model returned non-JSON…", which matched the fallback's `/model/` check, so
every per-track call silently retried on gpt-4.1-mini: two search-backed calls
per track, and gpt-4.1-mini's answer. That is why the per-track arm made 230
calls for 115 tracks. Five of the twelve album chunks fell back the same way.

Fixed in the same PR: reasoning models get `reasoning.effort: "low"` (`minimal`
can't be combined with web search), a 2,000-token budget per track
call (about 900 used) and 2,000 + 400 per track for album chunks, one search
per call, and our own parse errors never trigger the model fallback.

The blind review was skipped: with the bug, it would have compared gpt-4.1-mini
(per track) against mostly gpt-5-mini (per album), not one call against the
other. The owner took cost and speed as decisive. A fixed per-track call makes one
call instead of two, so it should cost roughly half the per-track figure above,
an estimate that still leaves album calls about 3× cheaper.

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
