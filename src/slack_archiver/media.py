"""Discover assets and stream originals into a semester-local receipt index."""

import hashlib
from html import unescape
from ipaddress import ip_address
import json
import logging
import mimetypes
from pathlib import Path
import re
import socket
import time
from urllib.parse import urljoin, urlsplit

from .archive import ArchiveError, atomic_file, encode, relative_file, utcnow, valid_receipt
from .slack import SlackFailure, retry_delay


LOG = logging.getLogger("slack_archiver")
IMAGE_SUFFIXES = {".avif", ".bmp", ".gif", ".heic", ".jpeg", ".jpg", ".png", ".svg", ".webp"}
SLACK_FILE_HOST = "files.slack.com"
URL_PATTERN = re.compile(r"https?://[^\s<>|]+")
LEGACY_FILE_ID = re.compile(r"\(ID: (F[A-Z0-9]+)(?=[,)])")


def attached_file_ids(record):
    ids = [file["id"] for file in record.get("files") or []
           if isinstance(file, dict) and file.get("id")]
    for line in (record.get("source_text") or "").splitlines():
        if line.startswith("Files: "):
            ids.extend(LEGACY_FILE_ID.findall(line))
    return ids


class MediaFailure(ArchiveError):
    def __init__(self, code, transient=False):
        self.code = code
        self.transient = transient
        super().__init__(code)


def url_key(url):
    return hashlib.sha256(url.encode()).hexdigest()


def links_in(record):
    def image_fields(value):
        if isinstance(value, dict):
            if isinstance(value.get("image_url"), str):
                yield value["image_url"]
            if value.get("type") == "image" and isinstance(value.get("url"), str):
                yield value["url"]
            for child in value.values():
                yield from image_fields(child)
        elif isinstance(value, list):
            for child in value:
                yield from image_fields(child)

    linked = {unescape(url).rstrip(".,)") for url in URL_PATTERN.findall(record["text"] or "")}
    embedded = set(image_fields(record.get("attachments")))
    for raw in record.get("raw", {}).values():
        embedded.update(image_fields(raw.get("blocks")))
    for url in linked:
        try:
            if Path(urlsplit(url).path).suffix.lower() in IMAGE_SUFFIXES:
                embedded.add(url)
        except ValueError:
            pass
    return linked | {url for url in embedded if url.startswith(("http://", "https://"))}, embedded


def register(archive, kind, key, metadata):
    archive.db.execute(
        "INSERT INTO assets (kind, key, metadata) VALUES (?, ?, ?) ON CONFLICT(kind, key) "
        "DO UPDATE SET metadata = excluded.metadata WHERE excluded.metadata != '{}'",
        (kind, key, encode(metadata)),
    )


def mentioned_users(value):
    """Find mentions in message text, attachment text, and rich-text blocks."""
    if isinstance(value, str):
        return set(re.findall(r"<@([UW][A-Z0-9]+)(?:\|[^<>]*)?>", value))
    if isinstance(value, list):
        return set().union(*(mentioned_users(child) for child in value))
    if isinstance(value, dict):
        users = set()
        if value.get("type") == "user" and re.fullmatch(r"[UW][A-Z0-9]+", value.get("user_id") or ""):
            users.add(value["user_id"])
        for child in value.values():
            users.update(mentioned_users(child))
        return users
    return set()


def index_messages(archive):
    with archive.db:
        for record in archive.records():
            author = record.get("user")
            if author and re.fullmatch(r"[UW][A-Z0-9]+", author):
                register(archive, "profile", author, {})
            for user in mentioned_users(record):
                register(archive, "profile", user, {})
            for emoji in record["reactions"]:
                register(archive, "emoji", emoji, {})
            for file in record.get("files", []):
                if not isinstance(file, dict):
                    continue
                file_id = file.get("id") or ""
                if re.fullmatch(r"F[A-Z0-9]+", file_id):
                    register(archive, "slack_file", file_id, file)
            _, embedded = links_in(record)
            for url in embedded:
                if url.startswith(("http://", "https://")):
                    register(archive, "embedded", url_key(url), {"url": url})


def inspect_url(url):
    try:
        parts = urlsplit(url)
        if (parts.scheme not in {"https", "http"} or not parts.hostname
                or parts.username is not None or parts.password is not None
                or parts.port not in {None, 80, 443}):
            raise ValueError
        return parts
    except (ValueError, TypeError):
        raise MediaFailure("invalid_asset_url") from None


