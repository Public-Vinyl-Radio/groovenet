# #1338: original or pressing year in the era signal

The gated step of #1338. Since #1354 an album has an **original year** (its
Discogs master's, else its pressing year), and the Albums and Tracks pages
show, sort and filter by it. The ranking `era` signal still reads the
pressing year (`tracks.year`). This asks whether Selector's suggestions are
better when it reads the original year instead, and it is decided only by the
owner's blind review, as in #1196, #1217 and #1218.

Same tooling: `run.mjs`, the #1196 metrics, `side-by-side.mjs`,
`review-web.mjs` and `score-review.mjs`. New here: the seed rule
(`seeds.mjs`), the pairing (`pair.mjs`) and the two-year metrics
(`report.mjs`). Aggregates only; lists stay in git-ignored `eval-data/1338/`.

## Arms

|                                | Era signal reads                                                                                                  |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| **A** (`main`)                 | `tracks.year`, the pressing year                                                                                  |
| **B** (`era_year: "original"`) | #1354's `trackYearSql`: `COALESCE(album.original_year, album_pressing_year(tracks.year))`, the year the app shows |

Both use the owner's suggestions profile, **Selector** (the stored
`suggestions` selection), and re-rank the same retrieved pool. Only the
seed's and candidates' `eraBucket` changes. B is an opt-in on
`POST /api/recommendations/candidates` (`era_year`). The default is
unchanged until the review decides.

**What B moves.** In the worktree library (prod seed, master years loaded
from prod's export, matching prod's 118 earlier / 6 unknown-pressing / 222
same), 550 of 4,126 tracks change era bucket:

- **323 on reissue albums**, mostly moving earlier. That is the intended
  effect (Latin Kick 2024 → 1958, Jazz Samba 2026 → 1962).
- **227 on other albums**, because `tracks.year` is a per-track year that
  often differs from the album's: 1,750 of the 4,126 tracks. 162 of them move
  _later_. For example, Kid A Mnesia (2021) holds tracks carrying 2000 and
  2001, which are 2000s today and 2020s under B.
- **895 tracks on reissue albums already carry the original year** on the
  track, so B changes nothing for them.

B is #1354's rule as written (the album's original year beats the track's
own year). A rule that kept an earlier track year would be a second rule,
so it isn't an arm here. The `track_year` stratum below measures the cost.

## Seeds

`seeds.json`, SHA-256 `4fb1c3bc…4c53` (pinned in `seeds.mjs`), committed
before any arm-B list existed. 24 track seeds, both embeddings, at most one
per release, none from #1196's frozen or holdout sets:

- **14 `reissue`**: on a reissue album, with the era moving earlier,
  round-robin over the original eras (1940s to 2010s, including Latin Kick,
  Jazz Samba, Tico-Tico and Scientific Dub).
- **4 `track_year`**: the era moves only because B replaces the track's year
  with the album's (including Kid A Mnesia).
- **6 `random`**: the seed's era doesn't move (the holdout). Lists can still
  differ through the candidates.

The file's order is shuffled, and the review takes seeds in that order until
20 have lists that differ. **4 of the 24 seeds give identical top 10s in both
arms** (2 reissue, 2 random). They are automatic ties, so the sheet has 20
items and 4 ties, covering every seed.

## Metrics

`node evaluations/1338/report.mjs`. Means over the 24 seeds, top 10 as the
Suggestions panel takes it. Each arm is measured with eras by **both** years.
"B W–L" is B against A per seed, with #1196's sign test.

| Metric           | By            | A     | B     | B W–L (ties) | p       |
| ---------------- | ------------- | ----- | ----- | ------------ | ------- |
| Same era         | pressing year | 51%   | 33%   | 0–19 (3)     | < 0.001 |
| Same era         | original year | 31%   | 41%   | 12–0 (12)    | < 0.001 |
| Era ±1           | pressing year | 82%   | 64%   | 0–17 (5)     | < 0.001 |
| Era ±1           | original year | 58%   | 73%   | 16–0 (8)     | < 0.001 |
| \|Δyear\|        | pressing year | 11.2  | 18.1  | 1–19 (2)     | < 0.001 |
| \|Δyear\|        | original year | 17.7  | 14.1  | 14–6 (4)     | 0.115   |
| Genre overlap    | –             | 0.68  | 0.68  | 11–9 (4)     | 0.82    |
| Vibe similarity  | –             | 0.978 | 0.978 | 10–10 (4)    | 1       |
| Distinct artists | –             | 9.2   | 9.2   | 2–3 (19)     | 1       |

Mean Jaccard between the arms' lists: 0.67 (reissue 0.57, track_year 0.67,
random 0.88).

