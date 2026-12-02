import json
from datetime import datetime, timezone
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from slack_archiver.archive import Archive, Settings, slack_time
from slack_archiver.cli import capture, main
from slack_archiver.media import Assets, Downloads, MediaFailure
from slack_archiver.slack import SlackFailure, page


SETTINGS = Settings.parse({
    "channel_id": "C123", "semester_start": "2026-08-19",
    "semester_end": "2026-12-15", "timezone": "America/New_York",
})
FIRST = datetime(2026, 10, 20, tzinfo=timezone.utc)
FINAL = datetime(2026, 12, 16, 6, tzinfo=timezone.utc)
PARENT, REPLY, REPLY_2, NOTICE, OLD = (
    f"{1_788_000_000 + index}.000000" for index in range(5)
)


def message(ts, **fields):
    return {"ts": ts, "user": "U123", "text": "example", **fields}


def response(messages, cursor=""):
    return {"messages": messages, "response_metadata": {"next_cursor": cursor}}


class FakeSlack:
    def __init__(self, history, threads=()):
        self.history = iter(history)
        self.threads = iter(threads)
        self.calls = []

    def __call__(self, method, **params):
        self.calls.append((method, params))
        if method == "auth_test":
            return {"team_id": "T123", "url": "https://example.slack.com/"}
        if method == "conversations_history":
            result = next(self.history)
            if isinstance(result, BaseException):
                raise result
            return result
        if method == "conversations_replies":
            return next(self.threads)
        if method == "emoji_list":
            return {"emoji": {"omegalul": "alias:laugh", "laugh": "https://example.com/laugh.png"}}
        if method == "users_info":
            return {"user": {"profile": {"image_original": "https://example.com/user.png"}}}
        raise AssertionError(method)


class FakeDownloads:
    def __init__(self):
        self.calls = []

    def save(self, archive, kind, key, url, metadata):
        self.calls.append((kind, key))
        class Body:
            headers = {"Content-Type": "video/mp4" if kind == "slack_file" else "image/png"}

            @staticmethod
            def iter_content(_):
                yield b"binary test data"
        return Downloads.write(archive, kind, key, metadata, Body())

    def close(self):
        pass


