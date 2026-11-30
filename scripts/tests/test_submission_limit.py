"""The limit of one submission pull request per GitHub account, and one per model, in any seven days."""
import json
import unittest
import urllib.error
import urllib.parse
from datetime import datetime, timedelta, timezone

import submission_limit as limit

REPOSITORY = "multiverse-benchmark/multiverse-benchmark.github.io"
START = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)


def stamp(days: float) -> str:
    return (START + timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")


class FakeGitHub:
    """Pull requests, their files and score files, and the writes the limit makes."""

    def __init__(self):
        self.pulls: dict[int, dict] = {}
        self.files: dict[int, list[dict]] = {}
        self.contents: dict[tuple[int, str], bytes] = {}
        self.writes: list[tuple[str, str, dict | None]] = []

    def add(self, number, author, days, model_id="trial_model", url="https://huggingface.co/trial/Trial-Model", state="open", merged=False, labels=(), association="NONE", files=None, method=None):
        self.pulls[number] = {
            "number": number, "user": {"login": author}, "created_at": stamp(days), "state": state,
            "merged_at": stamp(days + 1) if merged else None, "labels": [{"name": name} for name in labels],
            "author_association": association, "head": {"repo": {"full_name": f"{author}/fork"}, "sha": f"sha{number}"},
        }
        entry = f"{model_id}_w_{method}-bare" if method else f"{model_id}-bare"
        self.files[number] = files if files is not None else [
            {"filename": f"submissions/v1.1.0/{entry}.json", "status": "added"},
            {"filename": f"submissions/v1.1.0/{entry}.trajectories.tar.gz", "status": "added"},
        ]
        # An entry the leaderboard would accept: only such an entry names a model.
        document = {"entry": {
            "id": entry, "model": {"id": model_id, "name": model_id.replace("_", " ").title(), "developer": "Trial Lab", "access": "open", "url": url},
            **({"method": {"id": method, "name": method}} if method else {}),
            "harness": "bare", "submitter": {"name": author}, "submitted_on": "2026-12-01",
        }}
        self.contents[(number, f"submissions/v1.1.0/{entry}.json")] = json.dumps(document).encode()

    def get(self, path):
        parts = path.split("?")[0].split("/")
        if path.startswith(f"/repos/{REPOSITORY}/pulls?"):
            page = int(path.split("page=")[-1])
            ordered = sorted(self.pulls.values(), key=lambda pull: pull["created_at"], reverse=True)
            return ordered[(page - 1) * 100:page * 100]
        if parts[-1] == "files":
            page = int(path.split("page=")[-1])
            return self.files[int(parts[-2])][(page - 1) * 100:page * 100]
        return self.pulls[int(parts[-1])]

    def raw(self, path, limit_bytes):
        name = urllib.parse.unquote(path.split("/contents/")[1].split("?")[0])
        number = int(path.split("ref=sha")[1])
        if (number, name) not in self.contents:
            raise urllib.error.HTTPError(path, 404, "Not Found", None, None)
        return self.contents[(number, name)]

    def send(self, method, path, body=None):
        if method == "DELETE" and not any(label["name"] == limit.LABEL for label in self.pulls[int(path.split("/")[-3])]["labels"]):
            raise urllib.error.HTTPError(path, 404, "Not Found", None, None)
        self.writes.append((method, path, body))

    def closed(self) -> list[int]:
        return [int(path.split("/")[-1]) for method, path, body in self.writes if method == "PATCH" and body == {"state": "closed"}]



class LimitTest(unittest.TestCase):
    def run_limit(self, github, number, action="opened", sender=None):
        return limit.apply(github, REPOSITORY, number, action, sender or github.pulls[number]["user"]["login"])

    def test_first_submission_is_kept(self):
        github = FakeGitHub()
        github.add(5, "alice", 0)
        self.assertFalse(self.run_limit(github, 5))
        self.assertEqual(github.writes, [])

    def test_same_account_within_seven_days_is_closed(self):
        github = FakeGitHub()
        github.add(5, "alice", 0, state="closed", merged=True)
        github.add(6, "Alice", 3, model_id="other_model", url="https://example.org/other")
        self.assertTrue(self.run_limit(github, 6))
        self.assertEqual(github.closed(), [6])
        comment = next(body["body"] for method, path, body in github.writes if path.endswith("/comments"))
        self.assertIn("#5, opened on 2026-12-01 12:00 UTC, from the same account (alice)", comment)
        self.assertIn("accepted from **2026-12-08 12:00 UTC**", comment)
        self.assertIn(("POST", f"/repos/{REPOSITORY}/issues/6/labels", {"labels": [limit.LABEL]}), github.writes)

    def test_same_model_from_another_account_is_closed(self):
        github = FakeGitHub()
        github.add(5, "alice", 0, url="https://huggingface.co/trial/Trial-Model")
        github.add(6, "bob", 1, model_id="renamed_model", url="https://www.HuggingFace.co/trial/trial-model/")
        self.assertTrue(self.run_limit(github, 6))
        comment = next(body["body"] for method, path, body in github.writes if path.endswith("/comments"))
        self.assertIn("for the same model (model page `huggingface.co/trial/trial-model`)", comment)
        self.assertEqual(github.closed(), [6])

    def test_seven_days_later_is_kept(self):
        github = FakeGitHub()
        github.add(5, "alice", 0)
        github.add(6, "alice", 7)
        self.assertFalse(self.run_limit(github, 6))
        self.assertEqual(github.writes, [])

    def test_pull_request_closed_by_the_limit_does_not_count(self):
        github = FakeGitHub()
        github.add(5, "alice", 0)
        github.add(6, "alice", 2, state="closed", labels=[limit.LABEL])
        github.add(7, "alice", 8)
        self.assertFalse(self.run_limit(github, 7))

    def test_pull_request_closed_by_its_author_counts(self):
        github = FakeGitHub()
        github.add(5, "alice", 0, state="closed")
        github.add(6, "alice", 1)
        self.assertTrue(self.run_limit(github, 6))

    def test_correction_replaces_own_open_pull_request(self):
        github = FakeGitHub()
        github.add(5, "alice", 0)
        github.add(6, "alice", 1)
        self.assertFalse(self.run_limit(github, 6))
        self.assertEqual(github.closed(), [5])
        comment = next(body["body"] for method, path, body in github.writes if path.endswith("/5/comments"))
        self.assertIn("Replaced by #6", comment)

    def test_second_correction_replaces_the_first(self):
        github = FakeGitHub()
        github.add(5, "alice", 0, state="closed", labels=[limit.LABEL])  # replaced by #6
        github.add(6, "alice", 1)
        github.add(7, "alice", 2)
        self.assertFalse(self.run_limit(github, 7))
        self.assertEqual(github.closed(), [6])

    def test_no_replacement_after_a_merge(self):
        github = FakeGitHub()
        github.add(5, "alice", 0, state="closed", merged=True, labels=[limit.LABEL])
        github.add(6, "alice", 1)
        self.assertTrue(self.run_limit(github, 6))
        self.assertEqual(github.closed(), [6])

    def test_no_replacement_of_another_accounts_pull_request(self):
        github = FakeGitHub()
        github.add(5, "alice", 0)
        github.add(6, "bob", 1)
        self.assertTrue(self.run_limit(github, 6))
        self.assertEqual(github.closed(), [6])

    def test_maintainer_is_not_limited(self):
        github = FakeGitHub()
        github.add(5, "alice", 0)
        github.add(6, "maintainer", 1, association="OWNER")
        self.assertFalse(self.run_limit(github, 6))
        self.assertEqual(github.writes, [])

    def test_reopened_by_a_maintainer_is_kept_and_counts_again(self):
        github = FakeGitHub()
        github.add(5, "alice", 0)
        github.add(6, "alice", 1, labels=[limit.LABEL])
        self.assertFalse(self.run_limit(github, 6, action="reopened", sender="maintainer"))
        self.assertEqual(github.writes, [
            ("DELETE", f"/repos/{REPOSITORY}/issues/6/labels/{limit.LABEL}", None),
            ("POST", f"/repos/{REPOSITORY}/issues/6/labels", {"labels": [limit.OVERRIDE]}),
        ])

    def test_new_commits_are_limited_like_a_new_pull_request(self):
        github = FakeGitHub()
        github.add(5, "alice", 0, state="closed", merged=True)
        github.add(6, "alice", 1)
        self.assertTrue(self.run_limit(github, 6, action="synchronize"))

    def test_a_pull_request_a_maintainer_reopened_stays_open_after_new_commits(self):
        github = FakeGitHub()
        github.add(5, "alice", 0, state="closed", merged=True)
        github.add(6, "alice", 1, labels=[limit.OVERRIDE])
        self.assertFalse(self.run_limit(github, 6, action="synchronize"))
        self.assertEqual(github.writes, [])

    def test_another_entry_from_the_same_account_is_closed_not_a_replacement(self):
        github = FakeGitHub()
        github.add(5, "alice", 0)
        github.add(6, "alice", 1, model_id="other_model", url="https://example.org/other")
        self.assertTrue(self.run_limit(github, 6))
        self.assertEqual(github.closed(), [6])

    def test_a_malformed_score_file_neither_crashes_nor_names_a_model(self):
        github = FakeGitHub()
        github.add(5, "alice", 0)
        github.contents[(5, "submissions/v1.1.0/trial_model-bare.json")] = b'{"entry": {"model": "x"}}'
        github.add(6, "bob", 1)
        self.assertFalse(self.run_limit(github, 6))
        github.contents[(5, "submissions/v1.1.0/trial_model-bare.json")] = b"[" * 100000
        self.assertFalse(self.run_limit(github, 6))

    def test_a_comment_shows_no_text_of_an_earlier_file_as_it_is_written(self):
        github = FakeGitHub()
        github.add(5, "alice", 0, url="https://huggingface.co/trial/Trial-Model?note=**Approved**#[x](https://evil)")
        github.add(6, "bob", 1)
        self.assertTrue(self.run_limit(github, 6))
        comment = next(body["body"] for method, path, body in github.writes if path.endswith("/comments"))
        self.assertIn("model page `huggingface.co/trial/trial-model`", comment)
        self.assertNotIn("Approved", comment)
        self.assertNotIn("evil", comment)

    def test_a_page_with_a_line_break_is_no_entry_and_names_no_model(self):
        github = FakeGitHub()
        github.add(5, "alice", 0, url="https://huggingface.co/trial/Trial-Model#\n\n## Approved [x](https://evil)")
        github.add(6, "bob", 1)
        self.assertFalse(self.run_limit(github, 6))

    def test_reopened_by_its_author_is_limited_again(self):
        github = FakeGitHub()
        github.add(5, "alice", 0, state="closed", merged=True)
        github.add(6, "alice", 1, labels=[limit.LABEL])
        self.assertTrue(self.run_limit(github, 6, action="reopened"))
        self.assertEqual(github.closed(), [6])

    def test_pull_request_outside_submissions_is_ignored(self):
        github = FakeGitHub()
        github.add(5, "alice", 0, files=[{"filename": "README.md", "status": "modified"}])
        github.add(6, "alice", 1)
        self.assertFalse(self.run_limit(github, 6))

    def test_unreadable_score_file_still_counts_by_account(self):
        github = FakeGitHub()
        github.add(5, "alice", 0, state="closed", merged=True)
        github.contents.clear()
        github.add(6, "alice", 1, model_id="other_model")
        self.assertTrue(self.run_limit(github, 6))


    def test_the_same_model_with_another_method_is_kept(self):
        github = FakeGitHub()
        github.add(5, "alice", 0)
        github.add(6, "bob", 1, method="my_loop")
        github.add(7, "carol", 2, method="other_loop")
        self.assertFalse(self.run_limit(github, 6))
        self.assertFalse(self.run_limit(github, 7))

    def test_the_same_model_and_method_from_another_account_is_closed(self):
        github = FakeGitHub()
        github.add(5, "alice", 0, method="my_loop")
        github.add(6, "bob", 1, method="my_loop")
        self.assertTrue(self.run_limit(github, 6))
        comment = next(body["body"] for method, path, body in github.writes if path.endswith("/comments"))
        self.assertIn("w/ method `my_loop`", comment)


class PageKeyTest(unittest.TestCase):
    def test_same_page_written_differently(self):
        self.assertEqual(limit.page_key("https://www.Example.org/Model/?ref=x#top"), limit.page_key("http://example.org/model"))
        self.assertNotEqual(limit.page_key("https://example.org/model-a"), limit.page_key("https://example.org/model-b"))
        self.assertIsNone(limit.page_key("not a page"))


if __name__ == "__main__":
    unittest.main()