- **The era metrics are circular.** Each arm wins era fit on the year it
  optimises, so the metrics can't pick an arm. Which year is the _right_ era
  is the review's question.
- **Nothing else moves:** genre overlap, vibe similarity and artist diversity
  are the same in both arms, overall and in every stratum. B swaps picks
  within the same genre pull. It doesn't loosen it.
- **By stratum, by original year:** reissue seeds' same-era share goes
  17% → 29% (9–0) and track_year seeds' 30% → 46% (3–0). Random seeds' stays
  65% → 65%: on them B mostly swaps reissue candidates.

## Blind review

Build (done; the sheet and key are in `eval-data/1338/`):

```bash
H=4fb1c3bc80db034feae4cd0cf9c25a03afc874672fc7e7bf300aad2ccb5a4c53
node evaluations/1196/run.mjs --out-dir eval-data/1338/a --seeds evaluations/1338/seeds.json \
  --seeds-sha256 $H --profiles selector --no-ordering
node evaluations/1196/run.mjs --out-dir eval-data/1338/b --seeds evaluations/1338/seeds.json \
  --seeds-sha256 $H --profiles selector --era-year original
node evaluations/1338/pair.mjs --a eval-data/1338/a --b eval-data/1338/b \
  --output eval-data/1338/review-results.json
node evaluations/1196/side-by-side.mjs --results eval-data/1338/review-results.json \
  --compare selector-pressing:selector-original --sample 24 \
  --output eval-data/1338/review.json --key eval-data/1338/review-key.json
node evaluations/1338/report.mjs
```

Review (the owner, in the browser):

```bash
node evaluations/1196/review-web.mjs --file eval-data/1338/review.json \
  --audio-base https://groovenet.home.arpa      # then open http://127.0.0.1:8196/
```

1. **Which would you mix from this track?**
2. **Which makes the more interesting set?**

Each track shows the year the app shows (the original, else the pressing)
in both lists, so the display gives neither arm away. Don't open
`review-key.json` or the results while reviewing. Score it when done:

```bash
node evaluations/1196/score-review.mjs --sheet eval-data/1338/review.json \
  --key eval-data/1338/review-key.json --output eval-data/1338/review-score.json
```

## Result

The owner reviewed all 20 items on 2026-12-01. Both questions got the same
answer on every item.

| Question                              | B (original) | A (pressing) | Same | Auto ties | Sign test |
| ------------------------------------- | ------------ | ------------ | ---- | --------- | --------- |
| Which would you mix from this track?  | **13**       | 6            | 1    | 4         | p = 0.167 |
| Which makes the more interesting set? | **13**       | 6            | 1    | 4         | p = 0.167 |

By stratum (the strata were frozen with the seeds; the sign test per stratum
was not planned, so read it as a pointer):

| Stratum      | Items | B   | A   | Same | p     |
| ------------ | ----- | --- | --- | ---- | ----- |
| `reissue`    | 12    | 11  | 1   | 0    | 0.006 |
| `track_year` | 4     | 2   | 2   | 0    | 1     |
| `random`     | 4     | 0   | 3   | 1    | 0.25  |

**Decision: the default stays the pressing year.** B leads, but 13–6 isn't a
clear win (p 0.17). Earlier reviews that changed defaults won 16–1 (#1196)
and 12–1 (#1217). The `era_year: "original"` option stays on the candidates
route, off by default, so a later review can reuse it.

What the strata suggest:

- **Reissues are where B helps**, 11–1. That is the intended effect: the
  original year places a 2024 pressing of a 1958 record among 1950s records.
- **Elsewhere B doesn't help.** It ties on the `track_year` seeds, where it
  overrides the track's own year with the album's (the Kid A Mnesia case). It
  loses 0–3 on the `random` holdout, where only the candidates' eras move.
- So a rule that uses the original year only for **reissue albums** (or only
  when it moves the year earlier) might win clearly. That is a second rule
  next to #1354's `trackYearSql`, which this issue ruled out, so it would be
  its own issue and review.

The embedding-text follow-up isn't worth filing on this result.

## Out of scope

- **The identity embedding text** carries `Release: <album> (<era>)` from
  `tracks.year` (`src/lib/identity-embedding.ts`), so the same 550 tracks
  would get a new text. That needs a template version and a re-embed, and it
  changes the retrieved pool, not just the ranking. It is worth a follow-up
  only if this review prefers B, and then as its own blind review.
- **Orderings:** the optimiser's ranking has no era term (`era` describes a
  track, not a transition; `src/lib/ranking/ordering.ts`), so playlist
  ordering doesn't move with this.
