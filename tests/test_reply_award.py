import unittest

from slack_archiver.awards import calculate, load_rules


class ReplyAwardTests(unittest.TestCase):
    def test_average_ranking_counts_zero_reactions_and_broadcast_once(self):
        root = {"ts": "1", "user": "ROOT", "reactions": {"omegalul": 1000}}
        rows = [root]
        for user, scores in [("A", [9, 0, 0]), ("B", [2, 2, 2, 2, 2, 2]), ("C", [100, 100])]:
            for score in scores:
                rows.append({"ts": str(len(rows) + 1), "thread_ts": "1", "user": user,
                             "reactions": {"omegalul": score}})
        rows[1]["shared_to_channel"] = True
        rows.append(dict(rows[1]))
        rule = load_rules(None)["Pussy Award"]
        result = calculate({"messages": rows}, [rule])
        self.assertEqual(rule.metric, "omegaluls_per_reply")
        self.assertEqual([(r["user"], r["score"]) for r in result["awards"][rule.name]],
                         [("A", 3.0), ("B", 2.0)])
