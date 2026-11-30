#!/usr/bin/env python3
"""Build the validation leaderboard of v1.1.0: the baselines and the submissions.

Inputs, all in this repository:
  src/data/leaderboard.v1.1.0.json          the baselines (scripts/export_leaderboard.py)
  submissions/v1.1.0/<entry>.json           one score file per accepted submission
  public/data/v1.1.0/runs/index.json        the baselines task by task, for the self-check below

Output: src/data/leaderboard.v1.1.0.validation.json, the validation result set
in the shape of the baselines' file, which the page draws. It is generated,
not committed: the site build and the development server write it
(vite.config.ts), so the board always equals the committed submissions.

A submitted entry is a model under a harness. Its cells are computed here from
the task results of its score file: the success rate, the counts, and the 95%
task-bootstrap confidence interval with the baselines' procedure and seed. The
draws of that procedure depend only on the seed and the number of tasks, so an
entry gets the interval it would have had among the baselines. Before any
interval is computed, the intervals of the baselines are recomputed from the
run index and compared with the committed ones, which shows that the random
number generator of this machine gives the same draws.

Every score file is checked first (scripts/check_submission.py, without the
trajectory archive beside it); a file that fails stops the build.

With no submissions the output is the baselines' result set and NumPy is not
needed. With submissions the intervals need NumPy.

Usage:
  python3 scripts/build_board.py              # write the file
  python3 scripts/build_board.py --check      # validate the submissions and the merge; write nothing
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import os
import sys
import urllib.parse
import urllib.request
from pathlib import Path

import check_submission
import submission_format as fmt
from export_leaderboard import SETTING_IDS, TASK_SETTINGS, one_decimal, task_bootstrap

ROOT = Path(__file__).resolve().parents[1]
RELEASE = "v1.1.0"
SPLIT = "validation"
BASELINES = ROOT / "src" / "data" / f"leaderboard.{RELEASE}.json"
PAPER = ROOT / "src" / "data" / "paper" / "leaderboard.json"
RUN_INDEX = ROOT / "public" / "data" / RELEASE / "runs" / "index.json"
RUN_DETAILS = ROOT / "src" / "data" / f"leaderboard.{RELEASE}.run-details.json"
MODEL_LINKS = ROOT / "src" / "data" / "model-links.json"
# What the maintainers note about a submitted entry, and the reasons for a warning mark that a note can account for.
NOTES = ROOT / "submissions" / "notes" / f"{RELEASE}.json"
WARNING_REASONS = ("rerun_after_score", "developer_instruction_placement", "action_model_behavior")
OUT = ROOT / "src" / "data" / f"leaderboard.{RELEASE}.{SPLIT}.json"
# This repository on GitHub, for the address of a file in it.
REPOSITORY = "multiverse-benchmark/multiverse-benchmark.github.io"
# An entry submitted on or after this day came as a pull request of this repository; the run
# details link the submitter's name to it.
PULL_REQUESTS_FROM = "2026-11-30"
METRIC_SEVERAL_HARNESSES = "Success rate (%) for one scored trajectory per model, harness and task"


def read_submissions() -> list[tuple[str, dict]]:
    """Every committed score file of the release, checked. Stops on a file that fails."""
    accepted, failures = [], []
    for relative in check_submission.committed_score_files(RELEASE):
        document, errors = check_submission.check_file(relative, ROOT, archive=False)
        if errors:
            failures += [f"{relative}: {error}" for error in errors]
        else:
            accepted.append((relative, document))
    if failures:
        sys.exit("Submissions that fail their check:\n" + "\n".join(f"  - {line}" for line in failures))
    entries = [document["entry"]["id"] for _, document in accepted]
    assert len(set(entries)) == len(entries), "Two score files have the same entry"
    return accepted


def rows_of(tasks: dict[str, dict], model: str, harness: str) -> list[dict]:
    return [
        {"taskId": task_id, "setting": task["setting"], "modelId": model, "harness": harness, "scored": True, "passed": task["passed"]}
        for task_id, task in tasks.items()
    ]


def confirm_baseline_intervals(baselines: dict) -> None:
    """Recompute the baselines' intervals from their task results; they must equal the committed ones."""
    index = json.loads(RUN_INDEX.read_text())
    reference = check_submission.reference_for(RELEASE)
    harness = index["harness"]
    rows = []
    for at, model in enumerate(index["models"]):
        assert isinstance(model, str), "The self-check reads the baselines of the run index"
        tasks = {task_id: {"setting": reference["tasks"][task_id]["setting"], "passed": codes[at][0] == "P"} for task_id, codes in index["cells"].items()}
        rows += rows_of(tasks, model, harness)
    computed = task_bootstrap(rows, list(index["models"]), [harness], baselines["taskCounts"])
    for setting in SETTING_IDS:
        for model in index["models"]:
            committed, cell = baselines["results"][setting][model][harness], computed[setting][model][harness]
            same = cell["passed"] == committed["passed"] and all(abs(a - b) < 1e-6 for a, b in zip(cell["ci95"], committed["ci95"]))
            assert same, f"The interval of {model} in {setting} differs from the committed one: this NumPy draws other samples than the export did"


