"""Leaderboard submissions: the check of a score file and the board built from the score files."""
import hashlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import build_board
import check_submission
import export_submission_reference
import read_pull_request
import submission_format as fmt

ROOT = Path(__file__).resolve().parents[2]
REFERENCE = check_submission.reference_for("v1.1.0")
INDEX = json.loads((ROOT / "public" / "data" / "v1.1.0" / "runs" / "index.json").read_text())
BASELINES = json.loads((ROOT / "src" / "data" / "leaderboard.v1.1.0.json").read_text())["sets"]["validation"]
# The page about the model that the trial submissions give.
MODEL_URL = "https://example.org/trial-model"
# The settings of the action model that the trial submissions state.
MODEL_SETTINGS = {"name": "trial-model-001", "provider": "vllm", "transport": "vllm", "context_window": 262144, "max_tokens": 32768, "supports_sampling": True, "default_temperature": 1.0, "supports_thinking": True, "thinking_level": "HIGH", "vllm_profile": "local"}
# The shortest trajectory a run has: the check of an archive converts every trajectory for the task explorer.
MESSAGES = [
    {"type": "system", "data": {"content": "You are an assistant."}},
    {"type": "human", "data": {"content": "Please do the task."}},
    {"type": "ai", "data": {"content": "Done."}},
]
# The verifiers of the run index, in the order of a score file's checks.
MARK = {"p": fmt.PASS, "f": fmt.FAIL, "n": fmt.NOT_APPLICABLE}


def record_of(task_id: str, setting: str, code: str, votes: int = 3) -> dict:
    """A trajectory record whose votes give the verdicts of a run index code such as 'Pppnn'."""
    record = {
        "schema_version": 1, "task_id": task_id, "setting": setting, "sample_id": f"00001_{task_id}",
        "api_version": REFERENCE["api_version"], "user_simulator_model": REFERENCE["user_simulator_model"],
        "verifier_model": REFERENCE["verifier_model"], "trajectory": [dict(message) for message in MESSAGES], "termination_reason": "completed",
        "action_model_behavior": dict(MODEL_SETTINGS), "developer_instruction_placement": "system",
        "number_of_model_calls": 3, "number_of_tool_calls": 2, "number_of_turns": 1,
        "final_assertion_verdict": code[1] == "p", "verifier_dimension_status": {},
        "verifier_votes": [{"voter_id": n} for n in range(1, votes + 1)],
    }
    for verifier, mark in zip(fmt.VERIFIERS, code[2:]):
        record["verifier_dimension_status"][verifier] = "not_applicable" if mark == "n" else "scored"
        if mark != "n":
            record[f"verifier_{verifier}_verdict"] = mark == "p"
            record[f"verifier_{verifier}_majority_vote_verdict_representer"] = 1
            for vote in record["verifier_votes"]:
                vote[verifier] = {"output_text": f"Rationale from voter {vote['voter_id']}", "verdict": mark == "p"}
            record[f"verifier_{verifier}_output_text"] = record["verifier_votes"][0][verifier]["output_text"]
    return record


