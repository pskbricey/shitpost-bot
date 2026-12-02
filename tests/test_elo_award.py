import unittest

from slack_archiver.awards import calculate, load_rules


class EloAwardTests(unittest.TestCase):
    def test_final_podium_uses_channel_posts_and_exact_formula(self):
        rules = load_rules(None)
        self.assertEqual(list(rules)[-2:], ["Buzzer Beater", "Top 3 Elo"])
        rule = rules["Top 3 Elo"]
        rows = [
            {"ts": "1", "user": "A", "reactions": {"omegalul": 40, "zodiac_charlie": 4}},
            {"ts": "2", "user": "A", "reactions": {}},
            {"ts": "3", "user": "B", "reactions": {"omegalul": 20}},
            {"ts": "4", "user": "C", "reactions": {"omegalul": 10},
             "thread_ts": "1", "shared_to_channel": True},
            {"ts": "5", "user": "D", "reactions": {"zodiac_charlie": 10}},
            {"ts": "6", "user": "D", "reactions": {"omegalul": 1000}, "thread_ts": "1"},
        ]
        result = calculate({"messages": rows + [dict(rows[3])]}, [rule])
        podium = result["awards"][rule.name]
        self.assertEqual([(row["rank"], row["user"]) for row in podium],
                         [(1, "A"), (2, "B"), (3, "C")])
        self.assertEqual([row["score"] for row in podium],
                         [1000 + 100 * 32 / 12, 1000 + 100 * 20 / 11, 1000 + 100 * 10 / 11])
        brothers = {row["user"]: row for row in result["brothers"]}
        self.assertAlmostEqual(brothers["D"]["elo"], 1000 - 100 * 20 / 11)
