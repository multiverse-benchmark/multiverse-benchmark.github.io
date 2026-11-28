#!/usr/bin/env python3
"""Read the files of a submission pull request, as data.

The pull request workflow (.github/workflows/submission-check.yml) runs with
the scripts of the base branch and must not run anything a pull request
brings. This script therefore takes only the content of the files the pull
request adds or changes, through the GitHub API, and only if every one of
them is a file of a submission: a score file,
submissions/<release>/<entry>.json, or the trajectory archive beside it,
submissions/<release>/<entry>.trajectories.tar.gz. A pull request that
touches a submission and anything else is refused, because a submission must
be reviewable as the files it adds. An archive changes only together with its
score file, which names it by sha256 and size.

It writes the files under --out at their repository paths, the paths of the
score files one per line to --list, and, when the pull request is refused,
the reason as Markdown to --report. The token is read from the environment
(GITHUB_TOKEN).

Usage:
  python3 scripts/read_pull_request.py --repository OWNER/NAME --number N --out DIR --list FILE --report FILE
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from check_submission import ARCHIVE_FILE, SCORE_FILE
from submission_format import MAX_ARCHIVE_BYTES, MAX_SCORE_FILE_BYTES

API = "https://api.github.com"
MAX_FILES = 20
TOO_LARGE = "is larger than the leaderboard accepts"


def open_api(path: str, token: str, accept: str, timeout: int):
    request = urllib.request.Request(API + path, headers={
        "Accept": accept,
        "Authorization": f"Bearer {token}",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "multiverse-leaderboard-check",
    })
    return urllib.request.urlopen(request, timeout=timeout)


def get(path: str, token: str, accept: str = "application/vnd.github+json") -> bytes:
    with open_api(path, token, accept, 60) as response:
        return response.read(MAX_SCORE_FILE_BYTES + 1)


def save(path: str, token: str, target: Path, limit: int) -> bool:
    """Stream the raw content of a file into `target`; False when it is larger than `limit` bytes."""
    target.parent.mkdir(parents=True, exist_ok=True)
    received = 0
    with open_api(path, token, "application/vnd.github.raw+json", 600) as response, target.open("wb") as stream:
        while chunk := response.read(1 << 20):
            received += len(chunk)
            if received > limit:
                break
            stream.write(chunk)
    if received > limit:
        target.unlink()
    return received <= limit


def entry_of(path: str) -> tuple[str, str] | None:
    """The release and entry that a file of a submission belongs to, or None for another file."""
    match = SCORE_FILE.fullmatch(path) or ARCHIVE_FILE.fullmatch(path)
    return (match["release"], match["entry"]) if match else None


def refusal(files: list[dict]) -> str | None:
    """Why the pull request is not a submission, or None when every file is a file of a submission."""
    if not files:
        return "The pull request changes no files."
    if len(files) > MAX_FILES:
        return f"The pull request changes more than {MAX_FILES} files."
    names = [str(item.get("filename")) for item in files]
    outside = [name for name in names if entry_of(name) is None]
    if outside:
        return (
            "A submission may only add or change score files (`submissions/<release>/<entry>.json`) and the trajectory "
            "archives beside them (`submissions/<release>/<entry>.trajectories.tar.gz`). "
            f"This pull request also changes {len(outside)} other file{'s' if len(outside) != 1 else ''}."
        )
    removed = [item for item in files if item.get("status") not in ("added", "modified")]
    if removed:
        return "A submission may add or change its files, not remove or rename them. To withdraw an entry, contact the maintainers."
    scored = {entry_of(name) for name in names if SCORE_FILE.fullmatch(name)}
    alone = [name for name in names if ARCHIVE_FILE.fullmatch(name) and entry_of(name) not in scored]
    if alone:
        return "A trajectory archive changes only together with its score file, which names it by sha256 and size. This pull request changes an archive without its score file."
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repository", required=True)
    parser.add_argument("--number", required=True, type=int)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--list", required=True, type=Path)
    parser.add_argument("--report", required=True, type=Path)
    args = parser.parse_args()
    token = os.environ["GITHUB_TOKEN"]
    repository = f"/repos/{args.repository}"
    paths: list[str] = []
    try:
        pull = json.loads(get(f"{repository}/pulls/{args.number}", token))
        files, page = [], 1
        while len(files) <= MAX_FILES:
            batch = json.loads(get(f"{repository}/pulls/{args.number}/files?per_page=100&page={page}", token))
            files += batch
            if len(batch) < 100:
                break
            page += 1
        reason = refusal(files)
        head = pull["head"]
        for name in [] if reason else [item["filename"] for item in files]:
            # The content at the head commit of the pull request, from the repository it comes from.
            source = f"/repos/{head['repo']['full_name']}/contents/{urllib.parse.quote(name)}?ref={head['sha']}"
            limit = MAX_SCORE_FILE_BYTES if SCORE_FILE.fullmatch(name) else MAX_ARCHIVE_BYTES
            if not save(source, token, args.out / name, limit):
                reason = f"`{name.replace('`', '')}` {TOO_LARGE} ({limit // (1024 * 1024)} MB)."
                break
            if SCORE_FILE.fullmatch(name):
                paths.append(name)
    except (urllib.error.URLError, OSError, ValueError, KeyError, TypeError) as error:
        reason = f"The files of the pull request could not be read ({type(error).__name__})."
    if reason:
        paths = []
    args.list.write_text("".join(f"{path}\n" for path in paths))
    if reason:
        args.report.write_text(f"## Leaderboard submission check\n\n**Not accepted.** {reason}\n")
        print(reason)
        sys.exit(1)
    print(f"Read {len(paths)} score file{'s' if len(paths) != 1 else ''} with the files beside them.")


if __name__ == "__main__":
    main()
