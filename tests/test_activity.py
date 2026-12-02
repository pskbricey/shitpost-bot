"""Channel activity export must agree with the awards' canonical post pool."""
import unittest
import json
import tempfile
from pathlib import Path
from hashlib import sha256
from slack_archiver.awards import calculate
from slack_archiver.presentation import activity_posts, write_presentation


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

    def test_calendar_exports_originals_in_order_and_nested_attachments(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            receipts = []
            (root / "media").mkdir()
            for identifier, mime, contents in [("F2", "video/mp4", b"video"),
                                                ("F1", "image/heic", b"heic"),
                                                ("F3", "application/pdf", b"pdf")]:
                (root / "media" / identifier).write_bytes(contents)
                receipts.append({"kind": "slack_file", "id": identifier, "path": "media/" + identifier,
                                 "mime_type": mime, "bytes": len(contents),
                                 "sha256": sha256(contents).hexdigest()})
            snapshot = {"manifest": {"assets": receipts}, "messages": [
                {"ts": "2", "text": "Original <https://example.com|link>",
                 "files": [{"id": "F2", "name": "movie.mp4"}, {"id": "F1", "name": "photo.heic"}],
                 "attachments": [{"author_name": "Shared author", "text": "Quoted text",
                                  "files": [{"id": "F3", "name": "doc.pdf"}, {"id": "F2"}]}],
                 "reactions": {"omegalul": 2}},
                {"ts": "1", "files": [{"id": "MISSING", "name": "missing.png"}]},
                {"ts": "3", "thread_ts": "2", "text": "thread only"},
            ]}
            output = root / "site"
            write_presentation(output, root / "archive.json", snapshot,
                               {"summary": {}, "brothers": [], "awards": {}}, [])
            data = json.loads((output / "awards.json").read_text())
            self.assertEqual([p["ts"] for p in data["activity"]], ["1", "2"])
            post = data["activity"][1]
            self.assertEqual(post["caption"], snapshot["messages"][0]["text"])
            self.assertEqual([m["asset"] for m in post["media"]],
                             ["slack_file/F2", "slack_file/F1", "slack_file/F3"])
            self.assertEqual(post["previews"][0]["text"], "Quoted text")
            self.assertEqual(post["reactions"][0]["count"], 2)
            self.assertIsNone(data["activity"][0]["media"][0]["asset"])
            for receipt in receipts:
                asset = data["assets"]["slack_file/" + receipt["id"]]
                self.assertEqual((output / asset["url"]).read_bytes(), (root / receipt["path"]).read_bytes())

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
