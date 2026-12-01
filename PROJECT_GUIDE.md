# Shitpost Awards — Fall 2026

## Current project files

- `archives/shitpost-full-2026-11-13.zip`: current full export (234 MB), including zero-reaction posts, complete returned threads, original media, checksums and missing-file reports.
- `archives/shitpost-full-2026-11-13/`: canonical JSON, media and persistent resume checkpoint. Keep this directory to resume without redownloading verified files.
- `shitpost-awards-fall-2026-with-images.xlsx`: current awards workbook with 310 messages: the existing 166 top-level posts plus 144 replies with any nonzero reaction. Stats and Awards include replies individually; image previews and parent links are included. `shitpost-awards-fall-2026.xlsx` is an older superseded workbook.
- `omegaluls-vs-charlies.png` and `.svg`: latest scatterplot, based on the same 310-message cohort including reacted replies.
- `.agents/skills/slack-archive/`: reusable connected-Slack archiver skill and helpers.

The full archive has 203 posts, 341 replies in 92 threads, and 25 service notices: 569 unique message records. It preserves 217 Slack files and nine externally embedded images/GIFs. Four Slack files are missing (three too large for the connector and one unavailable). Accessible history begins August 19, 2026; no older history was returned. See manifest.json for timestamps, exact scope and limitations.

## Refresh and resume

Use `$slack-archive` in this project. For an interrupted run, reuse `archives/shitpost-full-2026-11-13/` and its `run-scope.json`. The helper skips completed threads and checksum-verified media, upserts messages by timestamp and can restart expired cursors without adding duplicate records. Checkpoint files stay in the working directory; exported archive.json has one canonical message store with references from post_ids and threads.reply_ids.

A new date range needs a new archive directory. To deliberately update reactions/replies for the same scope, request refresh mode. Media can be reused by file ID and checksum. The skill uses existing Slack connector access; no standalone token setup is needed.

The standalone CLI has imported the November 13 snapshot as the first capture in `archives/fall-2026/`. See [README.md](README.md) for the live check and semester-end capture commands.

For the next awards refresh, read canonical archive.json, apply the awards inclusion rules below, group people by Slack account ID, and regenerate the workbook/scatterplot. Do not assume the current workbook reflects the newer complete archive. The old intermediate JSON and snapshot builders were removed during cleanup; this guide and canonical archive are the source for future reconstruction.

Example: “Use $slack-archive to archive all accessible #shitpost history through today, including zero-reaction posts, complete threads and original media. Reuse verified media from the previous full archive, keep one canonical record per message, and report missing files. Then rebuild the awards using PROJECT_GUIDE.md.”

## Source and collection procedure

- Workspace: `https://phi-sigma-kappa-group.slack.com`.
- Channel ID: `CSEENFRFE` (`#shitpost`, not `#shitpost-hall-of-fame`).
- Start: August 19, 2026 at midnight America/New_York, inclusive (Unix timestamp `1787112000`).
- End: the actual refresh time. Record the cutoff and timezone in the workbook.
- Use authenticated Slack tools. Read channel history with detailed reactions and thread metadata; follow every returned pagination cursor until exhausted. The connector returned pages in an unexpected chronological sequence, so do not infer completeness from page order.
- Preserve timestamps as strings. Deduplicate by channel ID + message timestamp, then sort chronologically.
- Fetch every parent’s full thread, following all thread cursors. Refresh old threads too: replies and reaction counts can change after a post was first collected.
- Preserve raw tool responses alongside normalized records. Normalized post fields: timestamp, Slack user ID, display name, date, text, full reaction-name/count mapping, files, attachments, reply count, subtype, and parent/thread timestamp where available.
- Resolve authors by Slack user ID; display names can change. Do not merge people only because names look alike.
- Download media using the Slack file tool. Signed URLs expire; obtain fresh references on each retry. Do not store credentials in scripts or reports.

Post permalink: `https://phi-sigma-kappa-group.slack.com/archives/CSEENFRFE/p` followed by the message timestamp with its decimal point removed. Reply permalinks use the reply timestamp; retain the parent link too.

## Inclusion and spreadsheet rules

1. One row per qualifying top-level post OR reacted reply; deduplicate all records by channel ID + timestamp.
2. Exclude join/leave notices. Count a reply broadcast in the channel only once. Include Message type and Parent Slack link columns.
3. Preserve the top-level filter: include posts with omegalul OR zodiac_charlie reactions. Include replies with ANY nonzero reaction, even if both O and C are zero.
4. Retain all emoji counts in source data, even if the workbook does not give each emoji its own column.
5. Dedicated columns: date, poster, text content, image/media content, clickable Slack link, omegalul, zodiac_charlie, qualifying other emoji, reply count, most-reacted reply’s author/text/total reactions/link.
6. Other emoji qualify for a dedicated column when used more than three times on at least one retained post (4+ on a single post).
7. Top reply: highest sum of all emoji reactions; break equal totals by earliest reply timestamp.
8. Total reactions count emoji-user reaction events, not unique people. A person using multiple emoji contributes multiple reactions. Exclude reply reactions from a parent’s reaction total.

Requested media treatment: large aspect-preserving previews, approximately 400–600 pixels wide, with original links. Multiple images should all be represented. Videos/GIFs may use a thumbnail and original link.

The workbook has media references but incomplete embedded previews. Original media is now saved in the full archive; three oversized videos and one unavailable file remain missing. See the archive manifest.

## Brother statistics

Group all retained posts and replies by Slack user ID. Credit reply reactions directly to the reply author, once. Show post count beside performance metrics. The current Stats tab contains top three distinct score ranks, including all ties, for these categories:

