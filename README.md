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

## Calculate awards

Use a saved canonical `archive.json` to calculate semester totals, brother
leaderboards, and individual shitpost awards. The command runs locally.

```sh
uv run --locked slack-archiver awards archives/fall-2026/archive.json --interactive
uv run --locked slack-archiver awards archives/fall-2026/archive.json --award "Thread thief"
uv run --locked slack-archiver awards archives/fall-2026/archive.json --json
```

For chapter night, build and serve the static site:

```bash
uv run --locked slack-archiver awards archives/merged-2026-11-30/archive.json \
  --presentation archives/merged-2026-11-30/awards-site
python3 -m http.server 8765 --bind 127.0.0.1 \
  --directory archives/merged-2026-11-30/awards-site
```

Open `http://127.0.0.1:8765`. The grouped slide picker jumps to an award.
Use the arrow keys to reveal winners and move through the show.
Individual post awards show the original
winning post, including its caption, author, reactions, and available
archived images or videos. Click an image to enlarge it. **Sound off** turns on
the soundtrack and reveal cues. The final slide leads to the brother explorer.

To deploy with GitHub Pages, generate a fresh export to `awards-site/` at the
repository root using the same command above with `--presentation awards-site`.
The export contains chapter stats and Slack posts. Review its contents and
confirm who can access the repository and Pages site before committing and
pushing the export and workflow. Under **Settings → Pages**, choose
**GitHub Actions** as the source. Pushes to `main` that change the export
or workflow trigger a deployment. You can also run **Deploy awards to
GitHub Pages** manually from the **Actions** tab.

The JSON includes the semester summary, per-brother metrics, and ranked awards.
Each shitpost or reply result includes its Slack permalink when available. The string
`"Infinity"` represents a positive O/C ratio with zero Charlies. Undefined
scores are omitted from rankings. Ties share a rank.

The CLI loads the bundled [default rules](src/slack_archiver/default_awards.toml).
Pass `--rules awards.toml` to add categories or override a default by name. For example, this ranks the top three distinct scores for combined
`:fire:` and `:gold:` reactions received by brothers with at least three
shitposts.

```toml
[[awards]]
name = "Fire and Gold"
scope = "brother"
metric = "emoji"
emojis = ["fire", "gold"]
ranks = 3
min_messages = 3
```

Each rule has a `name`, `scope`, and `metric`. `ranks` defaults to 1 and
`order` defaults to `"desc"`. Use `"asc"` for the lowest scores. For
`brother` awards, `min_messages` defaults to 1. The `emoji` metric sums the
specified reaction names.

| Scope | Metrics |
| --- | --- |
| `brother` | `emoji`, `total_reactions`, `messages`, `ratio`, `approval_share`, `omegaluls_per_message`, `reactions_per_message`, `hits`, `hit_rate`, `charlie_dominated`, `divisive`, `best_message`, `replies`, `reply_omegaluls`, `charlies_per_shitpost`, `permaban`, `one_hit_wonder`, `redemption`, `perfect_play` |
| `message` | `emoji`, `total_reactions`, `replies`, `video_omegaluls` |
| `reply` | `emoji`, `total_reactions`, `thread_margin` |

Perfect Play recognizes every brother with at least three shitposts
and zero Charlies.

One-hit wonder ranks authors of exactly one shitpost by the Omegaluls on it.
Root posts and replies also sent to the main channel count once each, including
those with zero reactions. Thread-only replies are excluded.

Brother and individual shitpost awards use all shitposts, including those with zero
reactions. `video_omegaluls` ranks shitposts with a video attachment by
Omegaluls. Explicit reply awards use thread replies, including replies shared
to the channel. Pussy Award sums the Omegaluls an author earned on their replies and
requires at least three replies, including those with zero reactions.
`replies` counts responses to eligible posts. `thread_margin` ranks replies by how many
more Omegaluls they earned than their archived parent posts.
GET OUT ranks average Charlies per shitpost. Permaban ranks total Charlies
divided by total Omegaluls, with at least 20 combined. Both awards require at
least two shitposts.
New scoring formulas can be added to the Python calculation module.
