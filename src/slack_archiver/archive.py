"""Configuration, on-disk state, and atomic filesystem writes."""

from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
import tomllib
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


class ArchiveError(Exception):
    pass


@dataclass(frozen=True)
class Settings:
    channel_id: str
    semester_start: date
    semester_end: date
    timezone: str

    @classmethod
    def parse(cls, data):
        fields = set(cls.__dataclass_fields__)
        if set(data) != fields:
            missing = ", ".join(sorted(fields - set(data))) or "none"
            unknown = ", ".join(sorted(set(data) - fields)) or "none"
            raise ArchiveError(f"Configuration fields missing: {missing}. Unknown: {unknown}.")
        channel = data["channel_id"]
        if not isinstance(channel, str) or not re.fullmatch(r"[CGD][A-Z0-9]+", channel):
            raise ArchiveError("channel_id must be a Slack conversation ID.")
        dates = []
        for name in ("semester_start", "semester_end"):
            value = str(data[name])
            try:
                parsed = date.fromisoformat(value)
                if value != parsed.isoformat():
                    raise ValueError
            except ValueError:
                raise ArchiveError(f"{name} must be a date in YYYY-MM-DD format.") from None
            dates.append(parsed)
        if dates[1] < dates[0] or dates[1] == date.max:
            raise ArchiveError("semester_end must be on or after semester_start and allow a following day.")
        zone = data["timezone"]
        try:
            if not isinstance(zone, str):
                raise ValueError
            ZoneInfo(zone)
        except (ZoneInfoNotFoundError, ValueError):
            raise ArchiveError("timezone must be an IANA timezone such as America/New_York.") from None
        return cls(channel, *dates, zone)

    @classmethod
    def read(cls, path):
        with path.open("rb") as handle:
            return cls.parse(tomllib.load(handle))

    def mapping(self):
        return {key: str(value) for key, value in vars(self).items()}

    def toml(self):
        return (
            f"channel_id = {json.dumps(self.channel_id)}\n"
            f"semester_start = {self.semester_start}\n"
            f"semester_end = {self.semester_end}\n"
            f"timezone = {json.dumps(self.timezone)}\n"
        )

    def bounds(self):
        zone = ZoneInfo(self.timezone)
        start = datetime.combine(self.semester_start, time.min, zone)
        end = datetime.combine(self.semester_end + timedelta(days=1), time.min, zone)
        return slack_time(start), slack_time(end)


def utcnow():
    return datetime.now(timezone.utc)


def slack_time(instant):
    delta = instant.astimezone(timezone.utc) - datetime(1970, 1, 1, tzinfo=timezone.utc)
    return f"{delta.days * 86400 + delta.seconds}.{delta.microseconds:06}"


def as_datetime(timestamp):
    epoch = datetime(1970, 1, 1, tzinfo=timezone.utc)
    return epoch + timedelta(microseconds=int(Decimal(timestamp) * 1_000_000))


def in_window(ts, oldest, cutoff):
    return Decimal(oldest) <= Decimal(ts) < Decimal(cutoff)


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


