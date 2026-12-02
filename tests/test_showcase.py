import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from slack_archiver.archive import ArchiveError
from slack_archiver.awards import calculate, load_rules, read_rules
from slack_archiver.presentation import write_presentation


class ShowcaseTests(unittest.TestCase):
    def setUp(self):
        self.rule = load_rules(None)["Buzzer Beater"]
        self.snapshot = {"manifest": {"timezone": "America/New_York",
                                    "effective_cutoff": "2026-12-01T02:51:00+00:00"},
                         "messages": [
            {"ts": "1796040000", "user": "A", "reactions": {"omegalul": 8}},
            {"ts": "1796040001", "user": "A", "reactions": {}},
            {"ts": "1796040002", "user": "B", "reactions": {"omegalul": 8, "zodiac_charlie": 4}},
            {"ts": "1796040003", "user": "C", "thread_ts": "1796040000",
             "reactions": {"omegalul": 100}},
            {"ts": "1796040004", "user": "D", "thread_ts": "1796040000",
             "shared_to_channel": True, "reactions": {"zodiac_charlie": 6}},
            {"ts": "1795953600", "user": "E", "reactions": {"omegalul": 200}},
            {"ts": "1796040005", "user": "F", "subtype": "channel_join"},
        ]}

        for row in self.snapshot["messages"]:
            row["text"] = ""

    def test_last_local_archive_day_totals_ties_and_channel_pool(self):
        result = calculate(self.snapshot, [self.rule])
        page = result["showcases"][self.rule.name]
        self.assertEqual(page["day"], "2026-11-30")
        self.assertEqual(page["messages"], 4)
        panels = page["panels"]
        self.assertEqual([(r["user"], r["score"]) for r in panels["Best performance"]], [("A", 8), ("B", 8)])
        self.assertEqual([r["user"] for r in panels["Worst performance"]], ["D"])
        self.assertEqual([r["user"] for r in panels["Best post"]], ["A", "B"])
        self.assertEqual([r["user"] for r in panels["Worst post"]], ["D"])
        self.assertEqual(result["awards"][self.rule.name], [])
        with TemporaryDirectory() as directory:
            root = Path(directory)
            write_presentation(root, root / "archive.json", self.snapshot, result, [self.rule])
            exported = json.loads((root / "awards.json").read_text())["awards"][0]
            self.assertEqual(len(exported["panels"]), 4)
            self.assertIsNone(exported["nominations"])
            self.assertEqual(len(exported["panels"][2]["rows"]), 2)
            self.assertIn("message", exported["panels"][2]["rows"][0])

    def test_empty_capture_day_does_not_fall_back_to_previous_day(self):
        self.snapshot["manifest"]["effective_cutoff"] = "2026-12-03T02:00:00+00:00"
        page = calculate(self.snapshot, [self.rule])["showcases"][self.rule.name]
        self.assertEqual(page["day"], "2026-12-02")
        self.assertEqual(page["messages"], 0)
        self.assertTrue(all(not rows for rows in page["panels"].values()))

    def test_reusable_config_with_specific_date_and_other_metric(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "rules.toml"
            path.write_text('[[awards]]\nname="Another page"\nscope="showcase"\n'
                            'metric="highlights"\nday="2026-11-29"\n'
                            '[[awards.panels]]\nname="Busy"\nscope="brother"\nmetric="messages"\n')
            rule = read_rules(path)["Another page"]
            page = calculate(self.snapshot, [rule])["showcases"][rule.name]
            self.assertEqual([r["user"] for r in page["panels"]["Busy"]], ["E"])
            for invalid in ('ranks=3\n', 'nominations=5\n'):
                path.write_text('[[awards]]\nname="Bad"\nscope="showcase"\n'
                                'metric="highlights"\n' + invalid +
                                '[[awards.panels]]\nname="Busy"\nscope="brother"\nmetric="messages"\n')
                with self.assertRaises(ArchiveError):
                    read_rules(path)
