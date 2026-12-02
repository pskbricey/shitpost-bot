"""Calculate awards from a canonical archive snapshot."""

from collections import Counter, defaultdict
from dataclasses import dataclass, replace
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo
from decimal import Decimal
from fractions import Fraction
from importlib.resources import files
import json
from math import inf
import tomllib

from .archive import ArchiveError
from .collect import BROADCAST, NOTICES, is_deleted_placeholder
from .media import attached_file_ids
from .presentation import write_presentation
from .pledges import apply_pledges

@dataclass(frozen=True)
class Rule:
    name: str
    scope: str
    metric: str
    ranks: int = 1
    min_messages: int = 1
    order: str = "desc"
    emojis: tuple[str, ...] = ()
    description: str = ""
    post_ids: tuple[str, ...] = ()
    window_hours: int | None = None
    nominations: int | None = None
    day: str | None = None
    panels: tuple = ()


BROTHER_METRICS = {
    "total_reactions", "messages", "reacted_messages", "ratio", "omegaluls_per_message",
    "reactions_per_message", "hits", "hit_rate", "charlie_dominated",
    "divisive", "best_message", "replies", "one_hit_wonder", "redemption",
    "approval_share", "emoji", "perfect_play", "reply_omegaluls", "omegaluls_per_reply",
    "charlies_per_shitpost", "permaban", "worst_run",
    "thread_only_share", "elo",
}
METRICS = {
    "showcase": {"highlights"},
    "brother": BROTHER_METRICS,
    "message": {"total_reactions", "emoji", "replies", "video_omegaluls", "manual"},
    "reply": {"thread_margin", "total_reactions", "emoji", "manual"},
}

def load_rules(path):
    default_path = files(__package__).joinpath("default_awards.toml")
    rules = read_rules(default_path)
    if path is not None:
        rules.update(read_rules(path))
    return rules


def read_rules(path):
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as exc:
        raise ArchiveError(f"{path.name}: {exc}") from exc
    if set(data) != {"awards"} or not isinstance(data["awards"], list):
        raise ArchiveError(f"{path.name} must contain [[awards]] entries.")
    return parse_rules(data["awards"], path.name)


def parse_rules(entries, source):
    by_name = {}
    for index, entry in enumerate(entries, 1):
        try:
            rule = Rule(**entry)
            if rule.scope == "showcase":
                if not isinstance(rule.panels, (list, tuple)) or not rule.panels:
                    raise ValueError("showcase requires panels")
                if any(not isinstance(panel, dict) or panel.get("scope") == "showcase" for panel in rule.panels):
                    raise ValueError("panels must be ordinary award rules")
                panels = tuple(parse_rules(rule.panels, source).values())
                if any(panel.ranks != 1 or panel.nominations is not None or panel.metric == "manual" for panel in panels):
                    raise ValueError("panels require one winning rank, without nominations or manual ordering")
                if rule.nominations is not None or rule.ranks != 1:
                    raise ValueError("showcase has no nominations or podium")
                rule = replace(rule, panels=panels)
            elif rule.panels or rule.day is not None:
                raise ValueError("panels and day are only supported for showcase")
            if rule.day not in (None, "last"):
                date.fromisoformat(rule.day)
            if not isinstance(rule.name, str) or not rule.name.strip() or rule.name in by_name:
                raise ValueError("name must be nonempty and unique")
            if not isinstance(rule.description, str):
                raise ValueError("description must be a string")
            if rule.metric not in METRICS.get(rule.scope, ()):
                raise ValueError("invalid scope or metric")
            if (not isinstance(rule.post_ids, (list, tuple))
                    or any(not isinstance(ts, str) or not ts.strip() for ts in rule.post_ids)
                    or len(set(rule.post_ids)) != len(rule.post_ids)):
                raise ValueError("post_ids must be a list of unique, nonempty string IDs")
            if "post_ids" in entry and (not rule.post_ids or rule.scope == "brother"):
                raise ValueError("post_ids requires a nonempty list and message or reply scope")
            if rule.metric == "manual" and (not rule.post_ids or rule.order != "desc"):
                raise ValueError("manual requires post_ids in winner-first order and order = desc")
            if type(rule.ranks) is not int or rule.ranks < 1:
                raise ValueError("ranks must be a positive integer")
            if rule.nominations is not None and (type(rule.nominations) is not int or rule.nominations < 1):
                raise ValueError("nominations must be a positive integer")
            if (type(rule.min_messages) is not int or rule.min_messages < 1
                    or (rule.scope != "brother" and rule.min_messages != 1)):
                raise ValueError("min_messages must be a positive integer for brother awards")
            if rule.order not in ("asc", "desc"):
                raise ValueError("order must be asc or desc")
            if rule.metric == "worst_run":
                if type(rule.window_hours) is not int or rule.window_hours < 1:
                    raise ValueError("worst_run requires a positive integer window_hours")
                if rule.order != "desc":
                    raise ValueError("worst_run requires order = desc")
            elif rule.window_hours is not None:
                raise ValueError("window_hours is only supported for worst_run")
            if not isinstance(rule.emojis, (list, tuple)) or any(
                not isinstance(emoji, str) or not emoji.strip() for emoji in rule.emojis
            ):
                raise ValueError("emojis must be a list of reaction names")
            if bool(rule.emojis) != (rule.metric == "emoji"):
                raise ValueError("emojis is required for the emoji metric only")
        except (TypeError, ValueError) as exc:
            raise ArchiveError(f"{source} award rule {index}: {exc}") from exc
        by_name[rule.name] = rule
    return by_name


