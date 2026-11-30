# Model and harness entries in the run viewer

The viewer reads `public/data/v1.1.0/runs/index.json` (schema version `1`).
The index is for the `validation` split of `v1.1.0`. It must not contain hidden
test tasks.

Each item in `models` identifies one entry, a model under a harness, with one
scored run per task it has a result for. An entry given as a plain string uses that string as both its
storage key and its base model id, and takes the top-level `harness`. An entry
given as an object names its own harness:

```json
{
  "schemaVersion": 1,
  "release": "v1.1.0",
  "split": "validation",
  "harness": "bare",
  "models": [
    "gpt_5_6_sol",
    {
      "id": "gpt_5_6_sol-hermes",
      "modelId": "gpt_5_6_sol",
      "harness": "hermes",
      "name": "GPT 5.6 Sol"
    }
  ],
  "verifiers": ["assertion", "dbdiff", "response", "instruction"],
  "cells": { "TASK_ID": ["Pppnn", null] },
  "terminations": {}
}
```

- `id` must be unique across entries. Keep it stable: it identifies the
  storage directory, matrix column, trajectory selection and deep link.
- `modelId` identifies the base model. Different harness entries can share it.
- `harness` must match the run files exactly. Known harness ids use the display
  names in the source results; custom harness names are displayed unchanged.
- `name` optionally overrides the base model's displayed name. It does not
  change either identity.
- Each task's `cells` array follows `models` order. A code contains the overall
  `P`/`F` outcome followed by four `p`/`f`/`n` verifier results in `verifiers`
  order. `n` means not applicable, not missing.
- Use `null` for a task/entry pair without a result. Omitted trailing slots and an
  absent task row are also unavailable. Never remove an interior slot and shift
  later entries. Missing results are not failures and do not count toward
  the number of scored runs.
- Non-completed termination reasons are keyed by task id and **entry id** in
  `terminations`. An early termination does not override the scored outcome.

A run is stored at `runs/<entry.id>/<taskId>.json.gz`. Its JSON keeps
the base `modelId`, plus the matching `taskId` and `harness`. The loader checks
all three before displaying it. The verifier and trajectory fields are the same
for every run. Links use
`?release=v1.1.0#task=<taskId>&section=trajectories&model=<entry.id>`.

The TypeScript reader normalizes these entries to `RunModel`, whose `id` is the
entry key and whose `modelId` and `harness` preserve the source identities.
`RunIndex.cell(taskId, entryId)` returns `undefined` when a result is unavailable;
`scoredCount(taskId)` and `passedCount(taskId)` count the results that exist only.
`RunIndex.models` lists the entries in the leaderboard's order, whatever the
order of the file's columns: by the number of tasks passed, most first, and
among equals in the order of the file.

## Many entries

Every view that lists the entries of the validation set leaderboard holds all
of them in a frame of its own that scrolls. The leaderboard's table and the
list of runs in the "Trajectories" tab of a task scroll down, under their
headings. The bar chart scrolls sideways past a rate axis that stays in place, and a group of bars is
as wide as it is with `MODELS_IN_FRAME` (12) models in the frame
(`src/components/leaderboard/LeaderboardChart.tsx`). The columns of the result
explorer scroll sideways too. A link to an entry brings it into view inside
its frame, and the CSV under the leaderboard holds every entry. The boards of
the test set and of v1.0.0 do not grow, so their table and chart show every
model at once (`framed` in `src/components/leaderboard/LeaderboardBoard.tsx`).

## Scripts that write the run data

The sections above describe what the viewer reads. Two scripts write it.

`scripts/export_runs.py` writes and checks the runs of the baselines under the
bare harness, into `public/data/v1.1.0/runs/`. It replaces the whole runs
directory, so files added there by hand do not survive it.

`scripts/export_submission_runs.py` adds the runs of the submitted entries. It
works on a built site, never on `public/`, and is the last step of
`npm run build` and `npm run build:linked`:

```sh
npm run build:runs   # PYTHONPATH=scripts python3 scripts/export_submission_runs.py --site dist --keep-going
```

For every score file under `submissions/v1.1.0/` it reads the trajectory
archive beside it, checks it against the score file, converts every
trajectory to a run file at `<site>/data/v1.1.0/runs/<entry.id>/<taskId>.json.gz`,
and replaces the site's index with the baselines' index plus one object entry
and one column per submitted entry, after the baselines and in the order of the
score files. The cell of a run is the verdicts of its score file. The run
files are written with the functions of `scripts/export_runs.py`, so a
submitted run has the fields of a baseline's run. The differences are its
`harness` and a `termination` that need not be one the baselines ended with.

- An archive that is missing, is not the file its score file names, fails a
  check, or cannot be converted is a failure, and the site is left as it was.
- With `--keep-going`, which the deployment uses, the entry of such an archive
  is left out of the index instead, with a warning. The entry stays on the
  leaderboard, and its run details link to the archive instead of the result
  explorer.
- With no score file the script does nothing.
- `--archive <entry.id>=<file>` reads the archive of an entry from another
  file, which must have the size and the sha256 the score file names. It is
  for previews and tests.

The index of a site with submitted entries also names them under
`submissions`, with the sha256 of each archive.

## Looking at the site with many entries

`scripts/tests/make_trial_entries.py` writes made-up entries that pass every
check of a submission, each with a small archive, into a folder outside this
repository. For a local preview, copy them into `submissions/v1.1.0/`, build
the site, run `scripts/export_submission_runs.py` on the built site, and
remove them again. They are never committed.

```sh
PYTHONPATH=scripts:scripts/tests python3 scripts/tests/make_trial_entries.py --out /tmp/trial-entries --entries 45
cp /tmp/trial-entries/trial_model_* submissions/v1.1.0/
MV_LINK_PUBLIC=1 npx vite build --outDir /tmp/trial-site --emptyOutDir && cp -al public/. /tmp/trial-site/
PYTHONPATH=scripts python3 scripts/export_submission_runs.py --site /tmp/trial-site --keep-going
rm submissions/v1.1.0/trial_model_* && npm run build:board
```

`tests/entry-lists.browser.mjs` checks every view against the site it is
pointed at, with as many entries as that site has.
