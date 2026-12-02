import unittest

from slack_archiver.awards import Rule, calculate, load_rules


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
        rule = Rule("Reply average", "brother", "omegaluls_per_reply", ranks=3, min_messages=3)
        result = calculate({"messages": rows}, [rule])
        self.assertEqual(rule.metric, "omegaluls_per_reply")
        self.assertEqual([(r["user"], r["score"]) for r in result["awards"][rule.name]],
                         [("A", 3.0), ("B", 2.0)])

    def test_thread_only_share_counts_all_messages_once_and_excludes_notices(self):
        rows = []
        for user, replies, posts in [("A", 12, 0), ("B", 17, 1), ("C", 40, 3), ("D", 9, 0)]:
            for index in range(replies + posts):
                rows.append({"ts": str(len(rows) + 1), "user": user,
                             **({"thread_ts": "parent"} if index < replies else {})})
        # C has 39 thread-only replies, one channel broadcast, and three root posts.
        rows[30]["shared_to_channel"] = True
        rows.append(dict(rows[30]))
        # B's public post is a broadcast identified by subtype alone.
        rows[29].update(thread_ts="parent", subtype="thread_broadcast")
        rows.append({"ts": "1000", "user": "A", "subtype": "channel_join"})
        rows.append({"ts": "1001", "user": "A", "service_notice": True})
        rows.append({"ts": "1002", "user": "USLACKBOT", "text": "This message was deleted."})
        rule = load_rules(None)["Pussy Award"]
        self.assertEqual((rule.metric, rule.min_messages), ("thread_only_share", 10))
        result = calculate({"messages": rows}, [rule])["awards"][rule.name]
        self.assertEqual([(row["user"], row["score"]) for row in result],
                         [("A", 1.0), ("B", 17 / 18), ("C", 39 / 43)])
        self.assertEqual((result[2]["thread_only_messages"], result[2]["total_messages"]), (39, 43))
