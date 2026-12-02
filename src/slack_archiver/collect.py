"""Collect and merge Slack messages, checkpoints, and thread membership."""

from datetime import timezone
from decimal import Decimal
import json
import logging
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from .archive import ArchiveError, as_datetime, encode, in_window, slack_time, utcnow
from .slack import SlackFailure, page


LOG = logging.getLogger("slack_archiver")
NOTICES = {"channel_join", "channel_leave", "group_join", "group_leave", "channel_archive",
           "channel_unarchive", "group_archive", "group_unarchive", "channel_name", "group_name",
           "channel_topic", "group_topic", "channel_purpose", "group_purpose", "message_deleted",
           "tombstone", "ekm_access_denied"}
BROADCAST = {"thread_broadcast", "reply_broadcast"}


def is_deleted_placeholder(row):
    return row.get("user") == "USLACKBOT" and (row.get("text") or "").strip() == "This message was deleted."


def bind_workspace(archive, api):
    response = api("auth_test")
    team, url = response.get("team_id"), response.get("url")
    if not team or not url:
        raise ArchiveError("Slack auth.test did not identify the workspace.")
    team_id = archive.meta("team_id")
    workspace = archive.meta("workspace")
    host = urlsplit(url).hostname
    if not host or urlsplit(url).scheme != "https":
        raise ArchiveError("Slack auth.test returned an invalid workspace URL.")
    if (team_id and team_id != team) or (not team_id and workspace and workspace != host):
        raise ArchiveError("Slack token workspace conflicts with this archive.")
    with archive.db:
        archive.set_meta("team_id", team)
        archive.set_meta("workspace", host)


def normalize(archive, raw, observed, history, parent):
    ts = raw["ts"]
    thread_ts = raw.get("thread_ts")
    if parent and ts != parent:
        thread_ts = parent
    if thread_ts == ts:
        thread_ts = None
    channel = archive.settings.channel_id
    workspace = archive.meta("workspace")
    text = raw.get("text", "")
    record = {
        "ts": ts, "user": raw.get("user"), "name": raw.get("username") or raw.get("user"),
        "date": as_datetime(ts).astimezone(ZoneInfo(archive.settings.timezone)).isoformat(),
        "text": text, "source_text": text, "in_history": history,
        "permalink": f"https://{workspace}/archives/{channel}/p{ts.replace('.', '')}",
        "reactions": {reaction["name"]: reaction["count"] for reaction in raw.get("reactions") or []
                      if isinstance(reaction, dict) and isinstance(reaction.get("name"), str)
                      and isinstance(reaction.get("count"), int)},
        "reply_count": raw.get("reply_count", 0),
        "subtype": raw.get("subtype"),
        "shared_to_channel": raw.get("subtype") in BROADCAST,
        "files": raw.get("files") or [], "attachments": raw.get("attachments") or [],
        "reactions_observed_at": observed, "raw": {"history" if history else "thread": raw},
    }
    if thread_ts:
        record["thread_ts"] = thread_ts
    return record


def save_message(archive, run, raw, observed, history, parent=None):
    record = normalize(archive, raw, observed, history, parent)
    ts = record["ts"]
    rank = 1 if history else 2
    previous = archive.db.execute("SELECT * FROM messages WHERE ts = ?", (ts,)).fetchone()
    origin = run
    if previous:
        old = json.loads(previous["record"])
        # A channel broadcast is a projection of the reply and can omit fields the thread returns.
        projected = history and record["shared_to_channel"] and "reactions" not in raw
        less_complete = previous["origin"] == run and previous["rank"] > rank
        if projected or less_complete:
            record["reactions"] = old["reactions"]
            record["reactions_observed_at"] = old["reactions_observed_at"]
            observed, origin, rank = previous["observed"], previous["origin"], previous["rank"]
        if less_complete or (projected and not record["text"]):
            record["text"], record["source_text"] = old["text"], old["source_text"]
        record["raw"] = {**old.get("raw", {}), **record["raw"]}
        record["in_history"] = old.get("in_history", False) or history
        record["shared_to_channel"] = old.get("shared_to_channel", False) or record["shared_to_channel"]
        record["subtype"] = raw.get("subtype") or old.get("subtype")
        if old.get("service_notice"):
            record["service_notice"] = True
        if record["shared_to_channel"]:
            record["subtype"] = (old.get("subtype") if old.get("subtype") in BROADCAST
                                 else raw.get("subtype") if raw.get("subtype") in BROADCAST
                                 else "thread_broadcast")
        for key in ("thread_ts", "user", "name"):
            if not record.get(key) and old.get(key):
                record[key] = old[key]
        if record["name"] == record["user"] and old.get("name"):
            record["name"] = old["name"]
        for key in ("reply_count", "files", "attachments"):
            if key not in raw and key in old:
                record[key] = old[key]
    archive.db.execute(
        "INSERT OR REPLACE INTO messages VALUES (?, ?, ?, ?, ?)",
        (ts, encode(record), observed, origin, rank),
    )
    archive.db.execute(
        "INSERT INTO observations VALUES (?, ?, ?) ON CONFLICT(run, ts) DO UPDATE "
        "SET history = MAX(observations.history, excluded.history)",
        (run, ts, int(history)),
    )


