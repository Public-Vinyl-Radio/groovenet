# #1365: the original year in the era signal, only where it's earlier

The follow-up to #1338's era review (PR #1363). There, the era signal on
#1354's effective year (B: the album's original year, else the pressing year)
led today's pressing year (A) 13–6, p 0.167, which isn't clear, so the
default stayed. By stratum, B won the reissue seeds 11–1 and lost or tied
elsewhere: on the `track_year` seeds, where it replaced a track's own year
with the album's (Kid A Mnesia, 2000 tracks on a 2021 album), and on the
random holdout. This asks whether a narrower rule, the original year only
where it moves the year earlier, wins clearly. As before, only the owner's
blind review decides.

Same tooling: `run.mjs`, `side-by-side.mjs`, `review-web.mjs` and
`score-review.mjs` from #1196, and #1338's seed helpers, pairing and report,
which now take the seeds hash, arm, labels, strata and views as options. New
here: the seed rule (`seeds.mjs`), the pairing wrapper (`pair.mjs`), and the
report with a per-stratum review score (`report.mjs`). Aggregates only; lists
stay in git-ignored `eval-data/1365/`.

## Arms

|                                        | Era signal reads                                                                                     |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **A** (`main`)                         | `tracks.year`, the pressing year                                                                     |
| **C** (`era_year: "original_earlier"`) | `trackEarlierYearSql`: `LEAST(album.original_year, album_pressing_year(tracks.year))`, nulls ignored |

Both use the owner's suggestions profile, **Selector**, and re-rank the same
retrieved pool. Only the seed's and candidates' `eraBucket` changes. C is an
opt-in on `POST /api/recommendations/candidates`, and the default stays
unchanged until the review decides. #1338's B (`era_year: "original"`) isn't
an arm here. The sheet had room for two arms only.

### C1 or C2

#1365 offered two rules. Counted in the worktree library (prod seed, master
years from prod's export: 347 masters, 419 release links, 118 albums with an
earlier original year, 6 `'0'`-year albums with one), against A's eras over
4,126 tracks:

| Rule                      | Tracks moved | On reissue albums | Elsewhere | Later   | Earlier | From unknown |
| ------------------------- | ------------ | ----------------- | --------- | ------- | ------- | ------------ |
| B (#1338, `trackYearSql`) | 550          | 323               | 227       | 263     | 274     | 13           |
| C1, reissue only          | 323          | 323               | 0         | **101** | 209     | 13           |
| C2, earlier only          | 287          | 222               | 65        | **0**   | 274     | 13           |

**C2 is arm C.** C1 still moves 101 tracks _later_: on a reissue album, a
track that carries an earlier year than the album's master (a 1999 track on
a 2026 reissue of a 2000 master) takes the master's year. That is #1338's
`track_year` cost again. C2 never moves a track later, needs no reissue flag,
and leaves alone all 263 of B's later moves (Kid A Mnesia among them). Its
65 moves outside reissues are tracks that carry a later year than their own
album (a 2003 track on a 1969 original), which it brings back to the album's
year. That is the `album_year` stratum below.

## Seeds

`seeds.json`, SHA-256 `b9c80369…b55df` (pinned in `seeds.mjs`), committed
before any arm-C list existed. There are 28 track seeds, both embeddings, at
most one per release, none from #1196's frozen or holdout sets, and none from
#1338's seeds or their releases. They fall into four strata by which arm
moves the seed's own era:

- **14 `reissue`**: C moves it earlier, on a reissue album (original year
  before the pressing, or the pressing unknown). Round-robin over C's eras,
  1960s to 2010s.
- **3 `album_year`**: C moves it on an album that isn't a reissue, because
  the track carries a later year than its album.
- **4 `b_only`**: B would move it, but C doesn't, because the track already
  carries an earlier year than its album (compilations such as _It's A
  Beautiful Day: Soft Rock & Sunshine Pop From Peru 1971-1976_, 2023). This
  is #1338's Kid A Mnesia case, kept to show whether C avoids B's cost.
- **7 `random`**: no arm moves it. The holdout.

**9 of the 28 seeds give identical top 10s in both arms**, so they're
automatic ties: all 4 `b_only`, 4 `random` and 1 `album_year`. The sheet has
the other **19 items**: 14 reissue, 2 album_year and 3 random.

## Metrics

