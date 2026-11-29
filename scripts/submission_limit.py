#!/usr/bin/env python3
"""Close a submission pull request that comes too soon after another one.

A maintainer reviews every submission by hand, so the leaderboard takes at
most one submission pull request per GitHub account, and one per model, in
any seven days. The pull request workflow (.github/workflows/submission-check.yml)
runs this script when a pull request that changes submissions/ is opened or
reopened. It closes the pull request, with a comment, when

  1. its author is not a maintainer (an owner, member or collaborator of the
     repository), and
  2. an earlier pull request that changed submissions/ was opened less than
     seven days before it, and was opened by the same GitHub account, or has
     a score file with the same model identifier or the same model page as a
     score file of this one (`entry.model.id`, `entry.model.url`), whoever
     opened it.

An earlier pull request counts whether it is open, merged or closed, unless
this script closed it. One exception: when every earlier pull request that
counts is still open and comes from the same account, the new one replaces
them, and they are closed instead; `multiverse submit --publish` opens a new
pull request for a correction. The script marks the pull requests it closes
with the label `submission-limit`. A pull request that a maintainer reopens is
not closed again and loses the label, so it counts again. Only the author and
the maintainers can reopen a pull request, so a reopening by anyone but the
author is a maintainer's.

When the script closes the pull request, it writes `closed=true` to
$GITHUB_OUTPUT and the workflow skips the rest of the check. When GitHub
cannot be read, it closes nothing and the check goes on. The token is read
from the environment (GITHUB_TOKEN).

Usage:
  python3 scripts/submission_limit.py --repository OWNER/NAME --number N --action opened|reopened --sender LOGIN
"""
from __future__ import annotations

import argparse
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

from check_submission import SCORE_FILE
from submission_format import MAX_SCORE_FILE_BYTES

API = "https://api.github.com"
WINDOW = timedelta(days=7)
LABEL = "submission-limit"
MAINTAINERS = {"OWNER", "MEMBER", "COLLABORATOR"}
GUIDE = "https://github.com/google-deepmind/MultiVerse/blob/main/docs/leaderboard-submission.md#submission-rules"
# Pages of 100 pull requests read at most, and pages of 100 files of one pull request.
MAX_PULL_PAGES = 10
MAX_FILE_PAGES = 3
MAX_LIST_BYTES = 64 * 1024 * 1024


class GitHub:
    """The calls to the GitHub API, with the token of the workflow."""

    def __init__(self, token: str):
        self.token = token

    def request(self, method: str, path: str, body: dict | None = None, accept: str = "application/vnd.github+json", limit: int = MAX_LIST_BYTES) -> bytes:
        request = urllib.request.Request(API + path, method=method, data=None if body is None else json.dumps(body).encode(), headers={
            "Accept": accept,
            "Authorization": f"Bearer {self.token}",
            "Content-Type": "application/json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "multiverse-leaderboard-limit",
        })
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.read(limit + 1)

    def get(self, path: str):
        return json.loads(self.request("GET", path) or b"null")

    def raw(self, path: str, limit: int) -> bytes | None:
        """The raw content of a file, or None when it is larger than `limit` bytes."""
        content = self.request("GET", path, accept="application/vnd.github.raw+json", limit=limit)
        return None if len(content) > limit else content

    def send(self, method: str, path: str, body: dict | None = None) -> None:
        self.request(method, path, body)


@dataclass
class Pull:
    """A pull request that changed submissions/, as the limit sees it."""
    number: int
    author: str
    created: datetime
    open: bool
    limit_closed: bool = False
    # Each model of its score files, by a key ("id:..." or "url:...") to how a comment names it.
    models: dict[str, str] = field(default_factory=dict)


def when(stamp: str) -> datetime:
    return datetime.fromisoformat(stamp.replace("Z", "+00:00")).astimezone(timezone.utc)