def message_details(row):
    return {key: row.get(key) for key in ("ts", "name", "user", "date", "text", "permalink", "files")}


def reaction_counts(row):
    return Counter(row.get("reactions") or {})


def divide(numerator, denominator):
    return Fraction(numerator, denominator) if denominator else (inf if numerator else None)


def brother_candidate(rows, split):
    reactions = Counter()
    reacted_messages = 0
    halves = ([], [])
    omegaluls = []
    charlies = []
    for row in rows:
        counts = reaction_counts(row)
        reactions.update(counts)
        reacted_messages += counts.total() > 0
        score = counts["omegalul"]
        omegaluls.append(score)
        charlies.append(counts["zodiac_charlie"])
        halves[Decimal(row["ts"]) >= split].append(score)
    positive = reactions["omegalul"]
    negative = reactions["zodiac_charlie"]
    size = len(rows)
    hits = sum(score >= 20 for score in omegaluls)
    metrics = {
        "messages": size,
        "elo": 1000 + 100 * Fraction(positive - 2 * negative, size + 15),
        "total_reactions": reactions.total(),
        "ratio": divide(positive, negative),
        "approval_share": divide(positive, positive + negative),
        "omegaluls_per_message": Fraction(positive, size),
        "charlies_per_shitpost": Fraction(negative, size),
        "reactions_per_message": Fraction(reactions.total(), size),
        "hits": hits,
        "hit_rate": Fraction(hits, size),
        "charlie_dominated": sum(c > o for o, c in zip(omegaluls, charlies)),
        "divisive": sum(o >= 5 and c >= 5 for o, c in zip(omegaluls, charlies)),
        "best_message": max(omegaluls),
        "replies": sum(row.get("reply_count") or 0 for row in rows if not row.get("thread_ts")),
    }
    details = {key: rows[-1].get(key) for key in ("name", "user")}
    details.update(messages=size, reactions=dict(reactions), omegaluls=positive, charlies=negative)
    if reacted_messages:
        metrics["reacted_messages"] = reacted_messages
    if positive + negative >= 20:
        metrics["permaban"] = divide(negative, positive)
    if size == 1 and positive > 0:
        metrics["one_hit_wonder"] = positive
    if all(len(half) >= 2 for half in halves):
        before, after = (Fraction(sum(half), len(half)) for half in halves)
        metrics["redemption"] = after - before
        details["redemption_averages"] = [float(before), float(after)]
    return metrics, details, reactions


def message_candidate(row, parent=None, video_ids=()):
    reactions = reaction_counts(row)
    metrics = {"total_reactions": reactions.total(), "replies": row.get("reply_count") or 0}
    details = message_details(row)
    if (any(identifier in video_ids for identifier in attached_file_ids(row))
            or any((file.get("mimetype") or "").startswith("video/")
                   for file in row.get("files") or [] if isinstance(file, dict))):
        metrics["video_omegaluls"] = reactions["omegalul"]
    if parent is not None:
        parent_omegaluls = reaction_counts(parent)["omegalul"]
        reply_omegaluls = reactions["omegalul"]
        margin = reply_omegaluls - parent_omegaluls
        if margin > 0:
            metrics["thread_margin"] = margin
        details.update(parent_permalink=parent.get("permalink"),
                       parent_omegaluls=parent_omegaluls, reply_omegaluls=reply_omegaluls)
    return metrics, details, reactions