def start_run(archive, name, instant=None, cutoff=None):
    instant = instant or utcnow()
    oldest, end = archive.settings.bounds()
    cutoff = cutoff or min(slack_time(instant), end, key=Decimal)
    if Decimal(cutoff) <= Decimal(oldest):
        raise ArchiveError("The capture window has not started.")
    with archive.db:
        archive.db.execute("INSERT INTO runs (name, started, cutoff) VALUES (?, ?, ?)",
                           (name, instant.astimezone(timezone.utc).isoformat(), cutoff))
    return archive.run(name)


def collect_history(archive, api, run):
    if run["history_done"]:
        return
    name = run["name"]
    oldest, _ = archive.settings.bounds()
    cursor, bound = run["cursor"], run["bound"]
    restarted = False
    while True:
        try:
            messages, next_cursor, next_bound, done = page(
                api, "conversations_history", archive.settings.channel_id,
                oldest, run["cutoff"], cursor, bound,
            )
        except SlackFailure as exc:
            if exc.code == "invalid_cursor" and cursor and not restarted:
                cursor, restarted = "", True
                LOG.info("History cursor expired. Replaying its current time window.")
                continue
            with archive.db:
                archive.db.execute("UPDATE runs SET history_error = ? WHERE name = ?", (exc.code, name))
            raise
        observed = utcnow().isoformat()
        with archive.db:
            for raw in messages:
                if in_window(raw["ts"], oldest, run["cutoff"]):
                    save_message(archive, name, raw, observed, history=True)
            archive.db.execute(
                "UPDATE runs SET cursor = ?, bound = ?, history_done = ?, history_error = NULL WHERE name = ?",
                (next_cursor, next_bound, done, name),
            )
        LOG.info("History page committed (%s records returned).", len(messages))
        if done:
            break
        cursor, bound = next_cursor, next_bound


def queue_threads(archive, name):
    parents = set()
    for record in archive.records():
        if record.get("thread_ts"):
            parents.add(record["thread_ts"])
        elif record.get("reply_count") and record.get("subtype") not in NOTICES:
            parents.add(record["ts"])
    with archive.db:
        archive.db.executemany("INSERT OR IGNORE INTO threads (run, parent) VALUES (?, ?)",
                               ((name, parent) for parent in sorted(parents)))


def collect_threads(archive, api, run):
    name = run["name"]
    queue_threads(archive, name)
    threads = archive.db.execute(
        "SELECT * FROM threads WHERE run = ? AND done = 0 ORDER BY CAST(parent AS REAL)", (name,),
    ).fetchall()
    oldest, _ = archive.settings.bounds()
    for index, thread in enumerate(threads, 1):
        parent, cursor, bound = thread["parent"], thread["cursor"], thread["bound"]
        restarted = False
        while True:
            try:
                messages, next_cursor, next_bound, done = page(
                    api, "conversations_replies", archive.settings.channel_id,
                    oldest, run["cutoff"], cursor, bound, parent,
                )
            except SlackFailure as exc:
                if exc.code == "invalid_cursor" and cursor and not restarted:
                    cursor, restarted = "", True
                    continue
                with archive.db:
                    archive.db.execute("UPDATE threads SET error = ? WHERE run = ? AND parent = ?",
                                       (exc.code, name, parent))
                LOG.warning("Thread %s: %s", parent, exc)
                if exc.code not in {"thread_not_found", "message_not_found"}:
                    raise
                break
            observed = utcnow().isoformat()
            with archive.db:
                for raw in messages:
                    if in_window(raw["ts"], oldest, run["cutoff"]):
                        save_message(archive, name, raw, observed, history=False, parent=parent)
                archive.db.execute(
                    "UPDATE threads SET cursor = ?, bound = ?, done = ?, error = NULL WHERE run = ? AND parent = ?",
                    (next_cursor, next_bound, done, name, parent),
                )
            LOG.info("Thread %s/%s page committed (%s records returned).", index, len(threads), len(messages))
            if done:
                break
            cursor, bound = next_cursor, next_bound
