import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from slack_archiver.archive import ArchiveError
from slack_archiver.awards import Rule, calculate, read_rules
from slack_archiver.presentation import write_presentation


class CustomAwardTests(unittest.TestCase):
    def setUp(self):
        self.snapshot = {"messages": [
            {"ts": "1.000001", "user": "A", "text": "First", "reactions": {"omegalul": 10}},
            {"ts": "2.000002", "user": "B", "text": "Second", "reactions": {}},
            {"ts": "3.000003", "user": "C", "thread_ts": "1.000001", "text": "Reply"},
            {"ts": "4.000004", "user": "D", "text": "", "thread_ts": "1.000001", "shared_to_channel": True},
            {"ts": "5.000005", "subtype": "channel_join"},
        ]}

    def test_manual_toml_order_survives_presentation_export(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            config = root / "awards.toml"
            config.write_text('[[awards]]\nname = "Picks"\nscope = "message"\n'
                              'metric = "manual"\n'
                              'post_ids = ["2.000002", "4.000004", "1.000001"]\n')
            rules = list(read_rules(config).values())
            result = calculate(self.snapshot, rules)
            rows = result["awards"]["Picks"]
            self.assertEqual([(r["ts"], r["rank"], r["score"]) for r in rows],
                             [("2.000002", 1, None), ("4.000004", 2, None), ("1.000001", 3, None)])
            write_presentation(root, root / "archive.json", self.snapshot, result, rules)
            award = json.loads((root / "awards.json").read_text())["awards"][0]
            self.assertEqual(award["metric"], "manual")
            self.assertEqual([r["message"]["caption"] for r in award["rows"]], ["Second", "", "First"])

    def test_manual_list_length_determines_places_even_with_legacy_ranks(self):
        for ranks in (1, 2, 5):
            with self.subTest(ranks=ranks):
                rule = Rule("Picks", "message", "manual", ranks=ranks,
                            post_ids=("2.000002", "4.000004", "1.000001"))
                rows = calculate(self.snapshot, [rule])["awards"]["Picks"]
                self.assertEqual([r["rank"] for r in rows], [1, 2, 3])

    def test_existing_metric_ranks_only_selected_posts_and_keeps_ties(self):
        rule = Rule("Subset", "message", "total_reactions", post_ids=("4.000004", "2.000002"))
        rows = calculate(self.snapshot, [rule])["awards"][rule.name]
        self.assertEqual([(r["ts"], r["rank"]) for r in rows], [("4.000004", 1), ("2.000002", 1)])

    def test_mention_fallbacks_include_thread_authors_without_adding_award_participants(self):
        snapshot = {"messages": [
            {"ts": "1", "user": "A", "name": "Alice", "text": "Hi <@B> <@C>"},
            {"ts": "2", "user": "B", "name": "Bob", "thread_ts": "1"},
        ]}
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "slack-usernames.json").write_text(json.dumps({"C": "charlie", "D": "unused"}))
            result = calculate(snapshot, [])
            write_presentation(root, root / "archive.json", snapshot, result, [])
            data = json.loads((root / "awards.json").read_text())
            self.assertEqual(data["mention_names"], {"B": "Bob"})
            self.assertEqual(data["slack_usernames"], {"C": "charlie"})
            self.assertEqual([r["user"] for r in data["brothers"]], ["A"])

    def test_archived_mention_profiles_resolve_users_who_never_posted(self):
        snapshot = {"messages": [{"ts": "1", "user": "A", "name": "Alice",
                                   "text": "Hi <@B> <@C> <@D>"}],
                    "users": {"B": {"display_name": "Display", "username": "login"},
                              "C": {"real_name": "Real Name", "username": "login2"},
                              "D": {"username": "handle"}}}
        with TemporaryDirectory() as directory:
            root = Path(directory)
            write_presentation(root, root / "archive.json", snapshot, calculate(snapshot, []), [])
            data = json.loads((root / "awards.json").read_text())
            self.assertEqual(data["mention_names"], {"B": "Display", "C": "Real Name", "D": "handle"})

    def test_unknown_thread_only_and_notice_ids_fail_message_scope(self):
        for ts in ("999", "3.000003", "5.000005"):
            with self.subTest(ts=ts), self.assertRaisesRegex(ArchiveError, "unknown or ineligible"):
                calculate(self.snapshot, [Rule("Picks", "message", "manual", post_ids=(ts,))])

    def test_reply_scope_can_select_thread_only_reply(self):
        rule = Rule("Reply", "reply", "manual", post_ids=("3.000003",))
        self.assertEqual(calculate(self.snapshot, [rule])["awards"][rule.name][0]["ts"], "3.000003")

    def test_invalid_configs(self):
        with TemporaryDirectory() as directory:
            config = Path(directory) / "awards.toml"
            for fields in (
                'post_ids = [1]', 'post_ids = ["1", "1"]', 'post_ids = []',
                'post_ids = [""]', 'post_ids = "1"', '',
                'post_ids = ["1"]\norder = "asc"',
            ):
                with self.subTest(fields=fields):
                    config.write_text('[[awards]]\nname = "Picks"\nscope = "message"\nmetric = "manual"\n' + fields)
                    with self.assertRaises(ArchiveError):
                        read_rules(config)
            config.write_text('[[awards]]\nname = "Picks"\nscope = "brother"\n'
                              'metric = "messages"\npost_ids = ["1"]')
            with self.assertRaisesRegex(ArchiveError, "message or reply scope"):
                read_rules(config)