def worst_run_candidates(brothers, rule):
    """Keep each author's highest-Charlie rolling window, including both endpoints.

    Counts are final captured reactions grouped by post time. Equal windows keep
    the earliest start. min_messages applies to the window, not the semester.
    """
    duration = Decimal(rule.window_hours) * 3600
    candidates = []
    for rows in brothers.values():
        right = 0
        total = 0
        best = None
        for left, first in enumerate(rows):
            while right < len(rows) and Decimal(rows[right]["ts"]) - Decimal(first["ts"]) <= duration:
                total += reaction_counts(rows[right])["zodiac_charlie"]
                right += 1
            if right - left >= rule.min_messages and total > 0 and (best is None or total > best[0]):
                best = (total, left, right)
            total -= reaction_counts(first)["zodiac_charlie"]
        if best is None:
            continue
        total, left, right = best
        run = rows[left:right]
        details = {key: run[-1].get(key) for key in ("name", "user")}
        details.update(
            messages=len(run), window_hours=rule.window_hours,
            run_start=run[0]["ts"], run_end=run[-1]["ts"],
            charlie_dominated=sum(reaction_counts(row)["zodiac_charlie"] >
                                 reaction_counts(row)["omegalul"] for row in run),
            run_posts=[dict(message_details(row),
                            charlies=reaction_counts(row)["zodiac_charlie"],
                            omegaluls=reaction_counts(row)["omegalul"]) for row in run],
        )
        candidates.append(({"worst_run": total, "messages": len(run)}, details, Counter()))
    return candidates


def rank(rule, candidates):
    if rule.post_ids:
        by_id = {candidate[1]["ts"]: candidate for candidate in candidates}
        missing = [ts for ts in rule.post_ids if ts not in by_id]
        if missing:
            raise ArchiveError(f"{rule.name}: unknown or ineligible {rule.scope} post_ids: {', '.join(missing)}")
        candidates = [by_id[ts] for ts in rule.post_ids]
    if rule.metric == "manual":
        if rule.nominations is not None:
            candidates = candidates[:rule.ranks]
        return [dict(details, rank=index, score=None)
                for index, (_, details, _) in enumerate(candidates, 1)]
    scored = []
    for metrics, details, reactions in candidates:
        if metrics.get("messages", 1) < rule.min_messages:
            continue
        if rule.metric == "emoji":
            score = sum(reactions[emoji] for emoji in set(rule.emojis))
        elif rule.metric == "perfect_play":
            score = 0 if reactions["zodiac_charlie"] == 0 else None
        else:
            score = metrics.get(rule.metric)
        if score is not None:
            scored.append((score, details))
    scored.sort(key=lambda pair: pair[0], reverse=rule.order == "desc")
    ranks = {score: index for index, score in enumerate(dict.fromkeys(s for s, _ in scored), 1)
             if index <= rule.ranks}
    return [dict(details, rank=ranks[score], score=serial_score(score))
            for score, details in scored if score in ranks]


def serial_score(score):
    if score == inf:
        return "Infinity"
    return float(score) if isinstance(score, Fraction) else score