def cells_of(document: dict, task_counts: dict[str, int]) -> dict[str, dict]:
    """The cells of one submitted entry, one per task setting and the average."""
    model, harness = document["entry"]["model"]["id"], document["entry"]["harness"]
    computed = task_bootstrap(rows_of(document["tasks"], model, harness), [model], [harness], task_counts)
    cells = {}
    for setting in SETTING_IDS:
        cell = computed[setting][model][harness]
        assert cell["passed"] == document["summary"][setting]["passed"] and cell["scored"] == document["summary"][setting]["scored"]
        # The rate from the counts, so that equal counts give equal rates: Average is the equal-weight mean of the settings.
        rates = [100 * computed[name][model][harness]["passed"] / task_counts[name] for name in (TASK_SETTINGS if setting == "Average" else (setting,))]
        mean = sum(rates) / len(rates)
        assert abs(mean - cell["mean"]) < 1e-9
        cells[setting] = {"mean": mean, "meanText": one_decimal(mean), "rank": 0, "passed": cell["passed"], "scored": cell["scored"], "sd": None, "sdText": None, "ci95": cell["ci95"]}
    return cells


def entry_info(relative: str, document: dict) -> dict:
    """What the page shows about a submitted entry besides its numbers."""
    entry = document["entry"]
    info = {
        "id": entry["id"],
        "submitter": entry["submitter"]["name"],
        "submittedOn": entry["submitted_on"],
        # The trajectory archive, which lies beside the score file in this repository.
        "trajectories": f"https://github.com/{REPOSITORY}/raw/main/{fmt.archive_path(document['release'], entry['id'])}",
        "scoreFile": relative,
        # Tasks with more than one attempt that reached a score, as the submitter counted them.
        "rerunTasks": fmt.attempt_totals(document["tasks"])["rerun_after_score"],
    }
    if "url" in entry["submitter"]:
        info["submitterUrl"] = entry["submitter"]["url"]
    if entry["submitted_on"] >= PULL_REQUESTS_FROM and (pull := pull_request_of(relative)):
        info["pullRequest"] = pull
    return info


def pull_request_of(relative: str) -> dict | None:
    """The merged pull request of this repository that last changed a score file, or None.

    GitHub is asked with the token in GITHUB_TOKEN (the deployment's own); without one nothing is
    asked. The commits that changed the file are read newest first, and the first one that
    belongs to a pull request merged into main names it.
    """
    token = os.environ.get("GITHUB_TOKEN")
    if not token:
        return None

    def get(path: str):
        request = urllib.request.Request(
            f"https://api.github.com/repos/{REPOSITORY}/{path}",
            headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"},
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)

    try:
        for commit in get(f"commits?path={urllib.parse.quote(relative)}&per_page=100"):
            for pull in get(f"commits/{commit['sha']}/pulls"):
                if pull.get("merged_at") and pull["base"]["ref"] == "main":
                    return {"number": pull["number"], "url": pull["html_url"]}
    except OSError as error:
        print(f"Could not ask GitHub for the pull request of {relative}: {error}", file=sys.stderr)
    return None


def run_details(run: dict, tasks: int, **more) -> dict:
    """The settings of a run that the page shows on request, from a score file's `run` or a baseline's record of them."""
    details = {
        "tasks": tasks,
        # The settings of the action model under the names the result files use, each record with its number of tasks.
        "modelSettings": run["action_model_behavior"],
        "instructionPlacement": run.get("developer_instruction_placement"),
        "verifierVotes": run["number_of_verifier_votes"],
        "modelCallLimit": run.get("max_model_calls_allowed"),
        "requestLimitsSeconds": run.get("model_call_timeout_seconds"),
        **more,
    }
    return {name: value for name, value in details.items() if value is not None}


def committed_notes() -> dict[str, dict]:
    """The notes of the maintainers as committed, by entry."""
    return json.loads(NOTES.read_text())["entries"] if NOTES.exists() else {}


