"""Optional local identity mapping; no network access or fuzzy identity joins."""

import json

from .archive import ArchiveError


def load_pledges(path):
    """Read an editable mapping and its separate, inclusive KD boundaries."""
    try:
        mapping = json.loads(path.read_text())
        classes = json.loads((path.parent / mapping["classes_file"]).read_text())
        ranges = classes["classes"]
        previous = 0
        for entry in ranges:
            start, end = entry["kd_start"], entry["kd_end"]
            if type(start) is not int or type(end) is not int or not previous < start <= end:
                raise ValueError("KD ranges must be ordered, inclusive, and nonoverlapping")
            previous = end
        groups = {}
        for entry in ranges:
            group = entry.get("group", entry["name"])
            groups.setdefault(group, dict(name=group, year=entry["year"] if group == entry["name"] else None))
        identities = {}
        seen = set()
        for row in mapping["brothers"]:
            if row["roster_id"] in seen:
                raise ValueError("duplicate roster ID")
            seen.add(row["roster_id"])
            if row.get("excluded") or not row.get("slack_user_id"):
                continue
            user = row["slack_user_id"]
            if user in identities:
                raise ValueError(f"duplicate Slack ID: {user}")
            kd = row.get("kd")
            pledge = next((entry for entry in ranges if kd is not None and
                           entry["kd_start"] <= kd <= entry["kd_end"]), None)
            group = row.get("pledge_class") or (pledge.get("group", pledge["name"]) if pledge else None)
            if group is not None and group not in groups:
                raise ValueError(f"unknown pledge class: {group}")
            identities[user] = {"pledge_class": group,
                                "pledge_year": pledge["year"] if pledge else None,
                                "pledge_cohort": pledge["name"] if pledge else None,
                                "school_year": row.get("school_year")}
        return identities, list(groups.values())
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise ArchiveError(f"Invalid local brother mapping {path}: {exc}") from exc


def apply_pledges(result, path):
    identities, classes = load_pledges(path)
    groups = {entry["name"]: dict(pledge_class=entry["name"], year=entry["year"],
                                messages=0, omegaluls=0, charlies=0) for entry in classes}
    groups["Unmapped"] = dict(pledge_class="Unmapped", year=None, messages=0, omegaluls=0, charlies=0)
    for row in result["brothers"]:
        row.update(identities.get(row["user"], {}))
        group = groups[row.get("pledge_class") or "Unmapped"]
        for metric in ("messages", "omegaluls", "charlies"):
            group[metric] += row.get(metric, 0)
    for rows in result["awards"].values():
        for row in rows:
            row.update(identities.get(row.get("user"), {}))
    result["pledge_classes"] = [group for name, group in groups.items()
                                if name != "Unmapped" or any(group[key] for key in ("messages", "omegaluls", "charlies"))]
