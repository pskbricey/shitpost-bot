import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from slack_archiver.awards import Rule, calculate, read_rules
from slack_archiver.presentation import write_presentation


class SprayAndPrayTests(unittest.TestCase):
    def setUp(self):
        def post(ts, user, reactions, **extra):
            return dict(ts=str(ts), user=user, name=user, reactions=reactions, **extra)

        broadcast = post(5, "A", {"omegalul": 5}, thread_ts="1", shared_to_channel=True)
        self.snapshot = {"messages": [
            post(1, "A", {"zodiac_charlie": 2}), post(2, "A", {"omegalul": 1}),
            post(3, "A", {"fire": 1}), post(4, "A", {}), broadcast, dict(broadcast),
            post(6, "A", {"omegalul": 5000}, thread_ts="1"),
            post(7, "A", {"zodiac_charlie": 5000}, subtype="channel_join"),
            post(8, "B", {"zodiac_charlie": 5}), post(9, "B", {"omegalul": 20}),
            post(10, "B", {"thumbsup": 1}),
            post(11, "C", {"zodiac_charlie": 3}), post(12, "C", {"omegalul": 1}),
            post(13, "D", {"omegalul": 1000}),
            *[post(ts, "E", {}) for ts in range(14, 20)],
            post(20, "F", {"fire": 1}), post(21, "F", {"zodiac_charlie": 9, "omegalul": 7}),
        ]}
        self.rule = Rule("Spray and Pray", "brother", "reacted_messages", ranks=3)

    def test_ranks_reacted_channel_posts_once_including_any_reaction_and_ties(self):
        rows = calculate(self.snapshot, [self.rule])["awards"][self.rule.name]
        self.assertEqual([(r["user"], r["rank"], r["score"]) for r in rows],
                         [("A", 1, 4), ("B", 2, 3), ("C", 3, 2), ("F", 3, 2)])
        self.assertEqual([(r["charlies"], r["omegaluls"]) for r in rows],
                         [(2, 6), (5, 20), (3, 1), (9, 7)])

    def test_users_without_reactions_do_not_fill_empty_places(self):
        snapshot = {"messages": [row for row in self.snapshot["messages"] if row["user"] == "E"]}
        self.assertEqual(calculate(snapshot, [self.rule])["awards"][self.rule.name], [])

    def test_toml_and_presentation_export_keep_post_count_and_reaction_totals(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            config = root / "rules.toml"
            config.write_text('[[awards]]\nname = "Spray and Pray"\nscope = "brother"\n'
                              'metric = "reacted_messages"\nranks = 3\nnominations = 5\n')
            rules = list(read_rules(config).values())
            result = calculate(self.snapshot, rules)
            write_presentation(root, root / "archive.json", self.snapshot, result, rules)
            award = json.loads((root / "awards.json").read_text())["awards"][0]
        self.assertEqual(award["metric"], "reacted_messages")
        self.assertEqual(len(award["nominees"]), 5)
        self.assertEqual([(r["score"], r["charlies"], r["omegaluls"]) for r in award["rows"]],
                         [(4, 2, 6), (3, 5, 20), (2, 3, 1), (2, 9, 7)])
