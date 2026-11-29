# Leaderboard submissions

This folder holds the submitted entries of the validation set leaderboard. An entry is one model under one harness, evaluated on the 400 validation tasks of a release. Each entry is two files, side by side:

```text
submissions/<release>/<entry>.json                     the score file, for example submissions/v1.1.0/inkling_2_mini-bare.json
submissions/<release>/<entry>.trajectories.tar.gz      the trajectory archive: the trajectory and the verifier votes of every task
submissions/reference/<release>.validation.json        what a score file is checked against
```

The score file names its archive by sha256 and size. The leaderboard on the site is the baselines (the twelve models of the paper, evaluated once on this release under the bare harness, `src/data/leaderboard.v1.1.0.json`) plus the score files in this folder. Every entry names who ran its evaluation: the baselines, and any other entry the maintainers add themselves, carry the submitter "MultiVerse maintainers". `scripts/build_board.py` puts them together whenever the site is built, so merging a submission's pull request is all it takes to add an entry.

## How to submit

Submissions are made with the `multiverse submit` command of the [code repository](https://github.com/google-deepmind/MultiVerse). Its [submission guide](https://github.com/google-deepmind/MultiVerse/blob/main/docs/leaderboard-submission.md) has the details. In short:

1. Evaluate the model on the four task settings of the validation set (ST, IF, MT, MTIF) with `multiverse eval`, with the default user simulator, verifier, and limit on model calls, from committed code.
2. Run `multiverse submit` on the four finished evaluations. It checks them and writes two files: the score file, and a trajectory archive with the trajectory and the verifier votes of every task.
3. Run it again with `--publish`. It opens a pull request here that adds the two files, from a fork under your GitHub account (it makes the fork if you have none). It needs a GitHub account and a token that can fork a public repository and open a pull request: a personal access token (classic) with the `public_repo` scope, which gives write access to public repositories. When no token is set up, the command asks for it in the terminal and saves it for the next time; a token in `GITHUB_TOKEN` or `GH_TOKEN`, or a [GitHub CLI](https://cli.github.com/) logged in with `gh auth login`, is used without a question.

The pull request is checked automatically and the result is posted as a comment. A maintainer then merges it, and the site is rebuilt with the new entry. Its trajectories are then in the task explorer like those of the baselines: the entry has a column in the result explorer, and the "Trajectories" tab of every validation task shows its run with the verifier results.

## What is checked

The same checks run in `multiverse submit` and on the pull request (`scripts/check_submission.py`, with the format in `scripts/submission_format.py`):

- The pull request adds or changes only the files of submissions: score files, each named after its entry, and the trajectory archives beside them. An archive changes only together with its score file.
- The run used the released task files of the release (by their sha256), the API version, the user simulator, the verifier with three votes, and the limit on model calls that the baselines used, and came from committed code. A run completed on or after 2026-11-30 must record the commits of its code; for an earlier run that record is optional.
- The limit on one model request is a setting of `multiverse eval` (240 seconds by default; a slow self-hosted model may need more). It is not fixed for a submission: the score file lists the limits its cases ran under, the check confirms them against the trajectories, and the comment on the pull request shows them.
- The score file has a result for each of the 400 validation tasks and for no other task, with the task's own setting.
- Every check that applies to a task has a verdict. Which checks apply is a property of the task, so a failed check cannot be reported as not applicable.
- A task counts as passed exactly when the final assertion and the DB-level check pass and no other applicable check fails. The summary equals the counts of the task results.
- The trajectory archive beside the score file is the file the score file names by sha256 and size, and is at most 95 MB. For every task, the verifier votes in the archive give the verdicts in the score file.
- Every trajectory in the archive can be converted for the task explorer. This part runs on the pull request only.
- The entry does not collide with a baseline or with another submission.

A score file names a page about its model: the developer's page or announcement of the model, its model card, or its paper, whichever represents the model best. The name of the model on the leaderboard links to it. The pages of the baseline models are in `src/data/model-links.json`.

A score file states the settings its run was made under that can affect the result: the settings of the action model as the result files record them (the model and its provider, the context window and the limits on input and output tokens, sampling and temperature, the reasoning effort or budget, and the route of the requests), and which message carried the developer instructions. For a self-hosted model it also states how the model was served, where the run recorded it: the model files and their revision, the quantization, the parsers for tool calls and reasoning, and the version of the server. Cases that ran under other settings, for example with a larger context window, are listed apart with their number of tasks, and the check confirms the list against the trajectory archive.

The leaderboard keeps a row short. The ℹ️ mark after the name of a model opens the run details of the entry: these settings, and who submitted it. A ⚠️ mark before the name says that the run differs from the default, and the run details say how: tasks were run again after a scored result, the tasks ran under a different setting than the default (the developer instructions in another message than the system message; the line of the setting names the default), or some tasks ran under different model settings than the rest of the entry (for example with a larger context window). The limit on one model request is shown in the run details and raises no mark.

For every task the score file also counts the attempts in its evaluation: those that reached a score and those that were skipped for an infrastructure failure. Retrying a skipped case is part of a normal run. A task with more than one scored attempt was run again after it had a result; the newest result is the one submitted. The comment on the pull request shows both totals, and the run details of the entry on the leaderboard show them too. The counts come from the submitter's own run records, like the scores.

The scores are the submitter's own: the run is not repeated. The checks establish that the numbers follow from the published trajectories and verifier votes, and the trajectory archive lets anyone inspect them.

## For maintainers

- A pull request for an entry that is on the leaderboard already replaces its two files; that is how a correction is sent. The check's comment then says so in bold and names the entry's submitter. Merge such a pull request only when it comes from that submitter.
- Read the comment of the check on the pull request. It lists the entry, its success rates, and the paths in which the code of the run differs from the public code. A submission of a new model normally differs by its model configuration only.
- Merge the pull request when the check passes and the entry is in order. The merge starts the deployment (`.github/workflows/deploy.yml`), which checks every score file again and rebuilds the leaderboard.
- The deployment also converts the trajectory archive of every entry into the run files of the task explorer (`scripts/export_submission_runs.py`). The run files are part of the built site only, not of this repository. An entry whose archive is missing, is not the file its score file names, or cannot be converted stays on the leaderboard without trajectories in the explorer, and its run details link to the archive. The deployment goes on and shows a warning on its workflow run.
- An archive is about 14 MB for a run under the bare harness, and it stays in the history of this repository. Keep that in mind before asking a submitter for a correction that changes the archive.
- A note of the maintainers on an entry goes into `submissions/notes/<release>.json`, in `entries` under the entry's id. Its `note` is one or two sentences about how the entry was run, shown in its run details as "Note from the maintainers". `explains` lists the reasons for a ⚠️ mark that you have examined and that the note accounts for (`rerun_after_score`, `developer_instruction_placement`, `action_model_behavior`); the mark is then not shown for those reasons, and the note is. `context_window` states the context window the entry stands for and must be one that a task of the entry ran under. Use a note only when the records support the sentence: for example, tasks that reached the limit of a server in a first attempt and were run with a larger window, while no other task reached a limit. The score file and the archive are never edited for this. A push that changes only a note does not start the deployment; start it by hand.
- The run details show the commits of the code that a run was made from, for entries completed on or after 2026-11-30. For entries submitted on or after that day, the name after "Submitted by" links to the pull request the entry came from; the deployment asks GitHub for it (`scripts/build_board.py`).
- To withdraw an entry, remove its two files, and its note if it has one. To correct one, the submitter runs the same `uv run multiverse submit ... --publish` command again: the pull request then changes the existing files. The submission check also runs on a pull request that changes only a note, or that removes an entry's files, and comments "Not accepted", because such a pull request is not a submission; that comment needs no action.
- `python3 scripts/check_submission.py` checks every committed score file with its trajectory archive; `npm run validate:submissions` checks the reference file, the run details of the baselines and the score files alone, and confirms that the board builds from them; it writes nothing.

`submissions/reference/<release>.validation.json` is written by `scripts/export_submission_reference.py` from the exported tasks and the runs of the baselines. The code repository ships a copy of it and of `scripts/submission_format.py`; the two copies of each file must stay identical.