def calculate(snapshot, rules, *, day=None):
    messages = snapshot["messages"]
    if isinstance(messages, dict):
        messages = messages.values()
    by_ts = {row["ts"]: row for row in messages}
    included = []
    replies = []
    replies_by_author = defaultdict(list)
    messages_by_author = defaultdict(list)
    totals = Counter()
    brothers = defaultdict(list)
    zone = ZoneInfo((snapshot.get("manifest") or {}).get("timezone") or "UTC")
    for ts in sorted(by_ts, key=Decimal):
        row = by_ts[ts]
        if day is not None and datetime.fromtimestamp(float(ts), zone).date().isoformat() != day:
            continue
        subtype = row.get("subtype")
        if row.get("service_notice") or subtype in NOTICES | {"slackbot_response"} or is_deleted_placeholder(row):
            continue
        if row.get("user"):
            messages_by_author[row["user"]].append(row)
        parent_ts = row.get("thread_ts")
        if parent_ts:
            replies.append(message_candidate(row, by_ts.get(parent_ts)))
            if row.get("user"):
                replies_by_author[row["user"]].append(row)
            if not row.get("shared_to_channel") and subtype not in BROADCAST:
                continue
        included.append(row)
        totals.update(reaction_counts(row))
        if row.get("user"):
            brothers[row["user"]].append(row)
    split = None
    if included:
        split = (Decimal(included[0]["ts"]) + Decimal(included[-1]["ts"])) / 2
    video_ids = {asset["id"] for asset in (snapshot.get("manifest") or {}).get("assets", [])
                 if asset.get("kind") == "slack_file"
                 and (asset.get("mime_type") or "").startswith("video/")}
    candidates = {
        "brother": [brother_candidate(rows, split) for rows in brothers.values()],
        "message": [message_candidate(row, by_ts.get(row.get("thread_ts")), video_ids)
                    for row in included],
        "reply": replies,
        "reply_omegaluls": [
            ({"reply_omegaluls": sum(reaction_counts(row)["omegalul"] for row in rows),
              "omegaluls_per_reply": Fraction(
                  sum(reaction_counts(row)["omegalul"] for row in rows), len(rows)),
              "messages": len(rows)},
             {"name": rows[-1].get("name"), "user": user}, Counter())
            for user, rows in replies_by_author.items()
        ],
    }
    candidates["omegaluls_per_reply"] = candidates["reply_omegaluls"]
    candidates["thread_only_share"] = []
    for user, rows in messages_by_author.items():
        thread_only = sum(bool(row.get("thread_ts")) and not row.get("shared_to_channel")
                          and row.get("subtype") not in BROADCAST for row in rows)
        candidates["thread_only_share"].append((
            {"thread_only_share": Fraction(thread_only, len(rows)), "messages": len(rows)},
            {"name": rows[-1].get("name"), "user": user, "thread_only_messages": thread_only,
             "total_messages": len(rows)}, Counter()))
    rules = list(rules)
    showcases = {}
    for rule in rules:
        if rule.scope != "showcase":
            continue
        manifest = snapshot.get("manifest") or {}
        zone = ZoneInfo(manifest.get("timezone") or "UTC")
        def local_day(row):
            return datetime.fromtimestamp(float(row["ts"]), zone).date().isoformat()
        # The capture boundary is authoritative, even if that day had no posts.
        cutoff = manifest.get("effective_cutoff") or manifest.get("collected_at")
        last_day = (datetime.fromisoformat(cutoff).astimezone(zone).date().isoformat()
                    if cutoff else max((local_day(row) for row in included), default=None))
        panel_day = last_day if rule.day == "last" else rule.day
        panel_result = calculate(snapshot, rule.panels, day=panel_day)
        showcases[rule.name] = {"day": panel_day, "messages": panel_result["summary"]["messages"],
                               "panels": panel_result["awards"]}
    ordinary_rules = [rule for rule in rules if rule.scope != "showcase"]
    award_candidates = {
        rule.name: worst_run_candidates(brothers, rule) if rule.metric == "worst_run"
        else candidates.get(rule.metric, candidates[rule.scope])
        for rule in ordinary_rules
    }
    reply_count = sum(bool(row.get("thread_ts")) for row in included)
    return {
        "showcases": showcases,
        "summary": {
            "messages": len(included),
            "posts": len(included) - reply_count,
            "replies": reply_count,
            "omegaluls": totals["omegalul"],
            "charlies": totals["zodiac_charlie"],
            "total_reactions": totals.total(),
            "redemption_split": (
                datetime.fromtimestamp(float(split), timezone.utc).isoformat()
                if split is not None else None
            ),
        },
        "brothers": [
            dict(details, **{key: serial_score(score) for key, score in metrics.items()
                             if key != "messages"},
                 omegaluls=reactions["omegalul"], charlies=reactions["zodiac_charlie"])
            for metrics, details, reactions in sorted(
                candidates["brother"], key=lambda candidate: -candidate[2]["omegalul"]
            )
        ],
        "nominations": {rule.name: rank(replace(rule, ranks=rule.nominations), award_candidates[rule.name])[:rule.nominations]
                        for rule in ordinary_rules if rule.nominations is not None},
        "awards": {rule.name: (rank(rule, award_candidates[rule.name])
                   if rule.scope != "showcase" else []) for rule in rules},
    }