def public_host(parts):
    try:
        addresses = socket.getaddrinfo(parts.hostname, parts.port or (443 if parts.scheme == "https" else 80))
    except OSError:
        raise MediaFailure("asset_dns_error", transient=True) from None
    if not addresses or any(not ip_address(address[4][0]).is_global for address in addresses):
        raise MediaFailure("non_public_asset_host")


class Downloads:
    def __init__(self, token):
        import requests

        self.requests = requests
        self.session = requests.Session()
        self.session.trust_env = False
        self.token = token

    def close(self):
        self.session.close()

    def open(self, url, slack_file):
        # Check every hop and never let requests carry credentials across redirects.
        may_authenticate = slack_file
        for _ in range(6):
            parts = inspect_url(url)
            trusted = parts.hostname == SLACK_FILE_HOST and parts.scheme == "https" and parts.port in {None, 443}
            may_authenticate = may_authenticate and trusted
            if not may_authenticate:
                public_host(parts)
            headers = {"Accept-Encoding": "identity"}
            if may_authenticate:
                headers["Authorization"] = f"Bearer {self.token}"
            self.session.cookies.clear()
            response = self.session.get(url, stream=True, timeout=(15, 90), allow_redirects=False, headers=headers)
            if response.is_redirect:
                url = urljoin(url, response.headers["Location"])
                response.close()
                continue
            return response
        raise MediaFailure("too_many_asset_redirects")

    def save(self, archive, kind, key, url, metadata):
        for attempt in range(4):
            after = None
            try:
                with self.open(url, kind == "slack_file" and not metadata.get("is_external")) as response:
                    status = response.status_code
                    after = response.headers.get("Retry-After")
                    if status != 200:
                        raise MediaFailure(f"http_{status}", status == 429 or status >= 500)
                    return self.write(archive, kind, key, metadata, response)
            except self.requests.RequestException:
                failure = MediaFailure("asset_network_error", transient=True)
            except MediaFailure as exc:
                failure = exc
            if not failure.transient or attempt == 3:
                raise failure from None
            delay = retry_delay(after, attempt)
            LOG.info("Asset %s %s. Retrying in %ss.", kind, failure, delay)
            time.sleep(delay)

    @staticmethod
    def write(archive, kind, key, metadata, response):
        mime = response.headers.get("Content-Type", "").split(";")[0].strip().lower()
        image = kind in {"profile", "emoji", "embedded"}
        declared_size = metadata.get("size")
        original_html = (kind == "slack_file" and metadata.get("mimetype") == "text/html"
                         and isinstance(declared_size, int) and declared_size > 0)
        if ((mime == "text/html" and not original_html)
                or (image and mime and not mime.startswith("image/") and mime != "application/octet-stream")):
            raise MediaFailure("unexpected_asset_content_type")
        name = metadata.get("name") or metadata.get("title") or ""
        ext = Path(name).suffix.lower() or mimetypes.guess_extension(mime) or ""
        if not re.fullmatch(r"\.[a-z0-9]{1,12}", ext):
            ext = ""
        safe_key = key if re.fullmatch(r"[A-Za-z0-9_-]{1,120}", key) else url_key(key)
        path = f"media/{kind}/{safe_key}{ext}"
        checksum = hashlib.sha256()
        size = 0
        expected = response.headers.get("Content-Length", "")
        expected = int(expected) if expected.isdigit() and not response.headers.get("Content-Encoding") else None
        if kind == "slack_file" and isinstance(declared_size, int) and declared_size > 0:
            expected = declared_size
        with atomic_file(relative_file(archive.root, path)) as handle:
            for chunk in response.iter_content(1024 * 1024):
                if not chunk:
                    continue
                if (size == 0 and not original_html
                        and chunk.lstrip()[:32].lower().startswith((b"<!doctype html", b"<html"))):
                    raise MediaFailure("unexpected_asset_html")
                checksum.update(chunk)
                size += len(chunk)
                handle.write(chunk)
            if expected is not None and expected != size:
                raise MediaFailure("asset_size_mismatch", transient=True)
            if image and not size:
                raise MediaFailure("empty_image")
        return {"id": key, "path": path, "mime_type": mime, "original_name": name,
                "bytes": size, "sha256": checksum.hexdigest()}


