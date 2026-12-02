"""Noninteractive entry points for scaffolding, capture, import, and validation."""

import argparse
from decimal import Decimal
import logging
import os
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import tomllib
from zipfile import BadZipFile

from .archive import Archive, ArchiveError, Settings, slack_time, utcnow, write_json
from .awards import run_awards
from .collect import bind_workspace, collect_history, collect_threads, start_run
from .export import VIDEO_RETRIES, build, publish, summarize
from .legacy import import_archive
from .media import Assets, Downloads, MediaFailure
from .slack import Slack, SlackFailure


LOG = logging.getLogger("slack_archiver")
FIELDS = ("channel_id", "semester_start", "semester_end", "timezone")


def settings_flags(parser):
    for item in FIELDS:
        parser.add_argument("--" + item.replace("_", "-"))


def settings_from(parser, args, config):
    selected = {field: getattr(args, field, None) for field in FIELDS}
    if config:
        if any(value is not None for value in selected.values()):
            parser.error("Supply a TOML file or the settings flags.")
        return Settings.read(config)
    return Settings.parse({key: value for key, value in selected.items() if value is not None})


def credentials():
    token = os.environ.get("SLACK_BOT_TOKEN", "").strip()
    if not token:
        raise ArchiveError("SLACK_BOT_TOKEN is required for this action. Supply it in the environment or with uv --env-file.")
    if not token.startswith("xoxb-") or any(char.isspace() for char in token):
        raise ArchiveError("SLACK_BOT_TOKEN must be a Slack bot token.")
    return token


def status(archive, run):
    manifest = archive.root / "manifest.json"
    export = archive.root / f"capture-{run['name']}.zip"
    if not manifest.is_file() or not export.is_file():
        raise ArchiveError("Completed capture is missing its manifest or ZIP.")
    print(f"Manifest: {manifest}\nExport: {export}")


def capture(archive, token_for=credentials, api_factory=Slack, downloads_factory=Downloads):
    first = archive.run("first")
    final = archive.run("final")
    instant = utcnow()
    if final and final["completed"]:
        status(archive, final)
        return
    if first and first["completed"] and not final:
        _, semester_end = archive.settings.bounds()
        if Decimal(slack_time(instant)) < Decimal(semester_end):
            status(archive, first)
            return
    name = "final" if first and first["completed"] else "first"
    token = token_for()
    api = api_factory(token)
    bind_workspace(archive, api)
    run = archive.run(name) or start_run(archive, name, instant)
    LOG.info("Collecting %s capture through the saved cutoff %s.", name, run["cutoff"])
    try:
        collect_history(archive, api, run)
        collect_threads(archive, api, run)
        downloads = downloads_factory(token)
        try:
            Assets(archive, api, downloads).collect()
        finally:
            downloads.close()
    except ArchiveError:
        publish(archive, archive.run(name))
        raise
    completed = utcnow().isoformat()
    manifest = publish(archive, archive.run(name), completed, package=True)
    with archive.db:
        archive.db.execute("UPDATE runs SET completed = ? WHERE name = ?", (completed, name))
    summarize(manifest)
    status(archive, archive.run(name))


def compare_overlap(archive, api, first):
    report = {}
    with TemporaryDirectory() as folder, Archive(Path(folder), archive.settings) as probe:
        with probe.db:
            probe.set_meta("workspace", archive.meta("workspace"))
        run = start_run(probe, "check", cutoff=first["cutoff"])
        collect_history(probe, api, run)
        collect_threads(probe, api, run)
        fresh = {record["ts"]: record for record in probe.records()}
        oldest_visible = probe.db.execute(
            "SELECT ts FROM observations WHERE history = 1 ORDER BY CAST(ts AS REAL) LIMIT 1"
        ).fetchone()
        if oldest_visible:
            lower = Decimal(oldest_visible[0])
            old_ids = {
                row["ts"] for row in archive.db.execute("SELECT ts FROM observations WHERE run = 'first'")
                if Decimal(row["ts"]) >= lower
            }
            new_ids = {ts for ts in fresh if Decimal(ts) >= lower}
            old_only = sorted(old_ids - new_ids, key=Decimal)
            new_only = sorted(new_ids - old_ids, key=Decimal)
            report["overlap"] = {
                "oldest_visible_history": oldest_visible[0], "shared": len(old_ids & new_ids),
                "legacy_only": old_only, "slack_only": new_only,
                "legacy_only_replies_with_unseen_parent": [
                    record["ts"] for record in archive.records()
                    if record["ts"] in set(old_only) and record.get("thread_ts") not in fresh
                    and record.get("thread_ts")
                ],
            }
        else:
            report["overlap"] = None
        replies = {}
        for record in fresh.values():
            if record.get("thread_ts"):
                parent = record["thread_ts"]
                replies[parent] = replies.get(parent, 0) + 1
        complete = probe.db.execute("SELECT parent FROM threads WHERE done = 1 ORDER BY parent")
        report["multi_reply_thread"] = next(
            ({"parent_ts": row[0], "replies": replies[row[0]]} for row in complete
             if row[0] in fresh and replies.get(row[0], 0) > 1), None,
        )
        report["incomplete_probe_threads"] = [
            {"parent_ts": row[0], "reason": row[1]} for row in probe.db.execute(
                "SELECT parent, error FROM threads WHERE done = 0 ORDER BY parent"
            )
        ]

    return report


