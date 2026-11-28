#!/usr/bin/env python3
"""Write made-up submissions, for looking at the site with many entries.

The pages of the site that list entries (the leaderboard's table and chart,
the result explorer, the runs of a task) show them a page at a time. This
script writes N entries that pass every check of a submission, so that a
local build shows those pages with more entries than the leaderboard has.

Each entry is the two files of a submission, written into the output folder:
<entry>.json and <entry>.trajectories.tar.gz. The archive is small: every
trajectory is three short messages. The scores differ from entry to entry;
the entries are of both model groups; some have a warning mark (tasks run
again after a scored result, developer instructions in the user message,
tasks under two context windows); a few models also have an entry under
another harness.

The output is for a local preview only. It is never committed: copy the files
into submissions/v1.1.0/ for one build and remove them again.

Usage:
  PYTHONPATH=scripts:scripts/tests python3 scripts/tests/make_trial_entries.py --out DIR [--entries 45] [--seed 1]
"""
from __future__ import annotations

import argparse
import hashlib
import random
from pathlib import Path

import check_submission
import submission_format as fmt
from test_submissions import INDEX, MODEL_SETTINGS, REFERENCE, record_of, submission_like

RELEASE = "v1.1.0"
# Models that also get an entry under an end-user harness, and the harness of each.
OTHER_HARNESS = {1: "hermes", 2: "hermes", 3: "opencode"}


def code_for(applicable: str, passed: bool) -> str:
    """A run index code with the given outcome for a task whose checks apply as in `applicable` (such as 'Pppnn')."""
    marks = "".join("n" if mark == "n" else "p" for mark in applicable[1:])
    return ("P" + marks) if passed else ("Ff" + marks[1:])


def entry(number: int, harness: str, rate: float, rng: random.Random) -> tuple[dict, dict[str, bytes]]:
    """One made-up entry: a score file and the members of its archive, with about `rate` of the tasks passed."""
    model_id = f"trial_model_{number:02d}"
    document, _ = submission_like("kimi_k3", model_id=model_id, name=f"Trial Model {number:02d}", harness=harness)
    model = document["entry"]["model"]
    model.update(developer=f"Trial Lab {'ABCDE'[number % 5]}", access="open" if number % 2 else "closed", url=f"https://example.org/trial-model-{number:02d}")
    document["entry"]["submitter"] = {"name": f"Trial Lab {'ABCDE'[number % 5]}"}
    settings = {**MODEL_SETTINGS, "name": f"trial-model-{number:02d}"}
    larger = {**settings, "context_window": 2 * settings["context_window"]}
    # Every seventh model ran its last tasks under a larger context window.
    split = number % 7 == 0
    tasks, members = {}, {}
    for position, (task_id, reference) in enumerate(REFERENCE["tasks"].items()):
        record = record_of(task_id, reference["setting"], code_for(INDEX["cells"][task_id][0], rng.random() < rate))
        record["action_model_behavior"] = dict(larger if split and position >= 380 else settings)
        # Every ninth model had its developer instructions in the user message.
        record["developer_instruction_placement"] = "user" if number % 9 == 0 else "system"
        members[task_id] = fmt.canonical_json(record)
        tasks[task_id] = fmt.task_entry(record, reference["setting"], members[task_id])
        # Every fifth model ran its first tasks again after a scored result.
        tasks[task_id]["attempts"] = {"scored": 2 if number % 5 == 0 and position < 8 else 1, "skipped": 0}
    document["tasks"], document["summary"] = tasks, fmt.summary_of(tasks)
    document["run"]["action_model_behavior"] = (
        [{"tasks": 380, "settings": settings}, {"tasks": len(tasks) - 380, "settings": larger}] if split else [{"tasks": len(tasks), "settings": settings}]
    )
    document["run"]["developer_instruction_placement"] = "user" if number % 9 == 0 else "system"
    return document, members


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, required=True, help="the folder to write the files of the entries into")
    parser.add_argument("--entries", type=int, default=45, help="how many entries to write")
    parser.add_argument("--seed", type=int, default=1)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    rng = random.Random(args.seed)
    reference = check_submission.reference_for(RELEASE)
    plan = [(number, "bare") for number in range(1, args.entries - len(OTHER_HARNESS) + 1)]
    plan += [(number, harness) for number, harness in OTHER_HARNESS.items()]
    for number, harness in plan[: args.entries]:
        document, members = entry(number, harness, rng.uniform(0.12, 0.88), rng)
        entry_id = document["entry"]["id"]
        archive = args.out / f"{entry_id}{fmt.ARCHIVE_SUFFIX}"
        fmt.write_archive(str(archive), entry_id, members)
        data = archive.read_bytes()
        document["trajectories"] = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
        errors = fmt.check_submission(document, reference)
        assert not errors, (entry_id, errors[:3])
        (args.out / f"{entry_id}.json").write_bytes(fmt.canonical_json(document))
    size = sum(path.stat().st_size for path in args.out.iterdir())
    print(f"Wrote {min(args.entries, len(plan))} entries into {args.out}: {size / 1e6:.1f} MB.")


if __name__ == "__main__":
    main()
