"""The made-up entries for previews with many entries (scripts/tests/make_trial_entries.py)."""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import check_submission
import make_trial_entries
import submission_format as fmt
from test_submissions import REFERENCE


class TrialEntriesTests(unittest.TestCase):
    def test_the_entries_pass_the_checks_of_a_submission_and_differ_as_the_script_says(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        out = Path(folder.name)
        with mock.patch.object(sys, "argv", ["make_trial_entries.py", "--out", str(out), "--entries", "12"]), mock.patch("builtins.print"):
            make_trial_entries.main()
        documents = {path.stem: json.loads(path.read_text()) for path in sorted(out.glob("*.json"))}
        self.assertEqual(len(documents), 12)
        for entry_id, document in documents.items():
            self.assertEqual(document["entry"]["id"], entry_id)
            self.assertEqual(fmt.check_submission(document, REFERENCE), [], entry_id)
            archive = out / f"{entry_id}{fmt.ARCHIVE_SUFFIX}"
            self.assertIsNone(check_submission.archive_problem(archive, document["trajectories"]["bytes"], document["trajectories"]["sha256"]))
        # One archive in full: its trajectories convert for the task explorer, like those of a real submission.
        first = next(iter(documents))
        with open(out / f"{first}{fmt.ARCHIVE_SUFFIX}", "rb") as archive:
            self.assertEqual(check_submission.archive_errors(documents[first], archive, REFERENCE), [])
        entries = [document["entry"] for document in documents.values()]
        self.assertEqual({entry["model"]["access"] for entry in entries}, {"open", "closed"})
        self.assertGreater(len({entry["harness"] for entry in entries}), 1, "a few entries are under another harness")
        self.assertEqual(len({entry["model"]["name"] for entry in entries if entry["harness"] == "bare"}), sum(entry["harness"] == "bare" for entry in entries))
        self.assertGreater(len({document["summary"]["Average"]["passed"] for document in documents.values()}), 6, "the scores differ")
        self.assertTrue(any(fmt.attempt_totals(document["tasks"])["rerun_after_score"] for document in documents.values()), "some were run again after a result")
        self.assertTrue(any(len(document["run"]["action_model_behavior"]) > 1 for document in documents.values()), "some ran under two context windows")


if __name__ == "__main__":
    unittest.main()