def verify_original_video(archive, api, token, assets):
    recovered = next((assets.get(("slack_file", key)) for key in VIDEO_RETRIES
                      if ("slack_file", key) in assets), None)
    if recovered:
        return recovered
    video = next((asset for asset in reversed(list(assets.values()))
                  if asset["kind"] == "slack_file" and asset["mime_type"].startswith("video/")), None)
    if not video:
        return {"reason": "no_original_video_to_probe"}
    key = video["id"]
    downloads = Downloads(token)
    try:
        with TemporaryDirectory() as folder, Archive(Path(folder), archive.settings) as probe:
            file = api("files_info", file=key)["file"]
            url = file.get("url_private_download") or file.get("url_private")
            if not url:
                return {"id": key, "reason": "asset_url_missing"}
            retrieved = downloads.save(probe, "slack_file", key, url, file)
            return {"id": key, "bytes": retrieved["bytes"], "sha256": retrieved["sha256"],
                    "matches_saved_original": retrieved["sha256"] == video["sha256"]}
    except (SlackFailure, MediaFailure) as exc:
        return {"id": key, "reason": exc.code}
    finally:
        downloads.close()


def acceptance_check(archive):
    first = archive.run("first")
    if not first or not first["completed"]:
        raise ArchiveError("Complete or import the first capture before running check.")
    token = credentials()
    api = Slack(token)
    bind_workspace(archive, api)

    report = {"checked_at": utcnow().isoformat(), "cutoff": first["cutoff"]}
    try:
        report.update(compare_overlap(archive, api, first))
    except SlackFailure as exc:
        LOG.error("Overlap probe: %s", exc)
        report["overlap_error"] = str(exc)

    downloads = Downloads(token)
    try:
        Assets(archive, api, downloads).collect()
    finally:
        downloads.close()
    manifest, _ = build(archive, archive.run("final") or first)
    assets = {(asset["kind"], asset["id"]): asset for asset in manifest["assets"]}
    unavailable = {(asset["kind"], asset["id"]): asset for asset in manifest["unavailable_files"]}
    report["original_video"] = verify_original_video(archive, api, token, assets)
    report["profile_photo"] = next((asset for asset in assets.values() if asset["kind"] == "profile"), None)
    report["custom_emoji"] = {key: assets.get(("emoji", key)) or unavailable.get(("emoji", key))
                             for key in ("omegalul", "zodiac_charlie")}
    report["previously_oversized_videos"] = {
        key: assets.get(("slack_file", key)) or unavailable.get(("slack_file", key)) for key in VIDEO_RETRIES
    }
    path = archive.root / "acceptance-check.json"
    write_json(path, report)
    print(f"Acceptance report: {path}")
    emoji_ok = all(asset and "sha256" in asset for asset in report["custom_emoji"].values())
    if not (report.get("overlap") and report.get("multi_reply_thread") and emoji_ok
            and report["profile_photo"] and "sha256" in report["original_video"]
            and report["original_video"].get("matches_saved_original", True)):
        raise ArchiveError("Some live acceptance checks are incomplete. See the acceptance report.")


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    parser = argparse.ArgumentParser(
        prog="slack-archiver", description="Capture or resume a semester Slack archive.",
        epilog="Additional commands: init, import-legacy, check, awards. Run a command with --help for its usage.",
    )
    if arguments and arguments[0] in {"init", "import-legacy", "check", "awards"}:
        action = arguments.pop(0)
        parser.prog += f" {action}"
        if action == "awards":
            parser.description = "Calculate awards from a saved Slack archive."
            parser.epilog = None
            parser.add_argument("snapshot", type=Path, help="Path to archive.json")
            parser.add_argument("--rules", type=Path, help="TOML award definitions")
            parser.add_argument("--brother-map", type=Path,
                                help="Local brother mapping JSON (default: brother-mapping.json beside snapshot)")
            parser.add_argument("--award", action="append", help="Award name to display (repeatable)")
            output = parser.add_mutually_exclusive_group()
            output.add_argument("--json", action="store_true", help="Emit machine-readable results")
            output.add_argument("--presentation", type=Path, metavar="DIRECTORY",
                                help="Build a static awards show and stats explorer")
            output.add_argument("--interactive", action="store_true", help="Browse awards by number")
        elif action == "init":
            parser.add_argument("directory", help="Archive name under archives/, or an explicit path")
            parser.add_argument("--config", type=Path)
            settings_flags(parser)
        else:
            parser.add_argument("config", type=Path)
            if action == "import-legacy":
                parser.add_argument("source", type=Path)
                parser.add_argument("--zip", required=True, type=Path, dest="zip_path")
    else:
        action = "capture"
        parser.add_argument("config", nargs="?", type=Path)
        parser.add_argument("--archive-dir", type=Path)
        settings_flags(parser)
    args = parser.parse_args(arguments)

    try:
        if action == "awards":
            run_awards(args)
        elif action == "init":
            settings = settings_from(parser, args, args.config)
            directory = Path(args.directory)
            if "/" not in args.directory:
                if args.directory in {"", ".", ".."}:
                    parser.error("Supply an archive name or an explicit directory path.")
                directory = Path("archives") / directory
            with Archive(directory, settings) as archive:
                print(archive.root / "archive.toml")
        elif action == "capture":
            if (args.config is None) == (args.archive_dir is None):
                parser.error("Supply either archive.toml or --archive-dir with the semester settings.")
            settings = settings_from(parser, args, args.config)
            root = args.config.resolve().parent if args.config else args.archive_dir
            with Archive(root, settings) as archive:
                capture(archive)
        else:
            settings = Settings.read(args.config)
            with Archive(args.config.resolve().parent, settings) as archive:
                if action == "import-legacy":
                    import_archive(archive, args.source, args.zip_path)
                    status(archive, archive.run("first"))
                else:
                    acceptance_check(archive)
        return 0
    except (ArchiveError, OSError, sqlite3.Error, tomllib.TOMLDecodeError, BadZipFile, ImportError) as exc:
        LOG.error("%s", exc)
        return 1
    except KeyboardInterrupt:
        LOG.warning("Interrupted. Run the same command to resume committed capture progress.")
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
