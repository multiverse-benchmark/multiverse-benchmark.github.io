#!/usr/bin/env python3
"""Check leaderboard submissions: the files under submissions/<release>/.

A submission is two files, written by `multiverse submit` of the code
repository and added by one pull request (submissions/README.md): the score
file <entry id>.json and, beside it, the trajectory archive
<entry id>.trajectories.tar.gz, which the score file names by sha256 and
size. This script decides whether a submission can go on the leaderboard:

  1. the score file is where its entry says: submissions/<release>/<entry id>.json;
  2. the format checks of scripts/submission_format.py pass against the
     reference of the release (submissions/reference/): the 400 validation
     tasks with their settings and applicable checks, the released task
     files, the run settings of the baselines, and the pass rule;
  3. the entry does not collide with a baseline or with another submission;
  4. the trajectory archive beside the score file is the file the score file
     names, the verifier votes in it give the verdicts of the score file, and
     every trajectory in it can be converted for the task explorer. Skipped
     with --no-archive.

The pull request workflow runs it on the files a pull request adds, read as
data from --candidates, with the scripts of the base branch. The site build
runs it on every committed submission without the archive, which the
deployment reads when it converts the trajectories.

Usage:
  python3 scripts/check_submission.py                       # all committed submissions, with their archives
  python3 scripts/check_submission.py --no-archive
  python3 scripts/check_submission.py --candidates DIR submissions/v1.1.0/<entry>.json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import tempfile
from pathlib import Path

import submission_format as fmt

ROOT = Path(__file__).resolve().parents[1]
SUBMISSIONS = ROOT / "submissions"
SCORE_FILE = re.compile(r"submissions/(?P<release>v\d+\.\d+\.\d+)/(?P<entry>[a-z0-9_]+-[a-z]+)\.json")
# The trajectory archive of an entry, beside its score file.
ARCHIVE_FILE = re.compile(r"submissions/(?P<release>v\d+\.\d+\.\d+)/(?P<entry>[a-z0-9_]+-[a-z]+)" + re.escape(fmt.ARCHIVE_SUFFIX))
BASELINES = {"v1.1.0": ROOT / "src" / "data" / "leaderboard.v1.1.0.json"}
# The submitter of the baselines and of every other entry the maintainers add themselves.
BASELINE_SUBMITTER = "MultiVerse maintainers"
SPLIT = "validation"


def reference_for(release: str) -> dict | None:
    path = SUBMISSIONS / "reference" / f"{release}.{SPLIT}.json"
    return json.loads(path.read_text()) if path.exists() else None


def baseline_models(release: str) -> dict[str, dict]:
    """The models of the release's baselines, each with the harnesses it has results under."""
    result_set = json.loads(BASELINES[release].read_text())["sets"][SPLIT]
    harnesses = [harness["id"] for harness in result_set["harnesses"]]
    return {model["id"]: {**model, "harnesses": harnesses} for model in result_set["models"]}


def committed_score_files(release: str | None = None) -> list[str]:
    """Paths of the committed score files, relative to the repository."""
    return sorted(
        path.relative_to(ROOT).as_posix()
        for path in SUBMISSIONS.glob("v*/*.json")
        if release is None or path.parent.name == release
    )


def read_score_file(path: Path) -> tuple[dict | None, list[str]]:
    try:
        data = path.read_bytes()
    except OSError:
        return None, ["the file cannot be read"]
    if len(data) > fmt.MAX_SCORE_FILE_BYTES:
        return None, [f"the file is larger than {fmt.MAX_SCORE_FILE_BYTES // 1024} KB"]
    try:
        document = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError):
        return None, ["the file is not JSON in UTF-8"]
    return (document, []) if isinstance(document, dict) else (None, ["the file is not a JSON object"])