def print_award(rule, rows):
    print(f"\n{rule.name}")
    if not rows:
        print("  No qualifying results")
    for row in rows:
        score = row["score"]
        display_score = f"{score:.6g}" if isinstance(score, float) else score
        if rule.metric == "perfect_play":
            display_score = f"{score} Charlies"
        label = row.get("name") or row.get("user") or "Unknown"
        print(f"  {row['rank']}. {label}" + (f"  {display_score}" if score is not None else ""))
        if "messages" in row:
            count = row["messages"]
            unit = "shitpost" if count == 1 else "shitposts"
            print(f"     {count} {unit}")
        if "run_posts" in row:
            print(f"     {row['window_hours']}h window · {row['charlie_dominated']} Charlie-dominated shitposts")
            for post in row["run_posts"]:
                print(f"     {post.get('date') or post['ts']} · {post['charlies']} C / {post['omegaluls']} O")
                if post.get("permalink"):
                    print(f"       {post['permalink']}")
        if row.get("date"):
            print(f"     {row['date']}")
        if row.get("permalink"):
            print(f"     {row['permalink']}")
        if row.get("parent_permalink"):
            print(f"     Parent: {row['parent_permalink']}")
        if row.get("text"):
            print(f"     {' '.join(row['text'].split())}")
        if row.get("files"):
            files = ", ".join(file.get("name") or file.get("id", "") for file in row["files"])
            if files:
                print(f"     {files}")


def run_awards(args):
    rules = load_rules(args.rules)
    if args.award:
        missing = set(args.award) - rules.keys()
        if missing:
            raise ArchiveError(f"Unknown award: {', '.join(sorted(missing))}")
        rules = {name: rules[name] for name in args.award}
    try:
        snapshot = json.loads(args.snapshot.read_text())
        result = calculate(snapshot, rules.values())
    except (ValueError, KeyError, TypeError, AttributeError, ArithmeticError) as exc:
        raise ArchiveError(f"Invalid archive snapshot: {exc}") from exc
    mapping = getattr(args, "brother_map", None)
    default_mapping = args.snapshot.parent / "brother-mapping.json"
    if mapping is not None or default_mapping.is_file():
        apply_pledges(result, mapping or default_mapping)
    if args.presentation:
        if args.presentation.exists() and not args.presentation.is_dir():
            raise ArchiveError("Choose an output directory for the presentation.")
        try:
            write_presentation(args.presentation, args.snapshot, snapshot, result, rules.values())
        except OSError as exc:
            raise ArchiveError(f"Could not export presentation: {exc}") from exc
        print(args.presentation.resolve() / "index.html")
        return
    if args.json:
        print(json.dumps(result, indent=2, ensure_ascii=False, allow_nan=False))
        return
    summary_labels = {"messages": "Shitposts", "posts": "Root posts",
                      "replies": "Replies shared to the channel"}
    for key, value in result["summary"].items():
        print(f"{summary_labels.get(key, key.replace('_', ' ').capitalize())}: {value}")
    awards = result["awards"]
    def print_result(name):
        rule = rules[name]
        if rule.scope == "showcase":
            page = result["showcases"][name]
            print(f"\n{name} · {page['day'] or 'All archive days'} · {page['messages']} shitposts")
            for panel in rule.panels:
                print_award(panel, page["panels"][panel.name])
        else:
            print_award(rule, awards[name])

    if not args.interactive:
        for name in awards:
            print_result(name)
        return
    names = list(awards)
    for number, name in enumerate(names, 1):
        print(f"{number:2}. {name}")
    while True:
        try:
            selection = input("\nAward number (Enter to exit): ").strip()
        except EOFError:
            break
        if not selection:
            break
        if selection.isascii() and selection.isdecimal() and len(selection) <= len(str(len(names))):
            index = int(selection) - 1
            if 0 <= index < len(names):
                name = names[index]
                print_result(name)
                continue
        print("Choose a number from the list.")
