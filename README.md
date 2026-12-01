# Slack Archiver

This CLI captures a Slack channel into a local semester directory. Each completed capture has a ZIP with `archive.json`, `manifest.json`, and checksum-verified media. The SQLite database and media directory let the next invocation resume work or finish the semester. The project works on macOS and Linux with `uv`.

## Fall 2026

`archives/fall-2026/archive.toml` is set up for #shitpost, starting August 19 in America/New_York. It uses December 15 from the plan as the provisional inclusive semester end. The November 13 connector snapshot is the completed first capture. `archives/fall-2026/capture-first.zip` is a byte-for-byte copy of the original ZIP.

Provision the bot token locally in `~/.config/slack-archiver/credentials.env` with mode `600`. Store one dotenv assignment, `SLACK_BOT_TOKEN=<bot token>`. Alternatively, have the launcher inject `SLACK_BOT_TOKEN` directly into the environment.

Run the live check once Slack and PyPI are reachable.

```sh
uv run --locked --env-file ~/.config/slack-archiver/credentials.env \
  slack-archiver check archives/fall-2026/archive.toml
```

The check compares the visible overlap before any message merge, probes threads, verifies a live original video download, and tries the media that the connector skipped. Results go in `archives/fall-2026/acceptance-check.json`. Any assets it recovers go into the semester's media cache for the final capture.

Use the same command on the first run, on resume, and after the configured final day.

```sh
uv run --locked --env-file ~/.config/slack-archiver/credentials.env \
  slack-archiver archives/fall-2026/archive.toml
```

Before the end of the semester, a completed first capture reports its manifest and ZIP paths. After the end, it starts the final capture and refreshes messages still visible to Slack. The manifest records unavailable files, incomplete threads, any interval with no overlapping channel history, and which capture supplied each record's reaction counts. Archived records beyond Slack's visible history remain available with their last observed counts.

## Scaffold a semester

A bare archive name creates a folder under `archives/` in the current working directory. Use a path such as `./custom/fall-2026` to choose another location. Both settings forms work without Slack credentials.

```sh
uv run --locked slack-archiver init fall-2026 \
  --channel-id CSEENFRFE --semester-start 2026-08-19 \
  --semester-end 2026-12-15 --timezone America/New_York

uv run --locked slack-archiver init fall-2026 --config semester-settings.toml
```

To open an archive using flags, replace the TOML argument with `--archive-dir archives/fall-2026` and the same four settings flags. Matching settings preserve existing state. To move an archive, move its entire directory.

To reproduce the legacy import from the original snapshot after scaffolding a fresh directory, run:

```sh
uv run --locked slack-archiver import-legacy archives/fall-2026/archive.toml \
  archives/shitpost-full-2026-11-13 --zip archives/shitpost-full-2026-11-13.zip
```

Run the local tests with `uv run --locked python -m unittest discover -s tests -v`.