@contextmanager
def atomic_file(target):
    target.parent.mkdir(parents=True, exist_ok=True)
    descriptor, name = tempfile.mkstemp(dir=target.parent, prefix=".part-")
    temporary = Path(name)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            yield handle
            handle.flush()
            os.fsync(handle.fileno())
        temporary.replace(target)
        directory = os.open(target.parent, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        temporary.unlink(missing_ok=True)


def write_json(target, value):
    with atomic_file(target) as handle:
        handle.write((json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode())


def digest(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def relative_file(root, name):
    path = Path(name)
    if path.is_absolute() or ".." in path.parts or path.parts[:1] != ("media",):
        raise ArchiveError("Invalid media path in archive receipt.")
    candidate = root / path
    if not candidate.resolve().is_relative_to((root / "media").resolve()):
        raise ArchiveError("Media path escapes the archive.")
    return candidate


def valid_receipt(root, receipt):
    path = relative_file(root, receipt["path"])
    return path.is_file() and path.stat().st_size == receipt["bytes"] and digest(path) == receipt["sha256"]


SCHEMA = """
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE runs (
    name TEXT PRIMARY KEY, started TEXT NOT NULL, cutoff TEXT NOT NULL,
    cursor TEXT NOT NULL DEFAULT '', bound TEXT, history_done INTEGER NOT NULL DEFAULT 0,
    history_error TEXT, completed TEXT, imported INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE messages (
    ts TEXT PRIMARY KEY, record TEXT NOT NULL, observed TEXT NOT NULL,
    origin TEXT NOT NULL, rank INTEGER NOT NULL
);
CREATE TABLE observations (
    run TEXT NOT NULL, ts TEXT NOT NULL, history INTEGER NOT NULL,
    PRIMARY KEY (run, ts)
);
CREATE TABLE threads (
    run TEXT NOT NULL, parent TEXT NOT NULL, cursor TEXT NOT NULL DEFAULT '',
    bound TEXT, done INTEGER NOT NULL DEFAULT 0, error TEXT,
    PRIMARY KEY (run, parent)
);
CREATE TABLE assets (
    kind TEXT NOT NULL, key TEXT NOT NULL, metadata TEXT NOT NULL,
    receipt TEXT, status TEXT NOT NULL DEFAULT 'pending', error TEXT,
    attempts INTEGER NOT NULL DEFAULT 0, attempted_at TEXT,
    PRIMARY KEY (kind, key)
);
"""


class Archive:
    def __init__(self, root, settings):
        self.root = root.resolve()
        self.settings = settings
        self.db = None

    def validate_paths(self):
        config = self.root / "archive.toml"
        database = self.root / "archive.sqlite3"
        media = self.root / "media"
        for path in (config, database, media):
            if path.is_symlink():
                raise ArchiveError(f"Archive path is a symbolic link: {path}")
        if config.exists() and Settings.read(config) != self.settings:
            raise ArchiveError(f"Configuration conflicts with {config}.")
        if media.exists() and not media.is_dir():
            raise ArchiveError(f"Expected a directory at {media}.")
        if not database.exists():
            if media.exists() and any(media.iterdir()):
                raise ArchiveError(f"Existing media has no archive database: {media}")
            for name in ("manifest.json", "archive.json", "capture-first.zip", "capture-final.zip"):
                if (self.root / name).exists() or (self.root / name).is_symlink():
                    raise ArchiveError(f"Existing output has no archive database: {self.root / name}")
        return config, database, media

    def __enter__(self):
        self.validate_paths()
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.lock = (self.root / ".archive.lock").open("a")
        try:
            fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            self.lock.close()
            raise ArchiveError(f"Archive is already in use: {self.root}") from None
        try:
            config, database, media = self.validate_paths()
            if database.exists():
                self.db = sqlite3.connect(f"{database.as_uri()}?mode=rw", uri=True)
                self.db.row_factory = sqlite3.Row
                if self.meta("format") != 1 or self.meta("settings") != self.settings.mapping():
                    raise ArchiveError(f"Settings or format conflict with {database}.")
            else:
                # Publish the initialized DB as a unit so interruption cannot leave a half-built schema.
                with tempfile.TemporaryDirectory(dir=self.root) as folder:
                    temporary = Path(folder) / database.name
                    connection = sqlite3.connect(temporary)
                    try:
                        connection.executescript(SCHEMA)
                        with connection:
                            connection.executemany("INSERT INTO meta VALUES (?, ?)", [
                                ("format", "1"), ("settings", encode(self.settings.mapping())),
                            ])
                    finally:
                        connection.close()
                    temporary.replace(database)
                self.db = sqlite3.connect(database)
                self.db.row_factory = sqlite3.Row
            if not config.exists():
                with atomic_file(config) as handle:
                    handle.write(self.settings.toml().encode())
            media.mkdir(exist_ok=True)
            return self
        except BaseException:
            self.__exit__(None, None, None)
            raise

    def __exit__(self, *_):
        if self.db is not None:
            self.db.close()
        self.lock.close()

    def meta(self, key):
        row = self.db.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
        return json.loads(row[0]) if row else None

    def set_meta(self, key, value):
        self.db.execute("INSERT OR REPLACE INTO meta VALUES (?, ?)", (key, encode(value)))

    def run(self, name):
        return self.db.execute("SELECT * FROM runs WHERE name = ?", (name,)).fetchone()

    def records(self):
        rows = self.db.execute("SELECT record FROM messages ORDER BY CAST(ts AS REAL)")
        return [json.loads(row[0]) for row in rows]