def submission_like(baseline: str, *, model_id="trial_model", name="Trial Model", harness="bare", votes=3) -> tuple[dict, dict[str, bytes]]:
    """A score file and its archive members with the task results of one baseline."""
    column = INDEX["models"].index(baseline)
    tasks, members = {}, {}
    for task_id, reference in REFERENCE["tasks"].items():
        record = record_of(task_id, reference["setting"], INDEX["cells"][task_id][column], votes)
        members[task_id] = fmt.canonical_json(record)
        tasks[task_id] = fmt.task_entry(record, reference["setting"], members[task_id])
        tasks[task_id]["attempts"] = {"scored": 1, "skipped": 0}
    document = {
        "format": fmt.FORMAT, "schema_version": fmt.SCHEMA_VERSION, "release": "v1.1.0", "split": "validation",
        "entry": {
            "id": fmt.entry_id_of(model_id, harness),
            "model": {"id": model_id, "name": name, "developer": "Trial Lab", "access": "open", "url": MODEL_URL},
            "harness": harness, "submitter": {"name": "Trial Lab"}, "submitted_on": "2026-11-28",
        },
        "run": {
            "api_version": REFERENCE["api_version"], "agent": "bare_harness_agent" if harness == "bare" else "end_user_harness_agent",
            "action_model": "trial_model", "user_simulator_model": REFERENCE["user_simulator_model"],
            "verifier_model": REFERENCE["verifier_model"], "number_of_verifier_votes": votes,
            "max_model_calls_allowed": REFERENCE["max_model_calls_allowed"],
            "model_call_timeout_seconds": [fmt.DEFAULT_MODEL_CALL_TIMEOUT_SECONDS],
            "action_model_behavior": [{"tasks": len(tasks), "settings": dict(MODEL_SETTINGS)}],
            "developer_instruction_placement": "system",
            "datasets": {setting: REFERENCE["datasets"][setting]["sha256"] for setting in fmt.SETTINGS},
            "completed_at": "2026-11-28T00:00:00Z",
        },
        "tasks": tasks, "summary": fmt.summary_of(tasks),
        "trajectories": {"sha256": "0" * 64, "bytes": 1},
    }
    return document, members


def archive_of(document: dict, members: dict[str, bytes], folder: Path) -> bytes:
    """Write the archive of the members where a submission has it under `folder`, and name it in the score file."""
    path = folder / fmt.archive_path(document["release"], document["entry"]["id"])
    path.parent.mkdir(parents=True, exist_ok=True)
    fmt.write_archive(str(path), document["entry"]["id"], members)
    data = path.read_bytes()
    document["trajectories"].update(sha256=hashlib.sha256(data).hexdigest(), bytes=len(data))
    return data


class ReferenceTests(unittest.TestCase):
    def test_committed_reference_matches_the_exported_tasks_and_the_baseline_runs(self):
        committed = json.loads(export_submission_reference.OUT.read_text())
        self.assertEqual(committed, export_submission_reference.build())
        self.assertEqual(len(committed["tasks"]), 400)
        self.assertEqual(committed["allowed_verifier_votes"], [1, 3])


class CheckFileTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.candidates = Path(folder.name)

    def put(self, document: dict, name: str | None = None) -> str:
        relative = f"submissions/v1.1.0/{name or document['entry']['id']}.json"
        target = self.candidates / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(document))
        return relative

    def errors(self, document: dict, name: str | None = None, **options) -> list[str]:
        return check_submission.check_file(self.put(document, name), self.candidates, archive=False, **options)[1]

    def test_a_complete_score_file_passes(self):
        document, _ = submission_like("kimi_k3")
        self.assertEqual(self.errors(document), [])

    def test_the_file_is_named_after_its_entry(self):
        document, _ = submission_like("kimi_k3")
        self.assertIn("named after its entry", self.errors(document, "other_model-bare")[0])

    def test_a_path_outside_the_release_folders_is_refused(self):
        _, errors = check_submission.check_file("submissions/reference/x.json", self.candidates, archive=False)
        self.assertIn("submissions/<release>/<entry id>.json", errors[0])
        _, errors = check_submission.check_file("submissions/v9.9.9/trial_model-bare.json", self.candidates, archive=False)
        self.assertIn("takes no submissions", errors[0])

    def test_a_baseline_cannot_be_submitted_again(self):
        baseline = BASELINES["models"][0]
        document, _ = submission_like("kimi_k3", model_id=baseline["id"], name=baseline["name"])
        document["entry"]["model"].update(developer=baseline["developer"], access=baseline["access"])
        self.assertIn("is a baseline of the leaderboard already", " ".join(self.errors(document)))

    def test_a_baseline_model_keeps_its_identity_under_another_harness(self):
        baseline = BASELINES["models"][0]
        document, _ = submission_like("kimi_k3", model_id=baseline["id"], name=baseline["name"], harness="hermes")
        self.assertIn("is a baseline model", " ".join(self.errors(document)))
        document["entry"]["model"].update(developer=baseline["developer"], access=baseline["access"])
        self.assertEqual(self.errors(document), [])

    def test_a_new_model_cannot_take_the_name_of_a_baseline(self):
        document, _ = submission_like("kimi_k3", name=BASELINES["models"][0]["name"].upper())
        self.assertIn("is the name of a baseline model", self.errors(document)[0])

    def test_a_failed_check_cannot_be_reported_as_not_applicable(self):
        document, _ = submission_like("kimi_k3")
        task_id = next(task_id for task_id, task in REFERENCE["tasks"].items() if "instruction" in task["checks"])
        document["tasks"][task_id]["checks"]["instruction"] = fmt.NOT_APPLICABLE
        document["tasks"][task_id]["passed"] = fmt.case_passed(document["tasks"][task_id]["checks"])
        document["summary"] = fmt.summary_of(document["tasks"])
        self.assertIn("the checks with a verdict are", " ".join(self.errors(document)))

    def test_an_oversized_or_malformed_file_is_refused(self):
        relative = "submissions/v1.1.0/trial_model-bare.json"
        target = self.candidates / relative
        target.parent.mkdir(parents=True)
        target.write_text("[1, 2]")
        self.assertEqual(check_submission.check_file(relative, self.candidates, archive=False)[1], ["the file is not a JSON object"])
        target.write_bytes(b" " * (fmt.MAX_SCORE_FILE_BYTES + 1))
        self.assertIn("larger than", check_submission.check_file(relative, self.candidates, archive=False)[1][0])

    def test_the_archive_beside_the_score_file_is_compared_with_it(self):
        document, members = submission_like("kimi_k3")
        data = archive_of(document, members, self.candidates)
        relative = self.put(document)
        archive = self.candidates / fmt.archive_path("v1.1.0", document["entry"]["id"])
        check = lambda: check_submission.check_file(relative, self.candidates, archive=True)[1]
        self.assertEqual(check(), [])
        archive.write_bytes(data + b"x")
        self.assertIn("trial_model-bare.trajectories.tar.gz: the trajectory archive is not the file the score file names (its size differs)", check()[0])
        archive.write_bytes(data[:-1] + bytes([data[-1] ^ 1]))
        self.assertIn("its sha256 differs", check()[0])
        archive.unlink()
        self.assertIn("the trajectory archive is missing", check()[0])
        # The score file alone is still checked without its archive.
        self.assertEqual(check_submission.check_file(relative, self.candidates, archive=False)[1], [])

    def test_a_pull_request_that_changes_only_a_score_file_is_checked_against_the_archive_of_the_repository(self):
        document, members = submission_like("kimi_k3")
        repository = self.candidates / "repository"
        archive_of(document, members, repository)
        relative = self.put(document)
        # A repository that holds this archive and no other submission, whatever this checkout holds.
        with mock.patch.object(check_submission, "ROOT", repository), mock.patch.object(check_submission, "committed_score_files", return_value=[]):
            self.assertEqual(check_submission.check_file(relative, self.candidates, archive=True)[1], [])
        self.assertIn("the trajectory archive is missing", check_submission.check_file(relative, self.candidates, archive=True)[1][0])

    def test_votes_in_the_archive_must_give_the_verdicts_of_the_score_file(self):
        document, members = submission_like("kimi_k3")
        failed = next(task_id for task_id, task in document["tasks"].items() if not task["passed"])
        # The score file claims a pass for a task whose archived votes fail it.
        document["tasks"][failed]["checks"] = {check: (fmt.PASS if verdict != fmt.NOT_APPLICABLE else verdict) for check, verdict in document["tasks"][failed]["checks"].items()}
        document["tasks"][failed]["passed"] = True
        document["summary"] = fmt.summary_of(document["tasks"])
        archive_of(document, members, self.candidates)
        relative = self.put(document)
        errors = check_submission.check_file(relative, self.candidates, archive=True)[1]
        self.assertEqual(len(errors), 1)
        self.assertIn("the score file disagrees with the trajectory on", errors[0])

    def test_every_archived_task_must_have_the_vote_count_declared_by_the_run(self):
        document, members = submission_like("kimi_k3", votes=1)
        archive_of(document, members, self.candidates)
        relative = self.put(document)
        self.assertEqual(check_submission.check_file(relative, self.candidates, archive=True)[1], [])

        task_id = next(iter(members))
        record = json.loads(members[task_id])
        ballot, = record["verifier_votes"]
        record["verifier_votes"].extend([{**ballot, "voter_id": n} for n in (2, 3)])
        members[task_id] = fmt.canonical_json(record)
        document["tasks"][task_id]["trajectory_sha256"] = fmt.sha256_hex(members[task_id])
        archive_of(document, members, self.candidates)
        relative = self.put(document)
        errors = check_submission.check_file(relative, self.candidates, archive=True)[1]
        self.assertEqual(len(errors), 1)
        self.assertIn(task_id, errors[0])
        self.assertIn("the run declares 1", errors[0])

    def test_rehashed_ballots_are_checked_before_their_evidence_is_published(self):
        document, members = submission_like("kimi_k3")
        st_tasks = iter(task for task in members if REFERENCE["tasks"][task]["setting"] == "ST")
        bad = {}
        missing = object()
        vote = ("verifier_votes", 1)
        ballot = (*vote, "dblevel")
        representer = ("verifier_dblevel_majority_vote_verdict_representer",)
        for path, replacement, diagnostic in [
            (vote, {"pass": 2, "dblevel": {"verdict": True, "output_text": "Rationale"}}, "must contain voter_id"),
            ((*vote, "voter_id"), 1, "must have voter_id 2"),
            (ballot, {"verdict": True, "result": "Rationale"}, "must contain verdict and output_text"),
            ((*ballot, "output_text"), " ", "has no output_text"),
            (representer, missing, "must name the first voter"),
            (representer, 2, "must name the first voter"),
            (("verifier_dblevel_output_text",), "Different text", "differs from its representative"),
            (("verifier_instruction_output_text",), "Unused text", "does not apply but has verifier evidence"),
            (("verifier_instruction_majority_vote_verdict_representer",), 1, "does not apply but has verifier evidence"),
        ]:
            task = next(st_tasks)
            record = json.loads(members[task])
            owner = record
            for key in path[:-1]:
                owner = owner[key]
            if replacement is missing:
                del owner[path[-1]]
            else:
                owner[path[-1]] = replacement
            members[task] = fmt.canonical_json(record)
            document["tasks"][task]["trajectory_sha256"] = fmt.sha256_hex(members[task])
            bad[task] = diagnostic

        data = archive_of(document, members, self.candidates)
        self.assertEqual(fmt.check_submission(document, REFERENCE), [])
        published = set()
        errors = fmt.check_archive(document, io.BytesIO(data), REFERENCE, on_member=lambda task, _: published.add(task))
        self.assertEqual(len(errors), len(bad))
        for task, diagnostic in bad.items():
            self.assertTrue(any(task in error and diagnostic in error for error in errors))
        self.assertEqual(published, set(members) - bad.keys())

    def test_the_report_points_out_an_entry_under_the_maintainers_name(self):
        document, _ = submission_like("kimi_k3")
        relative = "submissions/v1.1.0/trial_model-bare.json"
        note = "Merge this only if the pull request comes from the maintainers."
        self.assertNotIn(note, check_submission.report_of(relative, document, [], archived=True))
        document["entry"]["submitter"]["name"] = check_submission.BASELINE_SUBMITTER.swapcase()
        self.assertIn(note, check_submission.report_of(relative, document, [], archived=True))

    def test_the_report_says_when_a_pull_request_replaces_an_entry_of_the_leaderboard(self):
        document, _ = submission_like("kimi_k3")
        relative = "submissions/v1.1.0/trial_model-bare.json"
        note = "This replaces an entry that is on the leaderboard"
        self.assertNotIn(note, check_submission.report_of(relative, document, [], archived=True))
        existing = {"entry": {"submitter": {"name": "Another `Lab`"}}}
        report = check_submission.report_of(relative, document, [], archived=True, replaces=existing)
        self.assertIn(f"**{note}** (`trial_model-bare`, submitted by `Another 'Lab'`)", report)
        self.assertIn("Merge it only if it is a correction from that entry's submitter.", report)
        # A committed file that cannot be read still counts as an entry that is replaced.
        self.assertIn(note, check_submission.report_of(relative, document, [], archived=True, replaces={}))

    def test_the_report_keeps_submitted_text_inside_code_blocks(self):
        document, _ = submission_like("kimi_k3", name="Trial `@someone` Model")
        report = check_submission.report_of("submissions/v1.1.0/trial_model-bare.json", document, [], archived=True)
        self.assertIn("All checks passed", report)
        self.assertNotIn("`@someone`", report)
        self.assertIn("50.5 (202/400)", report)
        self.assertIn("request limit  240 s", report)
        self.assertIn("tasks run again after a scored result  0", report)
        self.assertIn("tasks retried after an infrastructure failure  0", report)
        failed = check_submission.report_of("submissions/v1.1.0/trial_model-bare.json", document, ["a `problem`"], archived=True)
        self.assertIn("Not accepted", failed)
        self.assertIn("a 'problem'", failed)


