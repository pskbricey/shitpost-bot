"""Produce archive.json, an audit manifest, and immutable capture ZIPs."""

from collections import Counter, defaultdict
from decimal import Decimal
import json
import logging
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from .archive import ArchiveError, as_datetime, atomic_file, relative_file, valid_receipt, write_json
from .collect import NOTICES
from .media import links_in


LOG = logging.getLogger("slack_archiver")
VIDEO_RETRIES = ("F0C2KR4R868", "F0C8FVC2NJD", "F0CFDDXU03Z")


def build(archive, run, completed=None):
    records = archive.records()
    messages = {record["ts"]: record for record in records}
    if len(records) != len(messages):
        raise ArchiveError("Duplicate message timestamps detected.")
    posts, notices = [], []
    replies = defaultdict(list)
    external_links = defaultdict(list)
    for record in records:
        ts = record["ts"]
        if record.get("thread_ts"):
            replies[record["thread_ts"]].append(ts)
        elif record.get("service_notice") or record.get("subtype") in NOTICES:
            notices.append(ts)
        else:
            posts.append(ts)
        for url in sorted(links_in(record)[0]):
            external_links[url].append(ts)
    LOG.info("Verifying media receipts and thread references.")
    thread_rows = {row["parent"]: row for row in archive.db.execute(
        "SELECT * FROM threads WHERE run = ?", (run["name"],))}
    threads = {}
    incomplete = []
    for parent in sorted(set(replies) | set(thread_rows), key=Decimal):
        row = thread_rows.get(parent)
        ids = replies[parent]
        complete = bool(row and row["done"] and parent in messages)
        threads[parent] = {"reply_ids": ids, "complete": complete}
        if not complete:
            incomplete.append({"parent_ts": parent, "reason": "parent_not_archived" if parent not in messages
                               else (row["error"] or "thread_pending") if row else "thread_not_fetched"})
    files, verified, unavailable = {}, [], []
    checked = {}
    names = {}
    users = {}
    for row in archive.db.execute("SELECT * FROM assets ORDER BY kind, key"):
        kind, key = row["kind"], row["key"]
        if row["status"] == "no_custom_artwork":
            continue
        receipt = json.loads(row["receipt"]) if row["receipt"] else None
        if receipt:
            identity = receipt["path"], receipt["bytes"], receipt["sha256"]
            if identity not in checked:
                checked[identity] = valid_receipt(archive.root, receipt)
            valid = checked[identity]
        else:
            valid = False
        if valid:
            verified.append({**receipt, "kind": kind})
        else:
            error = row["error"] or ("missing_or_corrupt_receipt" if receipt else "pending")
            unavailable.append({"kind": kind, "id": key, "reason": error, "attempts": row["attempts"],
                                "attempted_at": row["attempted_at"]})
        metadata = json.loads(row["metadata"])
        if kind == "slack_file":
            files[key] = {"metadata": metadata, "downloaded": valid}
        if kind == "profile":
            identity = {field: metadata[field] for field in ("display_name", "real_name", "username")
                        if metadata.get(field)}
            if identity:
                users[key] = identity
                names[key] = next(iter(identity.values()))
    for record in records:
        if record.get("user") in names and record.get("name") in {record["user"], None}:
            record["name"] = names[record["user"]]
    history = archive.db.execute(
        "SELECT ts FROM observations WHERE run = ? AND history = 1 ORDER BY CAST(ts AS REAL) LIMIT 1",
        (run["name"],),
    ).fetchone()
    oldest_visible = history[0] if history else None
    first = archive.run("first")
    gap = None
    if run["name"] == "final" and run["history_done"] and first:
        if oldest_visible is None or Decimal(oldest_visible) > Decimal(first["cutoff"]):
            gap = {"after_first_cutoff": first["cutoff"], "oldest_visible_history": oldest_visible,
                   "reason": "No channel history returned for this interval. Retention or channel inactivity may explain it."}
    counts = Counter(item["kind"] for item in verified)
    oldest, _ = archive.settings.bounds()
    reply_count = sum(len(ids) for ids in replies.values())
    media_sizes = {item["path"]: item["bytes"] for item in verified}
    zip_name = f"capture-{run['name']}.zip"
    manifest = {
        "schema_version": 2, **archive.settings.mapping(), "workspace": archive.meta("workspace"),
        "team_id": archive.meta("team_id"), "capture": run["name"], "imported": bool(run["imported"]),
        "capture_started_at": run["started"], "collected_at": completed, "oldest": oldest,
        "latest": run["cutoff"], "effective_cutoff": as_datetime(run["cutoff"]).isoformat(),
        "observed_earliest": as_datetime(records[0]["ts"]).isoformat() if records else None,
        "observed_latest": as_datetime(records[-1]["ts"]).isoformat() if records else None,
        "oldest_visible_history": oldest_visible, "include_zero": True,
        "messages": len(records), "posts": len(posts), "reply_records": reply_count,
        "service_notices": len(notices), "threads": len(threads), "files": len(files),
        "verified_slack_files": counts["slack_file"], "embedded_media_saved": counts["embedded"],
        "profile_photos": counts["profile"], "emoji_artwork": counts["emoji"],
        "media_bytes": sum(media_sizes.values()),
        "pagination_complete": bool(run["history_done"]) and not incomplete,
        "history_error": run["history_error"], "media_complete": not unavailable,
        "incomplete_threads": incomplete, "unavailable_files": unavailable,
        "errors": [{"file": item["id"], "error": item["reason"]} for item in unavailable
                   if item["kind"] == "slack_file"],
        "assets": verified, "external_links": dict(external_links),
        "known_history_gap": gap, "reaction_observations": dict(Counter(
            row[0] for row in archive.db.execute("SELECT origin FROM messages"))),
        "export": zip_name if completed else None,
    }
    if run["imported"]:
        manifest["limitations"] = [
            "Imported connector records preserve formatted source text. Native Slack payloads were unavailable.",
            "Imported reaction observation times use the snapshot collection timestamp.",
            "The original first-capture ZIP retains its original manifest.",
        ]
    return manifest, {"manifest": manifest, "messages": records, "post_ids": posts,
                      "threads": threads, "service_notice_ids": notices, "files": files, "users": users}


def publish(archive, run, completed=None, package=False):
    manifest, data = build(archive, run, completed)
    target = archive.root
    write_json(target / "archive.json", data)
    write_json(target / "manifest.json", manifest)
    if package:
        with atomic_file(target / manifest["export"]) as handle:
            with ZipFile(handle, "w", compression=ZIP_DEFLATED, compresslevel=4) as zipped:
                for filename in ("archive.json", "manifest.json"):
                    zipped.write(target / filename, filename)
                for path in sorted({item["path"] for item in manifest["assets"]}):
                    zipped.write(relative_file(target, path), path, compress_type=ZIP_STORED)
    return manifest


def summarize(manifest):
    LOG.info("%s posts, %s replies, %s notices, %s incomplete threads, %s unavailable assets.",
             manifest["posts"], manifest["reply_records"], manifest["service_notices"],
             len(manifest["incomplete_threads"]), len(manifest["unavailable_files"]))