def board_errors(document: dict, baselines: dict[str, dict], others: list[dict]) -> list[str]:
    """Reasons an entry cannot stand beside the baselines and the other submissions."""
    errors = []
    model, harness = document["entry"]["model"], document["entry"]["harness"]
    identity = lambda item: (item["name"], item["developer"], item["access"])
    same_name = lambda item: item["name"].casefold() == model["name"].casefold()
    baseline = baselines.get(model["id"])
    if baseline is not None:
        if identity(baseline) != identity(model):
            errors.append(f"entry.model.id {model['id']!r} is a baseline model, whose name, developer and access are {identity(baseline)}")
        # With a method of its submitter's own, the entry is a row of its own beside the baseline.
        if harness in baseline["harnesses"] and "method" not in document["entry"]:
            errors.append(f"{baseline['name']} under the {harness} harness is a baseline of the leaderboard already")
    elif any(same_name(item) for item in baselines.values()):
        errors.append(f"the model name {model['name']!r} is the name of a baseline model with another id")
    for other in others:
        other_model = other["entry"]["model"]
        if other_model["id"] == model["id"] and identity(other_model) != identity(model):
            errors.append(f"another submission gives {model['id']!r} the name, developer and access {identity(other_model)}")
        if other_model["id"] != model["id"] and same_name(other_model):
            errors.append(f"the model name {model['name']!r} is taken by the submission {other['entry']['id']}")
    # The row of an entry on the board is "<model id>_w_<method id>" with a method, so a model id that holds "_w_"
    # could name the row of another model with a method: one row is one model with one method.
    row = fmt.entry_model_id(document["entry"])
    pair = lambda entry: (entry["model"]["id"], (entry.get("method") or {}).get("id"))
    if document["entry"].get("method") and row in baselines:
        errors.append(f"the row {row!r} of this entry is the id of a baseline model")
    for other in others:
        if fmt.entry_model_id(other["entry"]) == row and pair(other["entry"]) != pair(document["entry"]):
            errors.append(f"the row {row!r} of this entry is the row of the submission {other['entry']['id']}, another model or method")
    return errors


def archive_problem(path: Path, size: int, sha256: str) -> str | None:
    """Why the file is not the archive a score file names, or None."""
    if not path.is_file():
        return "the trajectory archive is missing"
    if path.stat().st_size != size:
        return "the trajectory archive is not the file the score file names (its size differs)"
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1 << 20):
            digest.update(chunk)
    if digest.hexdigest() != sha256:
        return "the trajectory archive is not the file the score file names (its sha256 differs)"
    return None


def archive_file(release: str, entry: str, candidates: Path) -> Path:
    """Where to read the archive of an entry: among the files of a pull request, or else in this repository."""
    relative = fmt.archive_path(release, entry)
    return candidates / relative if (candidates / relative).is_file() else ROOT / relative


def check_file(relative: str, candidates: Path, *, archive: bool) -> tuple[dict | None, list[str]]:
    """Check one score file, and with `archive` the trajectory archive beside it.

    `relative` is the path of the score file in the repository. The files are read from
    `candidates`; an archive that is not there is the one this repository has, so that a pull
    request can correct a score file and leave the archive as it is.
    """
    match = SCORE_FILE.fullmatch(relative)
    if match is None:
        return None, ["a score file must be submissions/<release>/<entry id>.json"]
    reference = reference_for(match["release"])
    if reference is None or match["release"] not in BASELINES:
        return None, [f"the leaderboard takes no submissions for {match['release']}"]
    document, errors = read_score_file(candidates / relative)
    if document is None:
        return None, errors
    errors = fmt.check_submission(document, reference)
    if errors:
        return document, errors
    if document["entry"]["id"] != match["entry"]:
        return document, [f"the file must be named after its entry: {document['entry']['id']}.json"]
    others = []
    for path in committed_score_files(match["release"]):
        if path != relative:
            other, _ = read_score_file(ROOT / path)
            if other is not None and isinstance(other.get("entry"), dict) and isinstance(other["entry"].get("model"), dict):
                others.append(other)
    errors = board_errors(document, baseline_models(match["release"]), others)
    if errors or not archive:
        return document, errors
    trajectories = document["trajectories"]
    path = archive_file(match["release"], match["entry"], candidates)
    problem = archive_problem(path, trajectories["bytes"], trajectories["sha256"])
    if problem:
        return document, [f"{fmt.archive_path(match['release'], match['entry'])}: {problem}"]
    with path.open("rb") as stream:
        return document, archive_errors(document, stream, reference)


def archive_errors(document: dict, archive, reference: dict) -> list[str]:
    """Check an archive against its score file, and that the task explorer can show every trajectory in it.

    The deployment converts the archive of a merged entry into the run files of the task explorer
    (scripts/export_submission_runs.py). The same conversion runs here, into a folder that is
    thrown away, so that a trajectory it cannot convert is a problem of the pull request and not
    of a later deployment. Where the checkout has the page's task list, a record must also carry
    the canary of its own task.
    """
    # Imported here: both modules import this one.
    import export_runs
    import export_submission_runs

    canaries = export_runs.page_canaries() if (export_runs.DATA / "tasks.json").is_file() else None
    with tempfile.TemporaryDirectory() as folder:
        _, _, problems = export_submission_runs.convert_archive(document, archive, reference, canaries, Path(folder))
    return problems