class BoardTests(unittest.TestCase):
    def test_without_submissions_the_board_is_the_baselines(self):
        board = build_board.build([])
        build_board.validate(board, [])
        self.assertEqual(board.pop("entries"), {})
        self.assertEqual(board.pop("baselineSubmitter"), "MultiVerse maintainers")
        details = board.pop("runDetails")
        self.assertEqual(sorted(details), sorted(model["id"] for model in BASELINES["models"]))
        for harnesses in details.values():
            self.assertEqual(list(harnesses), ["bare"])
            self.assertEqual(harnesses["bare"]["tasks"], 400)
            self.assertEqual(harnesses["bare"]["verifierVotes"], 3)
            self.assertEqual(sum(group["tasks"] for group in harnesses["bare"]["modelSettings"]), 400)
        self.assertEqual(board, BASELINES)

    def test_a_note_of_the_maintainers_goes_into_the_run_details_of_its_entry(self):
        document, _ = submission_like("kimi_k3")
        larger = {**MODEL_SETTINGS, "context_window": 1048576}
        document["run"]["action_model_behavior"] = [{"tasks": 388, "settings": dict(MODEL_SETTINGS)}, {"tasks": 12, "settings": larger}]
        submissions = [("submissions/v1.1.0/trial_model-bare.json", document)]
        note = {"note": "12 tasks reached the limit of the server and were run with a larger window.", "explains": ["rerun_after_score", "action_model_behavior"], "context_window": 1048576}
        details = build_board.build(submissions, {"trial_model-bare": note, "withdrawn_model-bare": note})["runDetails"]["trial_model"]["bare"]
        self.assertEqual((details["maintainersNote"], details["explained"], details["statedContextWindow"]), (note["note"], note["explains"], 1048576))
        # Without a note the run details hold none of it, whatever notes this checkout has.
        plain = build_board.build(submissions, {})["runDetails"]["trial_model"]["bare"]
        self.assertFalse({"maintainersNote", "explained", "statedContextWindow"} & set(plain))
        for wrong, message in (
            ({**note, "context_window": 524288}, "no task of trial_model-bare ran under a context window of 524288"),
            ({**note, "explains": ["anything"]}, "explains an unknown reason"),
            ({**note, "note": ""}, "is one sentence or two"),
            ({**note, "hides": True}, "has unknown keys"),
        ):
            with self.assertRaises(AssertionError) as refused:
                build_board.build(submissions, {"trial_model-bare": wrong})
            self.assertIn(message, str(refused.exception))

    def test_the_committed_notes_are_about_committed_entries_and_pass_their_checks(self):
        submissions = build_board.read_submissions()
        notes = build_board.committed_notes()
        self.assertLessEqual(set(notes), {document["entry"]["id"] for _, document in submissions})
        self.assertEqual(set(build_board.maintainers_notes(submissions)), set(notes))

    def test_every_baseline_model_of_every_result_set_has_a_page_to_link_to(self):
        links = json.loads(build_board.MODEL_LINKS.read_text())["models"]
        release = json.loads(build_board.BASELINES.read_text())["sets"]
        models = {model["id"] for result_set in release.values() for model in result_set["models"]}
        models |= {model["id"] for model in json.loads(build_board.PAPER.read_text())["models"]}
        self.assertEqual(sorted(links), sorted(models))
        for model, url in links.items():
            self.assertRegex(url, r"^https://[^\s/]+/\S+$", model)

    def test_a_score_file_without_the_page_of_its_model_is_refused(self):
        document, _ = submission_like("kimi_k3")
        document["entry"]["model"]["url"] = "http://example.org/trial-model"
        self.assertIn("entry.model.url must be the https address of a page about the model", " ".join(fmt.check_submission(document, REFERENCE)))
        del document["entry"]["model"]["url"]
        self.assertIn("entry.model lacks url", " ".join(fmt.check_submission(document, REFERENCE)))

    def test_an_entry_gets_the_cells_its_task_results_give_among_the_baselines(self):
        document, _ = submission_like("kimi_k3", votes=1)
        submissions = [("submissions/v1.1.0/trial_model-bare.json", document)]
        board = build_board.build(submissions)
        build_board.validate(board, submissions)
        self.assertEqual(len(board["models"]), 13)
        self.assertEqual([harness["id"] for harness in board["harnesses"]], ["bare"])
        for setting in build_board.SETTING_IDS:
            # The same task results as the baseline: the same rate, counts, interval and rank.
            self.assertEqual(board["results"][setting]["trial_model"]["bare"], board["results"][setting]["kimi_k3"]["bare"], setting)
        order = [model["id"] for model in board["models"]]
        self.assertEqual(order.index("trial_model"), order.index("kimi_k3") + 1)
        # The name of the model links to the page its score file gives.
        self.assertEqual(board["models"][order.index("trial_model")]["url"], MODEL_URL)
        self.assertEqual(board["entries"]["trial_model"]["bare"]["submitter"], "Trial Lab")
        self.assertEqual(board["entries"]["trial_model"]["bare"]["rerunTasks"], 0)
        self.assertEqual(board["runDetails"]["trial_model"]["bare"], {
            "tasks": 400,
            "verifierVotes": 1,
            "modelSettings": [{"tasks": 400, "settings": MODEL_SETTINGS}],
            "instructionPlacement": "system",
            "modelCallLimit": 320,
            "requestLimitsSeconds": [240],
            "completedOn": "2026-11-28",
            "rerunTasks": 0,
            "retriedTasks": 0,
        })
        # A model below the tie moves down by one place.
        self.assertEqual(board["results"]["Average"]["glm_5_3"]["bare"]["rank"], BASELINES["results"]["Average"]["glm_5_3"]["bare"]["rank"] + 1)

    def test_an_entry_states_how_many_tasks_were_run_again_after_a_scored_result(self):
        document, _ = submission_like("kimi_k3")
        first, second, third = sorted(document["tasks"])[:3]
        document["tasks"][first]["attempts"] = {"scored": 2, "skipped": 0}
        document["tasks"][second]["attempts"] = {"scored": 3, "skipped": 1}
        # A retry after an infrastructure failure is not a re-run of a scored task.
        document["tasks"][third]["attempts"] = {"scored": 1, "skipped": 4}
        submissions = [("submissions/v1.1.0/trial_model-bare.json", document)]
        board = build_board.build(submissions)
        build_board.validate(board, submissions)
        self.assertEqual(board["entries"]["trial_model"]["bare"]["rerunTasks"], 2)
        report = check_submission.report_of("submissions/v1.1.0/trial_model-bare.json", document, [], archived=True)
        self.assertIn("tasks run again after a scored result  2", report)
        self.assertIn("tasks retried after an infrastructure failure  2", report)

    def test_an_entry_under_another_harness_adds_that_harness_for_its_model_only(self):
        baseline = BASELINES["models"][0]
        document, _ = submission_like("kimi_k3", model_id=baseline["id"], name=baseline["name"], harness="hermes")
        document["entry"]["model"].update(developer=baseline["developer"], access=baseline["access"])
        submissions = [("submissions/v1.1.0/x-hermes.json", document)]
        board = build_board.build(submissions)
        build_board.validate(board, submissions)
        self.assertEqual([harness["id"] for harness in board["harnesses"]], ["bare", "hermes"])
        self.assertEqual(len(board["models"]), 12)
        self.assertEqual(sorted(board["results"]["Average"][baseline["id"]]), ["bare", "hermes"])
        self.assertEqual(board["results"]["Average"][baseline["id"]]["hermes"]["rank"], 1)
        self.assertEqual(sum("hermes" in cells for cells in board["results"]["Average"].values()), 1)
        self.assertIn("harness and task", board["metric"])
        self.assertEqual(board["results"]["Average"][baseline["id"]]["bare"], BASELINES["results"]["Average"][baseline["id"]]["bare"])


