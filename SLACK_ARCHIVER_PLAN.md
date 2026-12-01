# Standalone Slack Archiver

Build a portable command-line tool that exports the private `#shitpost` channel to disk using the Slack Web API. It should run on demand on macOS or Linux, resume interrupted runs, and report what it captured and what was unavailable. An agent can monitor the run and verify the results through progress logs and the final manifest.

## Implementation stack and packaging

Build a synchronous, single-process Python CLI. Use the official Slack SDK (`slack_sdk.WebClient`) for API calls, `argparse` for commands, and `tomllib` for configuration. Use `sqlite3` to commit each page’s records and next cursor in one transaction. Stream downloads with `requests` into temporary files, hash the bytes with `hashlib`, and use `pathlib` to rename completed files before recording receipts. Generate JSON and ZIP exports with `json` and `zipfile`.

Manage the project with `uv`. Declare Python 3.11+ compatibility, dependencies, and the installed `slack-archiver` entry point in `pyproject.toml`. Commit `uv.lock` and a `.python-version` containing the exact Python 3.12 patch release tested during implementation. On macOS and Linux, run from the repository with `uv run --locked`. This provisions the selected interpreter as needed and reuses the project’s local `.venv` across semesters.

## Agent invocation and credentials

Read `SLACK_BOT_TOKEN` from the process environment. A launcher can inject it directly, or the operator can provision a per-machine file at `~/.config/slack-archiver/credentials.env` with mode `600` and one dotenv assignment, `SLACK_BOT_TOKEN=<bot-token>`. Keep credentials outside the repository and semester archives. Exclude secret values from command arguments, logs, checkpoints, and exports.

From the project root, collect or resume using the same command:

```sh
uv run --locked --env-file ~/.config/slack-archiver/credentials.env \
  slack-archiver archives/fall-2026/archive.toml
```

When the launcher supplies the token, omit `--env-file`. Offline scaffolding also works through `uv run --locked slack-archiver init` with the arguments below once the Python environment is provisioned.

## Scaffold a semester archive

Before the first capture, an agent can create a ready-to-run directory with one noninteractive command. The end date here is illustrative.

```sh
slack-archiver init fall-2026 --channel-id CSEENFRFE --semester-start 2026-08-19 --semester-end 2026-12-15 --timezone America/New_York
```

Alternatively, use `slack-archiver init fall-2026 --config semester-settings.toml` to scaffold from a written configuration. Validate all settings before creating files. Resolve bare names under `archives/` in the current working directory. Create the directory, write the validated settings to `archive.toml`, initialize the empty `archive.sqlite3` database, and create `media/`. Print the config path and exit. Initialization works offline without a token. The first capture sets its cutoff when collection begins and produces the first manifest and ZIP.

Repeat initialization with matching settings safely, preserving existing files and capture progress. If settings conflict or an existing path would be overwritten, exit nonzero and identify the conflict. After initialization, use `slack-archiver archives/fall-2026/archive.toml` for collection and resume.

## Two runs per semester

Keep one directory per semester. Run `slack-archiver archives/fall-2026/archive.toml` for either capture or to resume. Supply a written TOML file or pass the equivalent parameters directly. For example, `slack-archiver --archive-dir archives/fall-2026 --channel-id CSEENFRFE --semester-start 2026-08-19 --semester-end 2026-12-15 --timezone America/New_York` selects the same archive. Accept one input form per invocation. Run unattended and exit nonzero with a diagnostic for missing or invalid required inputs. Example configuration (the end date is illustrative):

```toml
channel_id = "CSEENFRFE"
semester_start = 2026-08-19
semester_end = 2026-12-15
timezone = "America/New_York"
```

Resolve archive paths relative to the TOML directory or the supplied archive directory so the command works from any working directory. Store messages, workspace identity, run history, checkpoints, and asset receipts in `archive.sqlite3`. Stream media into `media/` and save relative paths. Keep credentials outside the archive directory. Move the directory as a unit. On reopening, compare the configured channel, dates, and timezone with the settings saved for the capture. Report a mismatch before writing to an existing archive.

On each collection invocation, the CLI reads the saved capture state and compares the current time with the end of the configured semester to select the action below.