`node evaluations/1365/report.mjs`. Means over the 28 seeds, top 10. Each arm
is measured by three years: pressing (A's), original (#1338's B, the year the
app shows) and earlier (C's). "C W–L" is C against A per seed, with #1196's
sign test.

| Metric           | By            | A     | C     | C W–L (ties) | p       |
| ---------------- | ------------- | ----- | ----- | ------------ | ------- |
| Same era         | pressing year | 45%   | 35%   | 0–14 (14)    | < 0.001 |
| Same era         | original year | 32%   | 42%   | 15–0 (13)    | < 0.001 |
| Same era         | earlier year  | 34%   | 44%   | 15–0 (13)    | < 0.001 |
| Era ±1           | pressing year | 71%   | 59%   | 1–14 (13)    | 0.001   |
| Era ±1           | earlier year  | 58%   | 69%   | 14–0 (14)    | < 0.001 |
| \|Δyear\|        | pressing year | 14.9  | 19.3  | 2–17 (9)     | 0.001   |
| \|Δyear\|        | earlier year  | 18.7  | 14.3  | 16–3 (9)     | 0.004   |
| Genre overlap    | –             | 0.67  | 0.67  | 6–12 (10)    | 0.24    |
| Vibe similarity  | –             | 0.982 | 0.982 | 10–9 (9)     | 1       |
| Distinct artists | –             | 9.6   | 9.7   | 1–0 (27)     | 1       |

Mean Jaccard between the arms' lists is 0.75 (reissue 0.58, album_year 0.88,
b_only 1.00, random 0.88).

- **The era metrics are circular.** Each arm wins era fit on the year it
  optimises, so they can't pick an arm. Which year is the _right_ era is the
  review's question.
- **Nothing else moves much.** Vibe similarity and artist diversity are the
  same. Genre overlap is 0.67 in both, with a 6–12 per-seed tilt toward A that
  isn't significant (p 0.24), mostly from the reissue seeds (4–9), where C
  changes the most picks.
- **By stratum:** reissue seeds' same-era share by the earlier year goes
  24% → 41% (12–0). The `b_only` lists are identical in both arms, so C costs
  nothing there, where #1338's B tied 2–2. The random holdout barely moves (4
  of 7 identical).

## Blind review

Build (done; the sheet and key are in `eval-data/1365/`):

```bash
H=b9c803691934915ad0c8e2ec19afe16633e0e0096a3030ba64d9ccb6f88b55df
node evaluations/1196/run.mjs --out-dir eval-data/1365/a --seeds evaluations/1365/seeds.json \
  --seeds-sha256 $H --profiles selector --no-ordering
node evaluations/1196/run.mjs --out-dir eval-data/1365/c --seeds evaluations/1365/seeds.json \
  --seeds-sha256 $H --profiles selector --era-year original_earlier
node evaluations/1365/pair.mjs --a eval-data/1365/a --c eval-data/1365/c \
  --output eval-data/1365/review-results.json
node evaluations/1196/side-by-side.mjs --results eval-data/1365/review-results.json \
  --compare selector-pressing:selector-earlier --sample 28 \
  --output eval-data/1365/review.json --key eval-data/1365/review-key.json
node evaluations/1365/report.mjs
```

Review (the owner, in the browser):

```bash
node evaluations/1196/review-web.mjs --file eval-data/1365/review.json \
  --audio-base https://groovenet.home.arpa      # then open http://127.0.0.1:8196/
```

1. **Which would you mix from this track?**
2. **Which makes the more interesting set?**

Each track shows the year the app shows (the original, else the pressing)
in both lists, so the display gives neither arm away. Don't open
`review-key.json` or the results while reviewing. Score it when done, overall
and per stratum:

```bash
node evaluations/1196/score-review.mjs --sheet eval-data/1365/review.json \
  --key eval-data/1365/review-key.json --output eval-data/1365/review-score.json
node evaluations/1365/report.mjs --sheet eval-data/1365/review.json \
  --key eval-data/1365/review-key.json
```

## Result

**No clear win: the default stays the pressing year.** The owner's blind
review (2026-12-04, 19 items, the same answer on both questions):

| Stratum      | Items | C (earlier) | A (pressing) | Same | Auto ties | p     |
| ------------ | ----- | ----------- | ------------ | ---- | --------- | ----- |
| **All**      | 19    | **10**      | **6**        | 3    | 9         | 0.454 |
| `reissue`    | 14    | 8           | 3            | 3    | 0         | 0.227 |
| `album_year` | 2     | 0           | 2            | 0    | 1         | 0.500 |
| `b_only`     | 0     | 0           | 0            | 0    | 4         | 1.000 |
| `random`     | 3     | 2           | 1            | 0    | 4         | 1.000 |

C leans ahead, mostly on reissue seeds (8–3), but 10–6 (p 0.45) is weaker
than #1338's 13–6 (p 0.17), which was already not clear; defaults changed on
16–1 and 12–1. C did remove B's cost where B moved a track later: all four
`b_only` seeds give identical lists. It lost the two `album_year` items, where
it pulls a track back to its album's earlier year outside a reissue.

`era_year: "original_earlier"` stays as an opt-in next to `"original"`; the
default and `ranking.golden.test.ts` are unchanged. Two reviews now lean the
same way on reissues (11–1, 8–3) without a clear overall win; a reissue-only
rule that also skips the `album_year` shape, or a larger reissue sample, is
the next test if it's worth one.

## Out of scope

- **Display, sort and filter** use `trackYearSql` (#1354). If C wins, the app
  has two year rules, and whether those should move to C is a separate
  decision.
- **The identity embedding text** (`Release: <album> (<era>)` from
  `tracks.year`) needs a re-embed and its own review.
