# #1334 — owner spot check of local-model album facts

The acceptance test for #1334: on 30 albums, how many extracted facts are
right, wrong or unsupported. The owner judges; nothing here scores the model
itself.

## Make the sheet

After `groovenet albums extract-facts` has run on a library, take 30 random
albums with visible facts (every visible fact of each) as CSV:

```bash
psql "$DATABASE_URL" -v friend_id=6 -v seed=0.1334 -f evaluations/1334/sample.sql > sheet.csv
```

On prod, run the same through the `groovenet_db` container. Keep the seed so
the sample can be drawn again; a different seed draws other albums.

## Fill it in

For each row put an `x` in exactly one of the three columns:

| Column        | When                                                                  |
| ------------- | --------------------------------------------------------------------- |
| `right`       | The passage says it, and it is true of this album.                    |
| `wrong`       | The passage says something else, or the fact is about another record. |
| `unsupported` | True or not, the passage does not say it (the model added it).        |

`note` is free text. Rows left blank are counted as unscored. The passage is
already checked to occur in its source, so "unsupported" means the value goes
beyond its passage, not that the passage was made up.

## Score it

```bash
node evaluations/1334/score.mjs sheet.csv          # totals, by field and by source
node evaluations/1334/score.mjs sheet.csv --json
node --test evaluations/1334/*.test.mjs
```

A row with two marks is an error, so a slip is never scored silently.