class PullRequestTests(unittest.TestCase):
    def test_only_added_or_changed_score_files_make_a_submission(self):
        score = {"filename": "submissions/v1.1.0/trial_model-bare.json", "status": "added"}
        self.assertIsNone(read_pull_request.refusal([score]))
        self.assertIsNone(read_pull_request.refusal([{**score, "status": "modified"}]))
        self.assertIn("changes no files", read_pull_request.refusal([]))
        self.assertIn("also changes 1 other file", read_pull_request.refusal([score, {"filename": "scripts/check_submission.py", "status": "modified"}]))
        self.assertIn("also changes 1 other file", read_pull_request.refusal([{"filename": "submissions/v1.1.0/../x.json", "status": "added"}]))
        self.assertIn("not remove or rename", read_pull_request.refusal([{**score, "status": "removed"}]))
        self.assertIn("more than", read_pull_request.refusal([score] * (read_pull_request.MAX_FILES + 1)))
        # The trajectory archive beside a score file belongs to the submission; alone, or as any other file, it does not.
        archive = {"filename": "submissions/v1.1.0/trial_model-bare.trajectories.tar.gz", "status": "added"}
        self.assertIsNone(read_pull_request.refusal([score, archive]))
        self.assertIsNone(read_pull_request.refusal([archive, {**score, "status": "modified"}]))
        self.assertIn("without its score file", read_pull_request.refusal([archive]))
        self.assertIn("without its score file", read_pull_request.refusal([score, {**archive, "filename": "submissions/v1.1.0/other_model-bare.trajectories.tar.gz"}]))
        self.assertIn("not remove or rename", read_pull_request.refusal([score, {**archive, "status": "removed"}]))
        self.assertIn("also changes 1 other file", read_pull_request.refusal([score, {"filename": "submissions/v1.1.0/trial_model-bare.tar.gz", "status": "added"}]))

    def test_the_files_of_a_pull_request_are_saved_as_data_up_to_their_limits(self):
        class Stream(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *_):
                return False

        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        target = Path(folder.name) / "submissions" / "v1.1.0" / "trial_model-bare.trajectories.tar.gz"
        with mock.patch.object(read_pull_request.urllib.request, "urlopen", return_value=Stream(b"x" * 100)) as opened:
            self.assertTrue(read_pull_request.save("/repos/a/b/contents/x?ref=1", "token", target, 100))
        self.assertEqual(target.read_bytes(), b"x" * 100)
        request = opened.call_args.args[0]
        self.assertEqual(request.get_header("Accept"), "application/vnd.github.raw+json")
        self.assertEqual(request.full_url, "https://api.github.com/repos/a/b/contents/x?ref=1")
        with mock.patch.object(read_pull_request.urllib.request, "urlopen", return_value=Stream(b"x" * 101)):
            self.assertFalse(read_pull_request.save("/repos/a/b/contents/x?ref=1", "token", target, 100))
        self.assertFalse(target.exists())


if __name__ == "__main__":
    unittest.main()
