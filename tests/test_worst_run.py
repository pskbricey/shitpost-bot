import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from slack_archiver.archive import ArchiveError
from slack_archiver.awards import Rule, calculate, read_rules
from slack_archiver.presentation import write_presentation


def post(ts, charlies, user="A", **extra):
    return dict(ts=str(ts), user=user, name=user, text="Post", date="A date",
                reactions={"zodiac_charlie": charlies}, **extra)


class WorstRunTests(unittest.TestCase):
    def rule(self, hours=1, **kwargs):
        return Rule(f"Run {hours}", "brother", "worst_run", window_hours=hours,
                    min_messages=2, ranks=3, **kwargs)

    def test_rolling_boundaries_and_durations(self):
        # Offset start ensures this is not a clock-aligned bucket. Exact hour
        # qualifies, but the next microsecond does not.
        snapshot = {"messages": [post("100.000001", 10), post("3700.000001", 20),
                                 post("3700.000002", 5), post("18000", 40)]}
        rules = [self.rule(h) for h in (1, 2, 6)]
        result = calculate(snapshot, rules)["awards"]
        self.assertEqual([result[r.name][0]["score"] for r in rules], [30, 35, 75])
        self.assertEqual(result[rules[0].name][0]["messages"], 2)

    def test_pool_deduplication_users_and_minimum_within_window(self):
        rows = [post(1, 10), post(2, 5, thread_ts="1", shared_to_channel=True),
                post(3, 1000, thread_ts="1"), post(4, 1000, service_notice=True),
                post(5, 1000, subtype="channel_join"),
                post(6, 2000, "B"), post(10000, 0, "B")]
        rows.append(dict(rows[1]))
        result = calculate({"messages": rows}, [self.rule()])["awards"]["Run 1"]
        self.assertEqual([(r["user"], r["score"], r["messages"]) for r in result], [("A", 15, 2)])
        self.assertEqual([p["ts"] for p in result[0]["run_posts"]], ["1", "2"])

    def test_best_run_per_author_ties_earliest_and_zero_windows(self):
        rows = [post(10000, 8), post(10001, 2), post(1, 6), post(2, 4),
                post(3, 0), post(4, 7, "B"), post(5, 3, "B"),
                post(6, 0, "C"), post(7, 0, "C")]
        result = calculate({"messages": rows}, [self.rule()])["awards"]["Run 1"]
        self.assertEqual([(r["rank"], r["score"]) for r in result], [(1, 10), (1, 10)])
        self.assertEqual(result[0]["run_start"], "1")
        self.assertEqual(result[0]["messages"], 3)
        self.assertEqual(result[0]["charlie_dominated"], 2)

    def test_export_preserves_post_evidence(self):
        snapshot = {"messages": [post(1, 5), post(2, 7)]}
        rule = self.rule()
        with TemporaryDirectory() as directory:
            root = Path(directory)
            write_presentation(root, root / "archive.json", snapshot,
                               calculate(snapshot, [rule]), [rule])
            award = json.loads((root / "awards.json").read_text())["awards"][0]
            self.assertEqual(award["window_hours"], 1)
            row = award["rows"][0]
            self.assertEqual(row["messages"], 2)
            self.assertEqual([p["charlies"] for p in row["run_posts"]], [5, 7])
            self.assertEqual(row["run_posts"][0]["message"]["caption"], "Post")

    def test_configuration_validation(self):
        with TemporaryDirectory() as directory:
            config = Path(directory) / "rules.toml"
            base = '[[awards]]\nname = "Run"\nscope = "brother"\nmetric = "worst_run"\n'
            for extra in ('', 'window_hours = 0', 'window_hours = -1',
                          'window_hours = 1.5', 'window_hours = true',
                          'window_hours = 1\norder = "asc"'):
                with self.subTest(extra=extra), self.assertRaises(ArchiveError):
                    config.write_text(base + extra)
                    read_rules(config)
            config.write_text(base + 'window_hours = 2')
            self.assertEqual(read_rules(config)["Run"].window_hours, 2)
            config.write_text(base.replace('"worst_run"', '"messages"') + 'window_hours = 2')
            with self.assertRaisesRegex(ArchiveError, "only supported for worst_run"):
                read_rules(config)