def maintainers_notes(submissions: list[tuple[str, dict]], notes: dict[str, dict] | None = None) -> dict[str, dict]:
    """The notes of the maintainers on the submitted entries, checked, as what the page shows of each.

    A note is a sentence of the maintainers about how an entry was run. It can name the reasons for a
    warning mark that the maintainers have examined and that the sentence accounts for; the page then
    shows the note in place of those reasons. It can also state the context window the entry stands
    for, which must be a window that a task of the entry ran under. `notes` defaults to the committed
    ones. A note of an entry that is not among `submissions` is left aside here; the site build refuses it.
    """
    entries = {document["entry"]["id"]: document for _, document in submissions}
    shown = {}
    for entry_id, note in (committed_notes() if notes is None else notes).items():
        if entry_id not in entries:
            continue
        assert set(note) <= {"note", "explains", "context_window"}, f"{NOTES.name}: {entry_id} has unknown keys"
        text = note.get("note")
        assert isinstance(text, str) and 0 < len(text) <= 400 and "\n" not in text, f"{NOTES.name}: the note of {entry_id} is one sentence or two"
        explains = note.get("explains", [])
        assert isinstance(explains, list) and set(explains) <= set(WARNING_REASONS), f"{NOTES.name}: {entry_id} explains an unknown reason"
        details = {"maintainersNote": text, "explained": explains}
        if "context_window" in note:
            windows = {group["settings"].get("context_window") for group in entries[entry_id]["run"]["action_model_behavior"]}
            assert note["context_window"] in windows, f"{NOTES.name}: no task of {entry_id} ran under a context window of {note['context_window']}"
            details["statedContextWindow"] = note["context_window"]
        shown[entry_id] = details
    return shown


def build(submissions: list[tuple[str, dict]], notes: dict[str, dict] | None = None) -> dict:
    baselines = json.loads(BASELINES.read_text())["sets"][SPLIT]
    board = copy.deepcopy(baselines)
    board["entries"] = {}
    # Who ran the baselines; a submitted entry names its own submitter.
    board["baselineSubmitter"] = check_submission.BASELINE_SUBMITTER
    # The settings each entry was run under, by model and harness, and the day its evaluation finished.
    board["runDetails"] = {
        model: {harness: run_details(run, run["tasks"], completedOn=run["completed_at"][:10]) for harness, run in harnesses.items()}
        for model, harnesses in json.loads(RUN_DETAILS.read_text())["models"].items()
    }
    if submissions:
        confirm_baseline_intervals(baselines)
    known_harnesses = {harness["id"]: harness for harness in json.loads(PAPER.read_text())["harnesses"]}
    models = {model["id"]: model for model in board["models"]}
    notes = maintainers_notes(submissions, notes)
    for relative, document in submissions:
        entry = document["entry"]
        model, harness = entry["model"], entry["harness"]
        # The row of the entry: the model, or "<model> w/ <method>" for a model with an agent of its submitter's own.
        row = fmt.entry_model_id(entry)
        if row not in models:
            # A row the baselines do not have: its name on the board links to the page its submitter gave.
            models[row] = {"id": row, "name": fmt.entry_name(entry), "developer": model["developer"], "access": model["access"], "reference": False, "url": model["url"]}
            if "method" in entry:
                models[row]["baseName"] = model["name"]
                models[row]["method"] = {key: entry["method"][key] for key in ("name", "url") if key in entry["method"]}
        if harness not in {item["id"] for item in board["harnesses"]}:
            board["harnesses"].append(known_harnesses[harness])
        for setting, cell in cells_of(document, board["taskCounts"]).items():
            column = board["results"][setting].setdefault(row, {})
            assert harness not in column, f"{entry['id']} has results on the board already"
            column[harness] = cell
        board["entries"].setdefault(row, {})[harness] = entry_info(relative, document)
        attempts = fmt.attempt_totals(document["tasks"])
        board["runDetails"].setdefault(row, {})[harness] = run_details(
            document["run"], len(document["tasks"]),
            completedOn=document["run"]["completed_at"][:10],
            rerunTasks=attempts["rerun_after_score"], retriedTasks=attempts["retried_after_skip"],
            **notes.get(entry["id"], {}),
        )

    # The harnesses in the paper's order; the models by their average under the first harness they have.
    order = list(known_harnesses)
    board["harnesses"].sort(key=lambda harness: order.index(harness["id"]))
    harness_ids = [harness["id"] for harness in board["harnesses"]]
    average = board["results"]["Average"]
    first = lambda model: next(harness for harness in harness_ids if harness in average[model])
    position = {model: at for at, model in enumerate(models)}
    board["models"] = sorted(models.values(), key=lambda model: (harness_ids.index(first(model["id"])), -average[model["id"]][first(model["id"])]["mean"], position[model["id"]]))
    # Competition rank within a harness: 1 + the number of entries with a strictly higher rate.
    for setting in SETTING_IDS:
        for harness in harness_ids:
            column = [cells[harness] for cells in board["results"][setting].values() if harness in cells]
            for cell in column:
                cell["rank"] = 1 + sum(round(other["mean"], 9) > round(cell["mean"], 9) for other in column)
    if len(harness_ids) > 1:
        board["metric"] = METRIC_SEVERAL_HARNESSES
    return board