def report_of(relative: str, document: dict | None, errors: list[str], archived: bool, replaces: dict | None = None) -> str:
    """The result of one file in Markdown. Text from the file stays inside code blocks.

    `replaces` is the score file that this repository has at the same path, when the checked file
    comes from a pull request: the entry is then on the leaderboard, and merging replaces it.
    """
    safe = lambda text: str(text).replace("`", "'")
    lines = [f"### `{safe(relative)}`", ""]
    if errors:
        lines += ["**Not accepted.**", "", "```text", *(safe(error) for error in errors), "```"]
        return "\n".join(lines) + "\n"
    entry, summary = document["entry"], document["summary"]
    attempts = fmt.attempt_totals(document["tasks"])
    rate = lambda cell: f"{100 * cell['passed'] / cell['scored']:.1f}"
    names = ("Average", *fmt.SETTINGS)
    lines += [
        "**All checks passed.**" if archived else "**The score file passed. The trajectory archive was not checked.**",
        "",
        "```text",
        f"model      {safe(entry['model']['name'])} ({safe(entry['model']['developer'])}, {entry['model']['access']})",
        *([f"method     {safe(entry['method']['name'])}" + (f" ({safe(entry['method']['url'])})" if "url" in entry["method"] else "")] if "method" in entry else []),
        f"harness    {entry['harness']}",
        f"submitter  {safe(entry['submitter']['name'])}",
        # A request that runs past the limit ends a case as skipped, so a longer limit lets a slow model finish.
        f"request limit  {', '.join(f'{limit} s' for limit in document['run']['model_call_timeout_seconds'])}",
        # The submitter's own count of repeated attempts. The newest result of a task is the one submitted.
        f"tasks run again after a scored result  {attempts['rerun_after_score']}",
        f"tasks retried after an infrastructure failure  {attempts['retried_after_skip']}",
        "```",
        "",
        "| " + " | ".join(names) + " |",
        "| " + " | ".join("---" for _ in names) + " |",
        "| " + " | ".join(f"{rate(summary[name])} ({summary[name]['passed']}/{summary[name]['scored']})" for name in names) + " |",
    ]
    if entry["submitter"]["name"].casefold() == BASELINE_SUBMITTER.casefold():
        lines += ["", f"The submitter is {BASELINE_SUBMITTER}, the name of the maintainers' own entries. Merge this only if the pull request comes from the maintainers."]
    if replaces is not None:
        owner = replaces.get("entry", {}).get("submitter", {}).get("name") if isinstance(replaces.get("entry"), dict) else None
        lines += ["", f"**This replaces an entry that is on the leaderboard** (`{safe(entry['id'])}`, submitted by `{safe(owner)}`). Merge it only if it is a correction from that entry's submitter."]
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("files", nargs="*", help="score files as paths in the repository; default: every committed one")
    parser.add_argument("--candidates", type=Path, default=ROOT, help="folder to read the named files from (default: this repository)")
    parser.add_argument("--no-archive", action="store_true", help="check the score files only, not the trajectory archives beside them")
    parser.add_argument("--report", type=Path, help="also write the result as Markdown to this file")
    args = parser.parse_args()
    files = args.files or committed_score_files()
    reports, failed = [], 0
    for relative in files:
        document, errors = check_file(relative, args.candidates, archive=not args.no_archive)
        failed += bool(errors)
        # A file of a pull request at a path this repository has stands for an entry that exists.
        existing = None
        if args.candidates.resolve() != ROOT.resolve() and (ROOT / relative).is_file():
            existing = read_score_file(ROOT / relative)[0] or {}
        reports.append(report_of(relative, document, errors, archived=not args.no_archive, replaces=existing))
        print(f"{'FAILED' if errors else 'ok':7s}{relative}")
        for error in errors:
            print(f"         - {error}")
    if not files:
        print("No submissions.")
    if args.report:
        heading = "## Leaderboard submission check\n\n" if files else ""
        args.report.write_text(heading + "\n".join(reports))
    if os.environ.get("GITHUB_STEP_SUMMARY") and reports:
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
            summary.write("## Leaderboard submission check\n\n" + "\n".join(reports))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