def shown(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%d %H:%M UTC")


def page_key(url: str) -> str | None:
    """The model page without the scheme, a leading www., a trailing slash, the query or the fragment, in lowercase."""
    parts = urllib.parse.urlsplit(url.strip())
    host = (parts.hostname or "").lower().removeprefix("www.")
    return f"url:{host}{parts.path.rstrip('/').lower()}" if host else None


def models_of(score_file: bytes) -> dict[str, str]:
    """The model of a score file, by its identifier and by its page, each with the method of the entry, as keys.

    Two entries count as the same model only with the same method, or with no method in both.
    Nothing when the file cannot be read.
    """
    try:
        entry = json.loads(score_file)["entry"]
        model = entry["model"]
        method = entry.get("method") or {}
    except (ValueError, KeyError, TypeError, AttributeError):
        return {}
    method_id = str(method.get("id") or "").strip().lower() if isinstance(method, dict) else ""
    suffix = f"|method:{method_id}" if method_id else ""
    shown = f" w/ method `{method_id.replace('`', '')}`" if method_id else ""
    models = {}
    if isinstance(model.get("id"), str) and model["id"].strip():
        models[f"id:{model['id'].strip().lower()}{suffix}"] = f"model identifier `{model['id'].strip().replace('`', '')}`{shown}"
    if isinstance(model.get("url"), str) and (key := page_key(model["url"])):
        models[f"{key}{suffix}"] = f"model page {model['url'].strip()}{shown}"
    return models


def same_account(one: Pull, other: Pull) -> bool:
    return one.author.lower() == other.author.lower()


def counted(new: Pull, earlier: list[Pull]) -> list[Pull]:
    """The earlier pull requests that limit the new one."""
    return [
        pull for pull in earlier
        if pull.number < new.number and new.created - pull.created < WINDOW and not pull.limit_closed
        and (same_account(pull, new) or pull.models.keys() & new.models.keys())
    ]


def decide(new: Pull, earlier: list[Pull]) -> tuple[str, list[Pull]]:
    """'keep', 'replace' (close the returned pull requests) or 'close' (close the new one, because of the returned ones)."""
    found = counted(new, earlier)
    if not found:
        return "keep", []
    if all(pull.open and same_account(pull, new) for pull in found):
        return "replace", found
    return "close", found


def why(pull: Pull, new: Pull) -> str:
    reasons = []
    if same_account(pull, new):
        reasons.append(f"from the same account ({pull.author})")
    shared = [pull.models[key] for key in sorted(pull.models.keys() & new.models.keys())]
    if shared:
        reasons.append(f"for the same model ({', '.join(shared)})")
    return " and ".join(reasons)


def closing_comment(new: Pull, found: list[Pull]) -> str:
    lines = [
        "## Leaderboard submission limit",
        "",
        "**Closed automatically.** A maintainer reviews every submission by hand, so the leaderboard takes at most one "
        "submission pull request per GitHub account, and one per model, in any seven days. This pull request was opened "
        f"on {shown(new.created)}, less than seven days after:",
        "",
    ]
    lines += [f"- #{pull.number}, opened on {shown(pull.created)}, {why(pull, new)}" for pull in sorted(found, key=lambda pull: pull.number)]
    lines += [
        "",
        f"A new submission pull request is accepted from **{shown(max(pull.created for pull in found) + WINDOW)}**. "
        "This pull request does not count toward the limit.",
        "",
        f"The rule is described in the [submission guide]({GUIDE}). If this pull request should be reviewed now, for "
        "example because it corrects a mistake in an entry, say so in a comment here: a maintainer can reopen it.",
    ]
    return "\n".join(lines) + "\n"


def replaced_comment(new: Pull) -> str:
    return (
        "## Leaderboard submission limit\n\n"
        f"**Closed automatically.** Replaced by #{new.number}, a newer submission pull request from the same account.\n"
    )


def pull_of(github: GitHub, repository: str, data: dict) -> Pull | None:
    """The pull request, with the models of its score files; None when it changes nothing under submissions/."""
    files = []
    for page in range(1, MAX_FILE_PAGES + 1):
        batch = github.get(f"/repos/{repository}/pulls/{data['number']}/files?per_page=100&page={page}")
        files += batch
        if len(batch) < 100:
            break
    names = [str(item.get("filename")) for item in files]
    if not any(name.startswith("submissions/") for name in names):
        return None
    head = data.get("head") or {}
    sources = [repo["full_name"] for repo in (head.get("repo"), {"full_name": repository}) if repo]
    models: dict[str, str] = {}
    for item in files:
        if not SCORE_FILE.fullmatch(str(item.get("filename"))) or item.get("status") == "removed":
            continue
        # The file at the head commit, from the fork it comes from or, when that is gone, from this repository.
        for source in sources:
            try:
                content = github.raw(f"/repos/{source}/contents/{urllib.parse.quote(item['filename'])}?ref={head.get('sha')}", MAX_SCORE_FILE_BYTES)
            except urllib.error.HTTPError:
                continue
            models.update(models_of(content or b""))
            break
    state_closed = data.get("state") == "closed"
    labels = {str(label.get("name")) for label in data.get("labels") or []}
    return Pull(
        number=data["number"],
        author=data["user"]["login"],
        created=when(data["created_at"]),
        open=not state_closed,
        limit_closed=state_closed and not data.get("merged_at") and LABEL in labels,
        models=models,
    )


def earlier_pulls(github: GitHub, repository: str, new: Pull) -> list[Pull]:
    """The pull requests that changed submissions/ and were opened before the new one, in the seven days before it."""
    found = []
    for page in range(1, MAX_PULL_PAGES + 1):
        batch = github.get(f"/repos/{repository}/pulls?state=all&sort=created&direction=desc&per_page=100&page={page}")
        for data in batch:
            if new.created - when(data["created_at"]) >= WINDOW:
                return found
            if data["number"] < new.number and (pull := pull_of(github, repository, data)):
                found.append(pull)
        if len(batch) < 100:
            break
    return found


def close(github: GitHub, repository: str, number: int, comment: str) -> None:
    try:
        github.send("POST", f"/repos/{repository}/issues/{number}/labels", {"labels": [LABEL]})
    except urllib.error.HTTPError as error:
        print(f"::warning::#{number} could not be labelled {LABEL} (HTTP {error.code}), so it will count toward the limit.")
    github.send("POST", f"/repos/{repository}/issues/{number}/comments", {"body": comment})
    github.send("PATCH", f"/repos/{repository}/pulls/{number}", {"state": "closed"})


def remove_label(github: GitHub, repository: str, number: int) -> None:
    try:
        github.send("DELETE", f"/repos/{repository}/issues/{number}/labels/{LABEL}")
    except urllib.error.HTTPError as error:
        if error.code != 404:
            raise


def apply(github: GitHub, repository: str, number: int, action: str, sender: str) -> bool:
    """Apply the limit to a pull request that was opened or reopened. True when it was closed."""
    data = github.get(f"/repos/{repository}/pulls/{number}")
    author = data["user"]["login"]
    if action == "reopened":
        remove_label(github, repository, number)
        if sender.lower() != author.lower():
            print(f"#{number} was reopened by a maintainer ({sender}): the limit does not apply, and the pull request counts.")
            return False
    if data.get("author_association") in MAINTAINERS:
        print(f"#{number} is from a maintainer ({author}): the limit does not apply.")
        return False
    if data.get("state") != "open":
        print(f"#{number} is closed already.")
        return False
    new = pull_of(github, repository, data)
    if new is None:
        print(f"#{number} changes nothing under submissions/.")
        return False
    verdict, found = decide(new, earlier_pulls(github, repository, new))
    if verdict == "replace":
        for pull in found:
            close(github, repository, pull.number, replaced_comment(new))
        print(f"#{number} replaces {', '.join(f'#{pull.number}' for pull in found)}, now closed.")
        return False
    if verdict == "close":
        close(github, repository, number, closing_comment(new, found))
        print(f"#{number} is closed: it comes less than seven days after {', '.join(f'#{pull.number}' for pull in found)}.")
        return True
    print(f"#{number} is within the limit.")
    return False


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repository", required=True)
    parser.add_argument("--number", required=True, type=int)
    parser.add_argument("--action", required=True, choices=["opened", "reopened"])
    parser.add_argument("--sender", required=True)
    args = parser.parse_args()
    try:
        closed = apply(GitHub(os.environ["GITHUB_TOKEN"]), args.repository, args.number, args.action, args.sender)
    except (urllib.error.URLError, OSError, ValueError, KeyError, TypeError) as error:
        print(f"::warning::The submission limit was not applied: GitHub could not be read ({type(error).__name__}).")
        return
    if closed and os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            output.write("closed=true\n")


if __name__ == "__main__":
    main()