def validate(board: dict, submissions: list[tuple[str, dict]]) -> None:
    baselines = json.loads(BASELINES.read_text())["sets"][SPLIT]
    model_ids = [model["id"] for model in board["models"]]
    assert len(set(model_ids)) == len(model_ids)
    assert set(board["results"]) == set(SETTING_IDS)
    for setting in SETTING_IDS:
        assert set(board["results"][setting]) == set(model_ids), f"{setting}: the cells and the models differ"
        tasks = sum(board["taskCounts"].values()) if setting == "Average" else board["taskCounts"][setting]
        for model, cells in board["results"][setting].items():
            assert cells, f"{model} has no result"
            for harness, cell in cells.items():
                assert cell["scored"] == tasks and abs(cell["mean"] - 100 * cell["passed"] / tasks) < 1e-9
                assert cell["meanText"] == one_decimal(cell["mean"]) and cell["ci95"][0] <= cell["mean"] <= cell["ci95"][1]
    for model in baselines["models"]:
        for setting in SETTING_IDS:
            for harness, cell in baselines["results"][setting][model["id"]].items():
                merged = board["results"][setting][model["id"]][harness]
                assert {key: value for key, value in merged.items() if key != "rank"} == {key: value for key, value in cell.items() if key != "rank"}, f"The baseline {model['id']} changed"
    # Every entry of the board has its run details, and nothing else has.
    assert {(model, harness) for model, harnesses in board["runDetails"].items() for harness in harnesses} == {
        (model, harness) for model, cells in board["results"]["Average"].items() for harness in cells
    }, "the run details and the entries of the board differ"
    # The name of every model links to a page about it: a baseline's from the committed list, a submitted model's from its score file.
    links = json.loads(MODEL_LINKS.read_text())["models"]
    for model in board["models"]:
        url = links.get(model["id"], model.get("url"))
        assert isinstance(url, str) and url.startswith("https://"), f"{model['id']} has no page to link its name to"
    submitted = {(fmt.entry_model_id(document["entry"]), document["entry"]["harness"]) for _, document in submissions}
    assert {(model, harness) for model, harnesses in board["entries"].items() for harness in harnesses} == submitted
    for setting in TASK_SETTINGS:
        for model in model_ids:
            assert set(board["results"][setting][model]) == set(board["results"]["Average"][model])
    text = json.dumps(board)
    for forbidden in ("taskId", "taskResults", str(Path.home())):
        assert forbidden not in text


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true", help="validate the submissions and the merged board; write nothing")
    args = parser.parse_args()
    submissions = read_submissions()
    # A note is about a committed entry: one whose entry was withdrawn is withdrawn with it.
    orphans = sorted(set(committed_notes()) - {document["entry"]["id"] for _, document in submissions})
    if orphans:
        sys.exit(f"{NOTES.relative_to(ROOT)} has a note for {orphans[0]}, which is not a submitted entry")
    board = build(submissions)
    validate(board, submissions)
    payload = {
        "schemaVersion": 1,
        "release": RELEASE,
        "split": SPLIT,
        "generatedBy": "scripts/build_board.py",
        "submissions": [{"file": relative, "sha256": hashlib.sha256((ROOT / relative).read_bytes()).hexdigest()} for relative, _ in submissions],
        "set": board,
    }
    entries = len(payload["submissions"])
    summary = f"{len(board['models'])} models, {entries} submitted {'entry' if entries == 1 else 'entries'}"
    if args.check:
        print(f"The validation leaderboard of {RELEASE} builds: {summary}.")
        return
    text = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
    if not OUT.exists() or OUT.read_text() != text:
        OUT.write_text(text)
    print(f"Wrote {OUT.relative_to(ROOT)}: {summary}.")


if __name__ == "__main__":
    main()
