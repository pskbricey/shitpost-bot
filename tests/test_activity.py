"""Channel activity export must agree with the awards' canonical post pool."""
import unittest
from slack_archiver.awards import calculate
from slack_archiver.presentation import activity_posts


class ActivityTests(unittest.TestCase):
    def test_deleted_slackbot_placeholder_is_not_a_shitpost(self):
        snapshot = {"messages": [
            {"ts": "1793503800.000000", "user": "USLACKBOT", "text": "This message was deleted."},
            {"ts": "1793503801.000000", "user": "U1", "text": "This message was deleted."},
        ]}
        posts = activity_posts(snapshot)
        result = calculate(snapshot, [])
        self.assertEqual([post["user"] for post in posts], ["U1"])
        self.assertEqual(result["summary"]["messages"], 1)
        self.assertEqual([row["user"] for row in result["brothers"]], ["U1"])

    def test_pool_deduplicates_broadcasts_and_excludes_thread_only_and_notices(self):
        def row(ts, **extra):
            return {"ts": ts, "user": "U1", "name": "One", "reactions": {"omegalul": 4, "zodiac_charlie": 2}, **extra}
        root = row("1793570400.000001")
        broadcast = row("1793570401.000001", thread_ts=root["ts"], shared_to_channel=True)
        snapshot = {"manifest": {"timezone": "America/New_York"}, "messages": [
            root, row("1793570402.000001", thread_ts=root["ts"]),
            broadcast, dict(broadcast), row("1793570403.000001", service_notice=True),
            row("1793570404.000001", subtype="channel_join"),
            row("1793570405.000001", subtype="slackbot_response"),
            row("1793570406.000001", thread_ts=root["ts"], subtype="reply_broadcast"),
        ]}
        posts = activity_posts(snapshot)
        summary = calculate(snapshot, [])['summary']
        self.assertEqual(len(posts), 3)
        self.assertEqual(len(posts), summary['messages'])
        self.assertEqual(sum(p['omegaluls'] for p in posts), summary['omegaluls'])
        self.assertEqual(sum(p['charlies'] for p in posts), summary['charlies'])
        self.assertEqual(sum(p['total_reactions'] for p in posts), summary['total_reactions'])

    def test_local_dates_across_dst_and_safe_links(self):
        snapshot = {"manifest": {"timezone": "America/New_York"}, "messages": {
            'a': {"ts": "1793503800.000000", "permalink": "javascript:alert(1)"},  # Nov 1 00:50 UTC; Oct 31 locally
            'b': {"ts": "1793590200.000000", "permalink": "https://example.com/post"},  # Nov 2 00:50 UTC; Nov 1 locally
        }}
        posts = activity_posts(snapshot)
        self.assertEqual([p['day'] for p in posts], ['2026-10-31', '2026-11-01'])
        self.assertIsNone(posts[0]['permalink'])
        self.assertEqual(posts[1]['permalink'], 'https://example.com/post')
        self.assertEqual(posts[0]['total_reactions'], 0)


if __name__ == '__main__':
    unittest.main()