class ArchiverTest(unittest.TestCase):
    def test_mentions_export_names_even_without_avatar_or_channel_posts(self):
        parent = message(PARENT, reply_count=1, text="Hello <@U456> <@U456|Old name> <@U000>",
                         blocks=[{"type": "rich_text", "elements": [{"type": "user", "user_id": "W123"}]}],
                         attachments=[{"text": "Also <@U789>"}])
        reply = message(REPLY, thread_ts=PARENT, text="Thread mention <@U789>")

        class MentionSlack(FakeSlack):
            def __call__(self, method, **params):
                if method != "users_info":
                    return super().__call__(method, **params)
                self.calls.append((method, params))
                user = params["user"]
                if user == "U000":
                    raise SlackFailure(method, "user_not_found")
                return {"user": {"name": f"handle.{user}", "profile": {
                    "display_name": "Mentioned Name" if user == "U456" else "",
                    "real_name": "Thread Name" if user == "U789" else "",
                    "image_original": "https://example.com/photo.png" if user == "U789" else None,
                }}}

        class FailedPhotos(FakeDownloads):
            def save(self, *args):
                raise MediaFailure("http_404")

        with tempfile.TemporaryDirectory() as folder, Archive(Path(folder), SETTINGS) as archive:
            api = MentionSlack([response([parent])], [response([parent, reply])])
            with patch("slack_archiver.cli.utcnow", return_value=FIRST):
                capture(archive, lambda: "xoxb-test", lambda _: api, lambda _: FailedPhotos())
            data = json.loads((archive.root / "archive.json").read_text())
            self.assertEqual(data["users"]["U456"]["display_name"], "Mentioned Name")
            self.assertEqual(data["users"]["U789"]["real_name"], "Thread Name")
            self.assertEqual(data["users"]["W123"]["username"], "handle.W123")
            self.assertNotIn("U000", data["users"])
            self.assertEqual(data["messages"][0]["name"], "handle.U123")
            self.assertEqual(sorted(params["user"] for method, params in api.calls if method == "users_info"),
                             ["U000", "U123", "U456", "U789", "W123"])
            with ZipFile(archive.root / "capture-first.zip") as zipped:
                self.assertEqual(json.loads(zipped.read("archive.json"))["users"], data["users"])

    def test_scaffold_recovers_and_rejects_conflicts(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            args = ["--channel-id", "C123", "--semester-start", "2026-08-19",
                    "--semester-end", "2026-12-15", "--timezone", "America/New_York"]
            with patch.dict("os.environ", {"SLACK_BOT_TOKEN": ""}):
                self.assertEqual(main(["init", str(root / "flags"), *args]), 0)
                config = root / "flags" / "archive.toml"
                self.assertEqual(main(["init", str(root / "toml"), "--config", str(config)]), 0)
                archive = root / "toml"
                before = (archive / "archive.sqlite3").read_bytes()
                self.assertEqual(main(["init", str(archive), "--config", str(config)]), 0)
                wrong = [arg if arg != "2026-12-15" else "2026-12-16" for arg in args]
                self.assertEqual(main(["init", str(archive), *wrong]), 1)
                self.assertEqual((archive / "archive.sqlite3").read_bytes(), before)
                self.assertEqual(main([str(archive / "archive.toml")]), 1)
                self.assertEqual(main(["--archive-dir", str(archive), *args]), 1)

    def test_replays_history_and_refreshes_reactions_without_redownloading(self):
        parent = message(PARENT, reply_count=2, reactions=[{"name": "omegalul", "count": 3}],
                         files=[{"id": "F123", "name": "movie.mp4", "url_private": "https://files.slack.com/movie"}])
        reply = message(REPLY, reactions=[{"name": "laugh", "count": 2}])
        broadcast = message(REPLY, thread_ts=PARENT, subtype="thread_broadcast")
        notice = message(NOTICE, subtype="group_leave")
        old = message(OLD)
        downloads = FakeDownloads()
        with tempfile.TemporaryDirectory() as folder, Archive(Path(folder), SETTINGS) as archive:
            def run(api, instant):
                with patch("slack_archiver.cli.utcnow", return_value=instant):
                    capture(archive, lambda: "xoxb-test", lambda _: api, lambda _: downloads)

            interrupted = FakeSlack([response([parent, broadcast], "next"), KeyboardInterrupt()])
            with self.assertRaises(KeyboardInterrupt):
                run(interrupted, FIRST)
            self.assertEqual(archive.run("first")["cursor"], "next")
            first = FakeSlack([response([notice, old])], [
                response([parent, reply], "thread-next"), response([message(REPLY_2)]),
            ])
            run(first, FIRST)
            page_params = [params for method, params in first.calls if method == "conversations_history"]
            self.assertEqual(page_params[0]["cursor"], "next")
            self.assertEqual(page_params[0]["latest"], slack_time(FIRST))
            first_zip = (archive.root / "capture-first.zip").read_bytes()
            self.assertEqual(downloads.calls, [("emoji", "laugh"), ("profile", "U123"), ("slack_file", "F123")])
            self.assertEqual(archive.run("first")["cutoff"], slack_time(FIRST))
            with ZipFile(archive.root / "capture-first.zip") as zipped:
                manifest = json.loads(zipped.read("manifest.json"))
                self.assertTrue(manifest["pagination_complete"])
                self.assertEqual((manifest["posts"], manifest["reply_records"], manifest["service_notices"]), (2, 2, 1))
                self.assertEqual(len([p for p in zipped.namelist() if p.startswith("media/emoji/")]), 1)

            final_parent = message(PARENT, reply_count=2)
            final = FakeSlack([response([final_parent, broadcast])],
                              [response([final_parent, message(REPLY), message(REPLY_2)])])
            downloads.calls.clear()
            run(final, FINAL)
            self.assertFalse(downloads.calls)
            self.assertFalse({method for method, _ in final.calls} & {"users_info", "emoji_list", "files_info"})
            self.assertEqual((archive.root / "capture-first.zip").read_bytes(), first_zip)
            data = json.loads((archive.root / "archive.json").read_text())
            messages = {item["ts"]: item for item in data["messages"]}
            self.assertEqual(messages[PARENT]["reactions"], {})
            self.assertEqual(messages[REPLY]["reactions"], {})
            self.assertEqual(messages[REPLY]["subtype"], "thread_broadcast")
            self.assertEqual(data["threads"][PARENT]["reply_ids"], [REPLY, REPLY_2])
            self.assertIn(OLD, messages)
            self.assertEqual(data["manifest"]["reaction_observations"], {"final": 3, "first": 2})

            profile = next(asset for asset in data["manifest"]["assets"] if asset["kind"] == "profile")
            (archive.root / profile["path"]).write_bytes(b"corrupt")
            repair = FakeSlack([])
            Assets(archive, repair, downloads).collect()
            self.assertEqual(downloads.calls, [("profile", "U123")])
            self.assertEqual([method for method, _ in repair.calls], ["users_info"])
            downloads.calls.clear()

            new_settings = Settings.parse({**SETTINGS.mapping(), "semester_end": "2026-12-16"})
            with Archive(Path(folder) / "another-semester", new_settings) as fresh_archive:
                fresh = FakeSlack([response([parent])], [response([parent, reply, message(REPLY_2)])])
                with patch("slack_archiver.cli.utcnow", return_value=FIRST):
                    capture(fresh_archive, lambda: "xoxb-test", lambda _: fresh, lambda _: downloads)
                self.assertEqual(downloads.calls, [("emoji", "laugh"), ("profile", "U123"), ("slack_file", "F123")])

    def test_time_pagination_advances_in_both_directions(self):
        def api(*_, **__):
            return {"messages": [message(PARENT), message(REPLY)], "has_more": True}
        oldest, cutoff = SETTINGS.bounds()
        _, cursor, bound, done = page(api, "conversations_history", "C123", oldest, cutoff)
        self.assertEqual((cursor, bound, done), ("", "1787999999.999999", False))
        _, cursor, bound, done = page(api, "conversations_replies", "C123", oldest, cutoff, parent=PARENT)
        self.assertEqual((cursor, bound, done), ("", "1788000001.000001", False))