| Archive state | Action when opened |
|---|---|
| New | Save settings and begin the first capture. |
| Interrupted | Resume pending work with the saved cutoff, even if the semester has since ended. |
| First capture complete | Before the end date has passed, show status. Afterward, begin the final capture. |
| Final capture complete | Show the manifest and export location. |

> **Operator note.** Allow enough time for the first capture to finish before the oldest semester messages reach the 90-day retention limit. Run the same command again after the semester ends.

The final capture scans all still-visible semester history, including the overlap, to collect late replies and changed reactions. Merge observations into the same semester archive and keep the first run’s packaged snapshot. For fall 2026, import the November 13 archive as the completed first capture, preserving its cutoff and media receipts.

Use the newer complete reaction counts on overlap, including decreases to zero. Carry forward the last observed counts, messages, and verified media for records Slack no longer exposes. Record when reactions were read and report any known gap between the first cutoff and the oldest history visible on the second run.

## Inputs and setup

- **Semester settings.** Validate calendar dates and require the end date to be on or after the start date. Bind the archive to its configured workspace and channel.
- **Run window.** Include posts, replies, and notices from local midnight on the start date up to, but excluding, the earlier of the run’s start instant and local midnight on the day after the end date.

## High-level algorithm

1. **Establish the run.** Save the channel, semester dates, timezone, and effective cutoff in the checkpoint. Resume with those saved values.
2. **Page through channel history.** Collect every message Slack returns in scope, including zero-reaction posts and join and leave notices. Preserve native Slack records and normalize the fields used by the awards workflow, including author ID, text, timestamp, permalink, reactions, and file references.
3. **Expand threads.** Fetch all pages for each parent with replies. Keep one canonical record per channel ID and message timestamp so a reply broadcast into the channel appears only once. When Slack returns the `thread_broadcast` subtype, preserve it and mark the reply as shared to the main channel. Keep that marker when merging channel and thread records. Count the message once as a reply. Store parent-to-reply links and preserve reaction counts on both posts and replies. Apply awards filters downstream.
4. **Download media and resolve authors.** Stream original Slack attachments, including videos, to disk. Download accessible embedded images and GIFs, and record external links and failed downloads. Fetch a profile photo when an author first appears and custom reaction artwork when its emoji first appears, including in replies. Use a semester-local asset index keyed by user ID or emoji name. Resolve aliases to the same artwork. Before any remote image lookup or download, check for an existing file and matching SHA-256 receipt. Reuse valid files on resume and during the final capture. Download missing or corrupt files, commit receipts after successful writes, and record failed attempts for retry. Each new semester starts with an empty image index and fetches current photos and artwork as encountered. Send the bot token only to verified Slack endpoints.
5. **Checkpoint and recover.** Save progress after each committed history page, thread page, and download. Honor Slack's `Retry-After` header, retry transient failures, and reuse checksum-verified files. Merge with the existing archive by stable IDs so previously captured posts survive when Slack no longer returns them. Retain the observation time of those records so older reaction counts are identifiable.
6. **Verify and package.** Check for duplicate messages, broken thread references, and missing or corrupt files. Write a UTF-8 JSON object to `manifest.json` in the semester directory and include it at the root of each capture ZIP. Include the configured semester dates, timezone, effective cutoff, counts for posts, replies, notices, and assets, and explicit lists of incomplete threads and unavailable files. Preserve the existing `archive.json` structure where the awards tooling depends on it. Export the verified JSON and media as a ZIP per completed capture. Keep the working directory available for the next invocation.

## First-run acceptance check

Run against private `#shitpost`, compare freshly fetched message IDs in the visible overlap with the November 13 archive before merging, and investigate discrepancies. Verify a complete multi-reply thread, an original video, a profile photo, and both custom emoji files. Retry the three videos the previous connector skipped as too large and report each outcome. Interrupt and resume a run to confirm it keeps its cutoff, avoids duplicates, and skips verified downloads. With stdin closed and no token, scaffold from parameters and from TOML. Repeat initialization after a capture and verify the archive is preserved. Try conflicting semester dates and verify initialization fails without modifying the archive. With credentials supplied, exercise both collection input forms. Verify that reopening a semester makes zero image requests for cached authors and reactions, and that a new semester fetches those same images anew.

Deliver a runnable CLI, a verified archive, and a manifest an agent can use to diagnose and retry incomplete work. The archiver can run locally without an always-on server.