class Assets:
    def __init__(self, archive, api, downloads):
        self.archive = archive
        self.api = api
        self.downloads = downloads
        self.emoji = None
        self.verified = set()

    def row(self, kind, key):
        return self.archive.db.execute("SELECT * FROM assets WHERE kind = ? AND key = ?", (kind, key)).fetchone()

    def cached(self, row):
        if row is None or not row["receipt"]:
            return None
        receipt = json.loads(row["receipt"])
        if receipt["path"] in self.verified or valid_receipt(self.archive.root, receipt):
            self.verified.add(receipt["path"])
            return receipt
        return None

    def update(self, kind, key, status, receipt=None, error=None, metadata=None):
        with self.archive.db:
            self.archive.db.execute(
                "UPDATE assets SET status = ?, receipt = COALESCE(?, receipt), error = ?, "
                "metadata = COALESCE(?, metadata), attempts = attempts + 1, attempted_at = ? "
                "WHERE kind = ? AND key = ?",
                (status, encode(receipt) if receipt else None, error, encode(metadata) if metadata else None,
                 utcnow().isoformat(), kind, key),
            )
        if receipt:
            self.verified.add(receipt["path"])

    def save(self, kind, key, url, metadata):
        if not url:
            raise MediaFailure("asset_url_missing")
        receipt = self.downloads.save(self.archive, kind, key, url, metadata)
        self.update(kind, key, "downloaded", receipt=receipt, metadata=metadata)
        return receipt

    def file(self, key, metadata):
        url = metadata.get("url_private_download") or metadata.get("url_private")
        if url:
            try:
                self.save("slack_file", key, url, metadata)
                return
            except MediaFailure as exc:
                if exc.code not in {"http_401", "http_403", "http_404", "unexpected_asset_html",
                                    "unexpected_asset_content_type"}:
                    raise
        file = self.api("files_info", file=key).get("file") or {}
        url = file.get("url_private_download") or file.get("url_private")
        self.save("slack_file", key, url, file)

    def profile(self, key):
        user = self.api("users_info", user=key).get("user") or {}
        profile = user.get("profile") or {}
        url = next((profile[f"image_{size}"] for size in ("original", 1024, 512, 192, 72)
                    if profile.get(f"image_{size}")), None)
        metadata = {
            "display_name": profile.get("display_name") or "",
            "real_name": profile.get("real_name") or user.get("real_name") or "",
            "username": user.get("name") or "",
        }
        # Identity must survive missing avatars and failed image downloads.
        with self.archive.db:
            self.archive.db.execute("UPDATE assets SET metadata = ? WHERE kind = 'profile' AND key = ?",
                                    (encode(metadata), key))
        self.save("profile", key, url, metadata)

    def reaction(self, key):
        if self.emoji is None:
            self.emoji = self.api("emoji_list").get("emoji", {})
        value = self.emoji.get(key)
        if not value:
            self.update("emoji", key, "no_custom_artwork")
            return
        canonical = key
        visited = {key}
        while value.startswith("alias:"):
            canonical = value.removeprefix("alias:")
            if canonical in visited:
                raise MediaFailure("emoji_alias_cycle")
            visited.add(canonical)
            value = self.emoji.get(canonical)
            if not value:
                self.update("emoji", key, "no_custom_artwork")
                return
        with self.archive.db:
            register(self.archive, "emoji", canonical, {})
        receipt = self.cached(self.row("emoji", canonical))
        if not receipt:
            receipt = self.save("emoji", canonical, value, {})
        if canonical != key:
            self.update("emoji", key, "downloaded", receipt={**receipt, "id": key, "alias_of": canonical})

    def collect(self):
        index_messages(self.archive)
        rows = self.archive.db.execute("SELECT * FROM assets ORDER BY kind, key").fetchall()
        for index, row in enumerate(rows, 1):
            kind, key = row["kind"], row["key"]
            if index == 1 or index % 25 == 0:
                LOG.info("Checking asset %s/%s.", index, len(rows))
            if row["status"] == "no_custom_artwork" or self.cached(self.row(kind, key)):
                continue
            metadata = json.loads(row["metadata"])
            try:
                if kind == "slack_file":
                    self.file(key, metadata)
                elif kind == "profile":
                    self.profile(key)
                elif kind == "emoji":
                    self.reaction(key)
                else:
                    self.save(kind, key, metadata.get("url"), metadata)
            except (SlackFailure, MediaFailure) as exc:
                self.update(kind, key, "unavailable", error=exc.code)
                LOG.warning("Asset %s %s: %s", kind, key, exc.code)
