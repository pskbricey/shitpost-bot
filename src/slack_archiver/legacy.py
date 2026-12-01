"""Import the connector's first capture, preserving its original ZIP."""

from decimal import Decimal
import json
import logging
import shutil
from urllib.parse import urlsplit
from zipfile import ZipFile

from .archive import ArchiveError, atomic_file, digest, encode, in_window, relative_file, valid_receipt
from .export import publish
from .media import register, url_key


LOG = logging.getLogger("slack_archiver")


def copy_file(source, target):
    with source.open("rb") as reader, atomic_file(target) as writer:
        shutil.copyfileobj(reader, writer, 1024 * 1024)


def read_json(root, filename):
    return json.loads((root / filename).read_text(encoding="utf-8"))


def import_archive(archive, source, original_zip):
    source = source.resolve()
    original_zip = original_zip.resolve()
    if source == archive.root or source.is_relative_to(archive.root):
        raise ArchiveError("Import the original snapshot from outside the destination archive.")
    data = read_json(source, "archive.json")
    manifest = read_json(source, "manifest.json")
    oldest, end = archive.settings.bounds()
    cutoff, collected = manifest["latest"], manifest["collected_at"]
    if manifest["schema_version"] != 2 or manifest["channel_id"] != archive.settings.channel_id:
        raise ArchiveError("Legacy archive schema or channel does not match.")
    if not manifest["pagination_complete"] or not Decimal(oldest) < Decimal(cutoff) <= Decimal(end):
        raise ArchiveError("Legacy capture is incomplete or has a cutoff outside the configured semester.")
    if not manifest["include_zero"]:
        raise ArchiveError("The legacy first capture must include zero-reaction messages.")
    if any(not in_window(record["ts"], oldest, cutoff) for record in data["messages"]):
        raise ArchiveError("Legacy capture includes messages outside the configured window.")
    workspace = manifest["workspace"]
    host = urlsplit(workspace if "://" in workspace else f"https://{workspace}").hostname
    if not host:
        raise ArchiveError("Legacy capture has no valid workspace.")
    with ZipFile(original_zip) as zipped:
        for filename, expected in (("archive.json", data), ("manifest.json", manifest)):
            if json.loads(zipped.read(filename)) != expected:
                raise ArchiveError("Original ZIP and legacy snapshot records differ.")
    first = archive.run("first")
    if first and (not first["imported"] or first["cutoff"] != cutoff or archive.meta("workspace") != host):
        raise ArchiveError("The destination already has a different first capture.")
    if archive.run("final"):
        raise ArchiveError("A final capture already exists.")
    preserved = archive.root / "capture-first.zip"
    prior_digest = archive.meta("original_zip_sha256")
    zip_digest = digest(original_zip)
    if prior_digest and prior_digest != zip_digest:
        raise ArchiveError("Original ZIP conflicts with the already imported capture.")
    if preserved.exists() and digest(preserved) != zip_digest:
        raise ArchiveError("Existing capture-first.zip conflicts with the source ZIP.")
    if first:
        if not preserved.exists():
            copy_file(original_zip, preserved)
        if not (archive.root / "manifest.json").exists() or not (archive.root / "archive.json").exists():
            publish(archive, first, first["completed"])
        return

    failures = {error["file"]: error["error"] for error in manifest["errors"]}
    slack_receipts = read_json(source, "media-manifest.json")
    embedded_receipts = read_json(source, "embedded-media.json")
    verified = []
    for kind, entry in [("slack_file", item) for item in slack_receipts] + [
        ("embedded", item) for item in embedded_receipts
    ]:
        key = entry["id"] if kind == "slack_file" else url_key(entry["url"])
        receipt = {**entry, "id": key}
        if not valid_receipt(source, receipt):
            raise ArchiveError(f"Legacy media failed checksum verification: {kind} {key}")
        target = relative_file(archive.root, receipt["path"])
        if target.exists() and not valid_receipt(archive.root, receipt):
            raise ArchiveError(f"Existing media conflicts with legacy receipt: {kind} {key}")
        verified.append((kind, key, receipt, target))
    for kind, key, receipt, target in verified:
        if not target.exists():
            copy_file(relative_file(source, receipt["path"]), target)
            if not valid_receipt(archive.root, receipt):
                raise ArchiveError(f"Copied media failed checksum verification: {kind} {key}")
    if not preserved.exists():
        copy_file(original_zip, preserved)

    notices = set(data["service_notice_ids"])
    with archive.db:
        archive.set_meta("workspace", host)
        archive.set_meta("original_zip_sha256", zip_digest)
        archive.db.execute(
            "INSERT INTO runs (name, started, cutoff, history_done, completed, imported) "
            "VALUES ('first', ?, ?, 1, ?, 1)",
            (collected, cutoff, collected),
        )
        for old in data["messages"]:
            ts = old["ts"]
            record = {**old, "reactions_observed_at": collected, "service_notice": ts in notices,
                      "shared_to_channel": bool(old.get("thread_ts") and old.get("in_history"))}
            archive.db.execute("INSERT INTO messages VALUES (?, ?, ?, 'first', 0)", (ts, encode(record), collected))
            archive.db.execute("INSERT INTO observations VALUES ('first', ?, ?)",
                               (ts, int(bool(record.get("in_history")) or ts in notices)))
        archive.db.executemany(
            "INSERT INTO threads (run, parent, done) VALUES ('first', ?, ?)",
            ((ts, int(thread["complete"])) for ts, thread in data["threads"].items()),
        )
        for key, file in data["files"].items():
            register(archive, "slack_file", key, file.get("metadata") or {})
            if key in failures:
                archive.db.execute("UPDATE assets SET status = 'unavailable', error = ? WHERE kind = 'slack_file' AND key = ?",
                                   (failures[key], key))
        for kind, key, receipt, _ in verified:
            register(archive, kind, key, {"url": receipt["url"]} if kind == "embedded" else {})
            archive.db.execute("UPDATE assets SET status = 'downloaded', receipt = ? WHERE kind = ? AND key = ?",
                               (encode(receipt), kind, key))
    publish(archive, archive.run("first"), collected)
    LOG.info("Imported %s legacy messages and %s checksum-verified media receipts.", len(data["messages"]), len(verified))
