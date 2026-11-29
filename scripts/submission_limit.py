#!/usr/bin/env python3
"""Close a submission pull request that comes too soon after another one.

A maintainer reviews every submission by hand, so the leaderboard takes at
most one submission pull request per GitHub account, and one per model and
method, in any seven days. The pull request workflow
(.github/workflows/submission-check.yml) runs this script when a pull request
that changes submissions/ is opened, reopened, or gets new commits. It closes
the pull request, with a comment, when

  1. its author is not a maintainer (an owner, member or collaborator of the
     repository), and
  2. an earlier pull request that changed submissions/ was opened less than
     seven days before it, and was opened by the same GitHub account, or has
     a score file with the same model (`entry.model.id`, or the page
     `entry.model.url`) and the same method (`entry.method.id`, or no method
     in both) as a score file of this one, whoever opened it. Only a score
     file whose entry the leaderboard would accept names a model.

An earlier pull request counts whether it is open, merged or closed, unless
this script closed it. One exception: when every earlier pull request that
counts is still open, comes from the same account, and has the files of an
entry of the new one, the new one replaces them, and they are closed instead;
`multiverse submit --publish` opens a new pull request for a correction. The
script marks the pull requests it closes with the label `submission-limit`.
A pull request that a maintainer reopens loses that label and gets the label
`submission-limit-override`: it is not closed again, also after new commits,
and it counts toward the limit. Only the author and the maintainers can
reopen a pull request, so a reopening by anyone but the author is a
maintainer's; a pull request this script closed and its author reopens is
closed again.

When the script closes the pull request, it writes `closed=true` to
$GITHUB_OUTPUT and the workflow skips the rest of the check. When GitHub
cannot be read, or anything else goes wrong, it closes nothing and the check
goes on. The token is read from the environment (GITHUB_TOKEN).

Usage:
  python3 scripts/submission_limit.py --repository OWNER/NAME --number N --action opened|reopened|synchronize --sender LOGIN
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

import submission_format as fmt
from check_submission import SCORE_FILE

API = "https://api.github.com"
WINDOW = timedelta(days=7)
LABEL = "submission-limit"
# A maintainer reopened the pull request: the limit does not apply to it again.
OVERRIDE = "submission-limit-override"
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
    # The entries whose score files it adds or changes.
    entries: set[str] = field(default_factory=set)


def when(stamp: str) -> datetime:
    return datetime.fromisoformat(stamp.replace("Z", "+00:00")).astimezone(timezone.utc)


def shown(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%d %H:%M UTC")


def page_key(url: str) -> str | None:
    """The model page without the scheme, a leading www., a trailing slash, the query or the fragment, in lowercase."""
    try:
        parts = urllib.parse.urlsplit(url.strip())
        host = (parts.hostname or "").lower().removeprefix("www.")
    except ValueError:
        return None
    return f"url:{host}{parts.path.rstrip('/').lower()}" if host else None


def models_of(score_file: bytes) -> dict[str, str]:
    """The model of a score file, by its identifier and by its page, each with the method of the entry, as keys.

    Two entries count as the same model only with the same method, or with no method in both.
    Nothing when the file cannot be read.
    """
    try:
        entry = json.loads(score_file)["entry"]
        # Only an entry the leaderboard would accept names a model, so a malformed or junk file blocks nobody.
        if fmt.check_entry(entry):
            return {}
        model, method = entry["model"], entry.get("method")
        suffix = f"|method:{method['id']}" if method else ""
        named = f" w/ method `{method['id']}`" if method else ""
        # Comments name the identifiers and the normalized page only: nothing of a file reaches them as it is written.
        models = {f"id:{model['id']}{suffix}": f"model identifier `{model['id']}`{named}"}
        if key := page_key(model["url"]):
            page = key.removeprefix("url:").replace("`", "").replace("\n", "").replace("\r", "")
            models[f"{key}{suffix}"] = f"model page `{page}`{named}"
        return models
    except Exception:  # noqa: BLE001 - any file that cannot be read names no model, whatever it holds
        return {}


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
    # A correction: the same account sends the files of the same entry again while the earlier pull request is open.
    if all(pull.open and same_account(pull, new) and pull.entries & new.entries for pull in found):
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
        "submission pull request per GitHub account, and one per model and method, in any seven days. This pull request was opened "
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


def reopened_comment() -> str:
    return (
        "## Leaderboard submission limit\n\n"
        "**Closed again.** The limit on submissions closed this pull request, and only a maintainer can reopen it. "
        "If it should be reviewed now, say why in a comment.\n"
    )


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
    entries: set[str] = set()
    for item in files:
        match = SCORE_FILE.fullmatch(str(item.get("filename")))
        if not match or item.get("status") == "removed":
            continue
        entries.add(match["entry"])
        # The file at the head commit, from the fork it comes from or, when that is gone, from this repository.
        for source in sources:
            try:
                content = github.raw(f"/repos/{source}/contents/{urllib.parse.quote(item['filename'])}?ref={head.get('sha')}", fmt.MAX_SCORE_FILE_BYTES)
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
        entries=entries,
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


def add_override(github: GitHub, repository: str, number: int) -> None:
    try:
        github.send("POST", f"/repos/{repository}/issues/{number}/labels", {"labels": [OVERRIDE]})
    except urllib.error.HTTPError as error:
        print(f"::warning::#{number} could not be labelled {OVERRIDE} (HTTP {error.code}); new commits may close it again.")


def apply(github: GitHub, repository: str, number: int, action: str, sender: str) -> bool:
    """Apply the limit to a pull request that was opened, reopened, or got new commits. True when it was closed."""
    data = github.get(f"/repos/{repository}/pulls/{number}")
    author = data["user"]["login"]
    labels = {str(label.get("name")) for label in data.get("labels") or []}
    if action == "reopened" and sender.lower() != author.lower():
        remove_label(github, repository, number)
        add_override(github, repository, number)
        print(f"#{number} was reopened by a maintainer ({sender}): the limit does not apply to it again, and it counts.")
        return False
    if action == "reopened" and LABEL in labels:
        # Its author cannot undo the limit: only a maintainer can reopen a pull request the limit closed.
        close(github, repository, number, reopened_comment())
        print(f"#{number} was closed by the limit and reopened by its author: closed again.")
        return True
    if OVERRIDE in labels:
        print(f"#{number} was reopened by a maintainer: the limit does not apply to it.")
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
    parser.add_argument("--action", required=True, choices=["opened", "reopened", "synchronize"])
    parser.add_argument("--sender", required=True)
    args = parser.parse_args()
    try:
        closed = apply(GitHub(os.environ["GITHUB_TOKEN"]), args.repository, args.number, args.action, args.sender)
    except Exception as error:  # noqa: BLE001 - the check goes on whatever stops the limit
        print(f"::warning::The submission limit was not applied ({type(error).__name__}: {error}).")
        return
    if closed and os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            output.write("closed=true\n")


if __name__ == "__main__":
    main()
