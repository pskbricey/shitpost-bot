"""Build the static awards show and stats explorer."""

from hashlib import sha256
from importlib.resources import files
import json
import re
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from datetime import datetime
from zoneinfo import ZoneInfo

from .archive import ArchiveError, atomic_file, valid_receipt
from .media import attached_file_ids, links_in, url_key
from .collect import BROADCAST, NOTICES, is_deleted_placeholder


IMAGE_TYPES = {"image/avif", "image/gif", "image/jpeg", "image/png", "image/webp", "image/bmp"}
VIDEO_TYPES = {"video/mp4", "video/webm", "video/quicktime"}


def activity_posts(snapshot):
    """Export the canonical channel post pool, without duplicating broadcasts."""
    messages = snapshot["messages"]
    rows = messages.values() if isinstance(messages, dict) else messages
    by_ts = {row["ts"]: row for row in rows}
    zone = ZoneInfo((snapshot.get("manifest") or {}).get("timezone") or "UTC")
    posts = []
    for row in sorted(by_ts.values(), key=lambda row: float(row["ts"])):
        if row.get("service_notice") or row.get("subtype") in NOTICES | {"slackbot_response"} or is_deleted_placeholder(row):
            continue
        if row.get("thread_ts") and not row.get("shared_to_channel") and row.get("subtype") not in BROADCAST:
            continue
        reactions = row.get("reactions") or {}
        permalink = row.get("permalink")
        posts.append({
            "ts": row["ts"], "user": row.get("user"), "name": row.get("name"),
            "day": datetime.fromtimestamp(float(row["ts"]), zone).date().isoformat(),
            "omegaluls": reactions.get("omegalul", 0),
            "charlies": reactions.get("zodiac_charlie", 0),
            "total_reactions": sum(reactions.values()),
            "caption": row.get("text") or "",
            "permalink": permalink if permalink and urlsplit(permalink).scheme == "https" else None,
        })
    return posts


def image_bytes(path, kind, mime):
    sips = shutil.which("sips") if kind == "profile" else None
    if sips:
        with TemporaryDirectory() as directory:
            thumb = Path(directory) / "avatar.jpg"
            process = subprocess.run(
                [sips, "-Z", "96", "-s", "format", "jpeg", str(path), "--out", str(thumb)],
                capture_output=True,
            )
            if process.returncode == 0 and thumb.is_file():
                return "image/jpeg", thumb.read_bytes()
    return mime, path.read_bytes()


def write_presentation(output, snapshot_path, snapshot, result, rules):
    manifest = snapshot.get("manifest") or {}
    receipts = {(asset["kind"], asset["id"]): asset for asset in manifest.get("assets", [])}
    messages = snapshot["messages"]
    if isinstance(messages, dict):
        messages = messages.values()
    by_ts = {row["ts"]: row for row in messages}
    assets = {}

    def include_asset(kind, identifier):
        key = f"{kind}/{identifier}"
        if key in assets:
            return key
        receipt = receipts.get((kind, identifier))
        if not receipt or receipt.get("mime_type") not in IMAGE_TYPES | VIDEO_TYPES:
            return None
        root = snapshot_path.parent.resolve()
        path = (root / receipt["path"]).resolve()
        if not path.is_relative_to(root) or not valid_receipt(root, receipt):
            return None
        mime, contents = image_bytes(path, kind, receipt["mime_type"])
        suffix = ".jpg" if mime != receipt["mime_type"] else path.suffix
        suffix = suffix if re.fullmatch(r"\.[a-zA-Z0-9]{2,8}", suffix) else ""
        relative = f"assets/{sha256(contents).hexdigest()}{suffix}"
        target = output / relative
        if not target.is_file():
            with atomic_file(target) as handle:
                handle.write(contents)
        assets[key] = {"url": relative, "mime": mime}
        return key

    def show_row(row):
        user = row.get("user")
        entry = {"name": row.get("name") or user or "Unknown", "user": user,
                 "avatar": include_asset("profile", user),
                 "rank": row["rank"], "score": row["score"]}
        for key in ("redemption_averages", "reply_omegaluls", "parent_omegaluls",
                    "window_hours", "run_start", "run_end", "messages", "charlie_dominated",
                    "omegaluls", "charlies"):
            if key in row:
                entry[key] = row[key]
        if "run_posts" in row:
            entry["run_posts"] = [dict(show_row(dict(post, rank=index, score=post["charlies"])),
                                       charlies=post["charlies"], omegaluls=post["omegaluls"])
                                  for index, post in enumerate(row["run_posts"], 1)]
        if "ts" in row:
            source = by_ts[row["ts"]]
            _, embedded = links_in(source)
            attachments = [include_asset("slack_file", identifier)
                           for identifier in attached_file_ids(source)]
            attachments.extend(include_asset("embedded", url_key(url)) for url in sorted(embedded))
            caption = source.get("text") or ""
            for url in embedded:
                if f"embedded/{url_key(url)}" in assets:
                    caption = caption.replace(f"<{url}>", "").replace(url, "")
            for emoji in set(re.findall(r":([a-z0-9_+\-]+):", caption, re.IGNORECASE)):
                include_asset("emoji", emoji)
            permalink = source.get("permalink")
            reactions = source.get("reactions") or {}
            entry["message"] = {
                "caption": caption.strip(),
                "timestamp": float(source["ts"]),
                "is_reply": bool(source.get("thread_ts")),
                "images": list(dict.fromkeys(key for key in attachments if key)),
                "permalink": permalink if permalink and urlsplit(permalink).scheme == "https" else None,
                "reactions": [{"name": name, "count": count, "image": include_asset("emoji", name)}
                              for name, count in sorted(reactions.items(), key=lambda pair: -pair[1])],
            }
        return entry

    data = {
        "period": [manifest.get("semester_start"), manifest.get("semester_end")],
        "captured": manifest.get("effective_cutoff") or manifest.get("collected_at"),
        "timezone": manifest.get("timezone") or "UTC",
        "summary": result["summary"],
        "pledge_classes": result.get("pledge_classes", []),
        "activity": activity_posts(snapshot),
        "brothers": [dict(row, avatar=include_asset("profile", row["user"])) for row in result["brothers"]],
        "awards": [{"name": rule.name, "description": rule.description,
                    "nominations": rule.nominations,
                    "nominees": [show_row(row) for row in sorted(
                        result.get("nominations", {}).get(rule.name, []),
                        key=lambda row: sha256(f'{rule.name}:{row.get("ts") or row.get("user")}'.encode()).digest())],
                    "scope": rule.scope, "metric": rule.metric,
                    "emojis": rule.emojis, "order": rule.order, "min_messages": rule.min_messages,
                    "window_hours": rule.window_hours,
                    "rows": [show_row(row) for row in result["awards"][rule.name]]}
                   for rule in rules],
        "assets": assets,
    }
    payload = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    with atomic_file(output / "awards.json") as handle:
        handle.write(payload.encode("utf-8"))
    resources = files(__package__)
    for source_name, output_name in (
        ("presentation.css", "presentation.css"),
        ("presentation.js", "presentation.js"),
        ("emoji.js", "emoji.js"),
        ("emoji-LICENSE.txt", "emoji-LICENSE.txt"),
        ("presentation.html", "index.html"),
    ):
        with atomic_file(output / output_name) as handle:
            handle.write(resources.joinpath(source_name).read_bytes())
