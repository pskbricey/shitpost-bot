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

Edit award titles and subtitles using the `name` and `description` fields in
`src/slack_archiver/default_awards.toml`, then rerun the awards command above.
Descriptions are displayed verbatim, including any eligibility wording; changing
the text does not change scoring or minimum-post rules. Custom rules may omit
`description` to leave the subtitle blank.

Open `http://127.0.0.1:8765`. The grouped slide picker jumps to an award.
Use the arrow keys to reveal winners and move through the show.
Individual post awards show the original
winning post, including its caption, author, reactions, and available
archived images or videos. Click an image to enlarge it. **Sound off** turns on
the soundtrack and reveal cues. The final slide leads to the stats explorer.
Its Season replay tab plots five people across the semester, with a metric
selector, minimum-post filter, date scrubber, and playback. The five are selected on
each replay date, and newcomers reuse departing leaders’ colors. Eligibility
uses posts accumulated by that date. O/C uses the top five finite ratios and
lists infinite ratios separately. Drag the timeline slider or use playback to
change dates; hovering over the graph does not scrub time. The Channel calendar tab
colors days by posting or reaction activity and opens the selected day's posts.
Both views use captured reaction totals grouped by post date, not historical
reaction arrival times. Dates use the archive's timezone.

Leaderboards also show three pledge-class pie charts: share of shitposts,
Omegaluls received, and Charlies received. The denominator is the full channel
post pool; unresolved or excluded identities appear under **Unmapped**.
Stat sheets display pledge class and roster school year when available.

Local identity data lives beside the merged snapshot in
`archives/merged-2026-11-30/brother-mapping.json`, with inclusive KD ranges in the
separate `pledge-classes.json`. Edit a brother's `slack_user_id` to connect an
alias to a stable Slack account; null leaves it unresolved.
The **old balls** group combines Spring 2023 and earlier; the original
Spring 2023 KD boundary and pledge year remain recorded. A mapping row can set
`pledge_class` explicitly for a confirmed brother absent from the roster.
`excluded: true`
disregards a roster row for grouping without removing its Slack activity from
the statistics. `unmapped-slack-users.json` lists candidate accounts from the
local archive. These files remain in the gitignored `archives/` directory.
The mapping records no phone numbers, email addresses, or birthdays.

The awards command automatically loads `brother-mapping.json` beside its
snapshot, or accepts `--brother-map PATH`. After editing either mapping file,
rerun the presentation command above to refresh the charts. Award JSON includes
class totals and per-account class/year fields; the site exports those fields,
but does not copy the roster or identity mapping. Keep this export local.

Replay calculation checks can be run with `node tests/test_replay.cjs`. Pass a
generated `awards.json` as an argument to also compare every replay metric with
the exported brother stats.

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

**Spray and Pray** uses the `brother` metric `reacted_messages`: the number of
channel shitposts that received at least one reaction of any type. Unreacted
posts and thread-only replies are excluded, and channel-shared replies count
once. Its top-three podium also shows each person's total Charlies and Omegaluls
received on channel shitposts. Equal post counts share a place.

Add optional `nominations = 5` to any award to insert a separate nominees slide
before its podium or winner reveal. It shows up to five eligible users or posts
in a mixed, equally styled blob, with ranks, scores, score context, and all reaction
counts hidden so the audience can guess. Advancing removes the nominees and opens
the usual reveal. Omitting `nominations` preserves the existing show.
The number must be a positive integer. Nominees use the award's ordering, filters,
and eligibility rules; `ranks` still controls only the podium. The nominee count
is an entry count, with cutoff ties resolved in archive order (or `post_ids` order
when supplied). Manual awards use the first N selected posts. With nominations
enabled, `ranks` controls how many of those posts receive places (default 1).
For example, `nominations = 5` and `ranks = 3` shows five nominees followed by
three winners, using the winner-first `post_ids` order.