| Category | Calculation |
|---|---|
| Most omegaluls | Sum of omegalul counts |
| Most zodiac Charlies | Sum of zodiac_charlie counts |
| Most total reactions | Sum of every emoji on retained posts, including emoji without separate columns |
| Best / worst O/C ratio | Total omegaluls divided by total Charlies |
| Qualified best / worst ratio | Same ratio, requiring at least three retained posts |
| Most posts | Number of retained messages (posts + reacted replies) |
| Most omegaluls per post | Total omegaluls / posts; at least three posts |
| Most reactions per post | All reactions / posts; at least three posts |
| Most hits | Count of posts with at least 20 omegaluls |
| Best hit rate | Hits / posts; at least three posts |
| Most Charlie-dominated posts | Count of posts where Charlies exceed omegaluls |
| Most divisive posts | Count of posts with at least five omegaluls AND five Charlies |
| Best single post | Maximum omegaluls on one post |
| Most replies generated | Sum of thread reply counts |

Zero Charlies with positive omegaluls yields an infinite O/C ratio; display explicitly rather than dividing by zero. Also show O/(O+C) as a finite approval share. These are snapshot rankings, not a statistical estimate of future performance.

## Awards

### Individual post awards

| Award | Rule | Snapshot winner / result |
|---|---|---|
| Most reactions | Single post with highest all-emoji reaction total; one winner, no top three | Haden, 366 |
| Most omegaluls | Top three distinct omegalul counts, retaining all ties | Core 43; Nard 40; ethan ruan 39 |
| Most zodiac Charlies | Top three distinct Charlie counts, retaining all ties | Arik 27; Vikram 22; hoagie 21 in the retained snapshot |
| Most confused shitpost | Sum of `question`, `grey_question`, `confused`, `confounded`, `thinking_face`, `face_with_raised_eyebrow`, `interrobang`; inspect newly discovered custom emoji for other genuine confusion reactions | Sebastian, 2 question marks |

Every individual post award must contain a clickable Slack permalink, post text or media filename, author, date, and score. If a single-winner category ties on refresh, surface that tie rather than silently selecting arbitrarily.

### Brother / thread awards

| Award | Rule | Snapshot result |
|---|---|---|
| One-hit wonder | Largest fraction of a brother’s total omegaluls supplied by one post; require 3+ posts and at least 20 omegaluls on that best post | Sebastian: 30 of 43 omegaluls (69.8%), four posts |
| Redemption arc | Largest increase in average omegaluls/post between calendar halves of the collected time span; require at least two posts in each half | hoagie: 7.63 → 19.50, +11.875/post |
| Thread thief | Reply exceeding its parent’s all-emoji total by the largest absolute margin, among replies to retained posts | Bryce: 14 versus parent’s 8, margin +6 |

For redemption arc, the current implementation splits at the midpoint between earliest and latest retained timestamps (snapshot split: October 1). Recompute and disclose the exact split on refresh. This is sensitive to the time window and sample sizes.

For thread thief, inspect ALL replies rather than relying only on the workbook’s top-reply text. Link directly to the winning reply and include its parent link. If no reply beats its parent, report no qualifying winner.

### Additional ideas, not implemented award results

- Most consistent: median omegaluls/post with a minimum sample.
- Sleeper hit: high omegalul share with very few replies.
- Emoji signature: unusually concentrated receipt of a particular custom emoji.
- Chaos champion: high omegaluls and Charlies on the same post.

## Scatterplot specification

- Each bubble is one Slack account represented in the retained posts.
- X: total zodiac Charlies; Y: total omegaluls.
- Bubble size grows with post count. Current radius is `8 + 4 * sqrt(post_count)`; size is illustrative rather than an exact area-proportional encoding.
- Green when O >= C; pink when C > O.
- Add a dashed O=C reference line.
- Label prominent brothers and provide a roster with name, O, C, and post count so overlapping bubbles remain identifiable.
- Use a dark background and readable labels suitable for presentation.
- Current plot bounds: X 0–105, Y 0–210. **Expand these dynamically on refresh** if any value exceeds the bounds.
- Update snapshot date, included post count, roster and scope footer.

## Validation before delivery

Verify unique channel/timestamp message identities, completed pagination, thread references, all award ties, minimum sample thresholds, media checksums and clickable Slack links. Clearly distinguish inaccessible history and missing media from successful collection. Inspect the spreadsheet and scatterplot visually. The snapshot scatterplot has fixed axis bounds; expand them if refreshed values exceed the plotted range.

## Latest reply-inclusive update (November 14, 2026)

Using the existing archive snapshot, the workbook and scatterplot now count 310 distinct messages: 166 existing top-level posts and 144 reacted replies. Totals: 3,020 omegaluls, 710 Charlies, 4,692 all-emoji reactions. Image previews from the previous workbook were retained and 50 reply previews added. Rankings, minimum-message thresholds, one-hit wonder, redemption arc and individual-message awards all use this same cohort. Thread Thief compares each reply against its actual parent, even if the parent is excluded from the main table. Historical winner tables above describe the earlier snapshot; current workbook Awards is authoritative. No new Slack collection was run.

## Most Relatable award

Single brother with the largest total `this_word` reaction count across the same included posts and reacted replies. Count each message once, grouped by Slack user ID. Current winner: Varun, 30 this_word reactions (310-message snapshot).

## Awards tab organization

Brother Awards holds aggregate brother leaderboards plus One-hit wonder, Redemption arc, and Most Relatable. Individual Shitpost Awards holds per-message Most reactions, top-three Most omegaluls/Charlies, Most confused, and Thread thief. Individual scores are counts on one message, never brother totals. Stats remains available for the full brother breakdown. Rankings and ties are preserved.
