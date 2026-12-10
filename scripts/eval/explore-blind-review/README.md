# Explore blind review (#1438)

Do Explore's weights put the records you'd keep on top? Two weightings rank the
same stored picks for a few genres; their top N are pooled, shuffled and shown
without saying which list each came from; you rate each **keep / meh / no**;
`score` reveals which weighting put more keeps on top. Built on #1196's and
#1170's tooling (`sampleSeeds`, `rng`, `signTest`, the `app-modules.mjs` hook),
and ranking with the app's own `weightedScore` and `applyVarietyCaps`, so it
measures what the tab does.

## Default weights, and why

`affinity 0.4 · significance 0.3 · fit 0.2 · novelty 0.1`
(`DEFAULT_EXPLORE_WEIGHTS` in `my-collection-search/src/lib/explore/scoring.ts`).

- **Affinity leads** because the owner profile and taste within the genre come
  first (#584): how much you like the artist, label, player or scene that links
  the record.
- **Significance second**: how wanted the record is on Discogs, ranked within
  its source, so a label's catalogue isn't swamped by one famous artist's
  wants. Unknown counts as the middle (0.5), never zero.
- **Fit**: the share of its Discogs styles among your favourite styles in the
  genre. It breaks ties between equally liked links.
- **Novelty**: a small push for a new artist, so the list isn't only more of
  what you already own.

The alternative the script compares by default, **B**, is taste-heavier
(`affinity 0.55 · significance 0.15`). Pass any other with `--b`.

## Run it

The script reads your stored builds through the read-only `GET /api/explore`.
That never builds, never calls Discogs and logs nothing, so open Explore on each
genre first (or run `groovenet explore genre <genre>`).

```bash
S=scripts/eval/explore-blind-review/review.mjs
node $S export --api https://<your-host>/api \
  --genre afrobeat --genre highlife --genre jazz-funk --output eval-data/1438/pools.json
node $S prepare --pools eval-data/1438/pools.json \
  --output eval-data/1438/review.json --key eval-data/1438/review-key.json   # --b … --top 8
node $S rate --sheet eval-data/1438/review.json     # k keep · m meh · n no · s skip · q quit
node $S score --sheet eval-data/1438/review.json --key eval-data/1438/review-key.json
```

`GROOVENET_TOKEN` is sent as a bearer token when set. Don't open the key file
until you've rated. Answers save after each one, so `q` and `rate` again resumes.
`eval-data/` is git-ignored.

## On the fixture

`fixture-pools.json` is **synthetic** (fictional records in the shape the GET
returns), for trying the tool, not for judging weights. A scripted run over its
three topics, top 8, produced 24 records per weighting. The two lists differed
by only one record each, so the sign test can't separate them (p = 1.000).
Expect the same on real pools unless B is further from A: only the records the
lists disagree on can tell them apart. The weights stay at the default above
until a real review says otherwise.
