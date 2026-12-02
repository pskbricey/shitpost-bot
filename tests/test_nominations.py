import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from slack_archiver.archive import ArchiveError
from slack_archiver.awards import Rule, calculate, read_rules
from slack_archiver.presentation import write_presentation


class NominationTests(unittest.TestCase):
    def setUp(self):
        self.snapshot = {"messages": [
            {"ts": str(i), "user": f"U{i}", "text": f"Post {i}",
             "reactions": {"omegalul": count}}
            for i, count in enumerate([10, 7, 7, 2], 1)
        ] + [{"ts": "5", "user": "U5", "thread_ts": "1",
              "text": "Thread only", "reactions": {"omegalul": 100}}]}

    def test_nominees_are_entry_count_independent_of_podium_and_exclude_thread_only(self):
        for scope in ("brother", "message"):
            with self.subTest(scope=scope):
                rule = Rule("Test", scope, "total_reactions", nominations=2)
                result = calculate(self.snapshot, [rule])
                self.assertEqual([r["user"] for r in result["awards"]["Test"]], ["U1"])
                self.assertEqual([r["user"] for r in result["nominations"]["Test"]], ["U1", "U2"])

    def test_ascending_and_minimum_messages(self):
        rule = Rule("Low", "message", "total_reactions", order="asc", nominations=3)
        result = calculate(self.snapshot, [rule])
        self.assertEqual([r["user"] for r in result["nominations"]["Low"]], ["U4", "U2", "U3"])
        rule = Rule("Filtered", "brother", "total_reactions", min_messages=2, nominations=5)
        self.assertEqual(calculate(self.snapshot, [rule])["nominations"]["Filtered"], [])

    def test_reply_and_manual_selection(self):
        reply = Rule("Reply", "reply", "total_reactions", nominations=5)
        manual = Rule("Manual", "message", "manual", nominations=2, post_ids=("4", "1", "2"))
        result = calculate(self.snapshot, [reply, manual])
        self.assertEqual([r["ts"] for r in result["nominations"]["Reply"]], ["5"])
        self.assertEqual([r["ts"] for r in result["nominations"]["Manual"]], ["4", "1"])
        self.assertEqual(len(result["awards"]["Manual"]), 1)

    def test_manual_nominees_and_podium_have_independent_limits(self):
        rule = Rule("Picks", "message", "manual", nominations=4, ranks=3,
                    post_ids=("4", "1", "2", "3"))
        result = calculate(self.snapshot, [rule])
        self.assertEqual([r["ts"] for r in result["nominations"]["Picks"]], ["4", "1", "2", "3"])
        self.assertEqual([r["ts"] for r in result["awards"]["Picks"]], ["4", "1", "2"])

    def test_export_contains_extra_nominees_and_unchanged_podium(self):
        rules = [Rule("Posts", "message", "total_reactions", nominations=4),
                 Rule("Users", "brother", "total_reactions", nominations=4),
                 Rule("Ordinary", "message", "total_reactions")]
        with TemporaryDirectory() as directory:
            root = Path(directory)
            write_presentation(root, root / "archive.json", self.snapshot,
                               calculate(self.snapshot, rules), rules)
            awards = json.loads((root / "awards.json").read_text())["awards"]
        for award in awards[:2]:
            self.assertEqual(award["nominations"], 4)
            self.assertEqual(len(award["rows"]), 1)
            self.assertEqual({r["user"] for r in award["nominees"]}, {"U1", "U2", "U3", "U4"})
        self.assertIn("message", awards[0]["nominees"][0])
        self.assertIsNone(awards[2]["nominations"])
        self.assertEqual(awards[2]["nominees"], [])

    def test_optional_positive_integer_toml(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "rules.toml"
            base = '[[awards]]\nname = "Test"\nscope = "message"\nmetric = "total_reactions"\n'
            for value in ('0', '-1', '1.5', 'true', '"5"'):
                path.write_text(base + f'nominations = {value}\n')
                with self.subTest(value=value), self.assertRaisesRegex(ArchiveError, "nominations"):
                    read_rules(path)
            path.write_text(base + 'nominations = 5\n')
            self.assertEqual(read_rules(path)["Test"].nominations, 5)
            path.write_text(base)
            self.assertIsNone(read_rules(path)["Test"].nominations)