| Scope | Metrics |
| --- | --- |
| `brother` | `emoji`, `total_reactions`, `messages`, `ratio`, `approval_share`, `omegaluls_per_message`, `reactions_per_message`, `hits`, `hit_rate`, `charlie_dominated`, `divisive`, `best_message`, `replies`, `reply_omegaluls`, `omegaluls_per_reply`, `charlies_per_shitpost`, `permaban`, `one_hit_wonder`, `redemption`, `perfect_play` |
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
to the channel. Pussy Award ranks average Omegaluls per reply (`omegaluls_per_reply`) and
requires at least three replies, including those with zero reactions.
`replies` counts responses to eligible posts. `thread_margin` ranks replies by how many
more Omegaluls they earned than their archived parent posts.
GET OUT ranks average Charlies per shitpost. Permaban ranks total Charlies
divided by total Omegaluls, with at least 20 combined. Both awards require at
least two shitposts.
New scoring formulas can be added to the Python calculation module.

## Local curator workspace

The curator is separate from the awards presentation. It uses React + TypeScript
and a loopback-only Python server; named groups, group order, and post order are
stored in a separate SQLite database. No Slack token is needed.

```sh
uv run --locked shitpost-curator archives/merged-2026-11-30/archive.json
```

Open `http://127.0.0.1:8766/`. The checked-in production UI means Node is not
required to run it. Use `--port 8767` to select another port, or
`--database /path/to/curator.sqlite3` to choose the group database location.
By default it creates `curator.sqlite3` next to `archive.json` and leaves the
archive's capture database untouched.

- Turn on **Show channel events** in the main feed to include archived joins,
  leaves, and other notices. They follow feed filters and date sorting but stay
  outside post counts and groups. A “left” notice does not distinguish voluntary
  departure from removal.
- Browse all channel shitposts or just ungrouped posts. Thread-only replies appear
  as expandable context, not independent channel posts.
- Create named groups, add a post to multiple groups, rename/delete groups,
  remove memberships, and move groups or posts earlier/later.
- Filter any feed by text, author, inclusive dates, time of day, minimum Omegaluls
  or Charlies, reaction name, and media presence. Times use the archive timezone;
  overnight ranges such as 22:00–06:00 work too. Filters carry between feeds.
- Choose curated order in a group to see its saved sequence. Other sort choices
  change only the view. Membership changes save immediately to SQLite; failed
  saves show an error. Conflicting edits from another tab require a reload.
- Export/import group JSON for exchanging selections. Import replaces groups
  after confirmation and validates post IDs against the current archive.

To move the workspace, stop the curator and copy the archive directory including
`archive.json`, `media/`, and `curator.sqlite3` to the other machine. Install this
project there and run the same command against the copied archive. The database
stores post IDs rather than absolute paths. Copy a custom database separately
if using `--database`. Keep the archive and database together as your backup;
JSON group exports contain selections, not media.

For UI development (Node 20.19+ or 22.12+):

```sh
npm --prefix curator ci
npm --prefix curator run dev
# In another terminal, run the Python server on its default port 8766.
```

Vite proxies API and media requests to Python. Build and verify changes with:

```sh
npm --prefix curator run build
node curator/test-filters.mjs
uv run --locked python -m unittest discover -s tests -v
```

The build writes production assets to `src/slack_archiver/curator_web/`; include
those files when distributing this project. The curator does not modify the
awards presentation or automatically turn curated groups into award slides.

### Shared emoji rendering

The presentation and curator both use `src/slack_archiver/emoji.js` for standard
`:shortcode:` to Unicode conversion (1,981 names and aliases). Archived custom
emoji artwork takes precedence, and unknown names retain their `:shortcode:`
text. Unicode glyph appearance depends on the browser/OS emoji font.

The mapping is derived from [iamcal/emoji-data](https://github.com/iamcal/emoji-data)
at commit `e77759c296ed37beb0dbd63908b43d8619509c6d`, under the MIT license.
No third-party emoji images or online lookup are used. The upstream license is
included in both web exports. To regenerate, download that commit's `emoji.json`
and run `python3 scripts/build_emoji_mapping.py /path/to/emoji.json`, then rebuild
the curator and re-export the presentation. Run `node tests/test_emoji.cjs` to
verify shortcode examples, aliases, modifiers, and unknown-name fallbacks.
