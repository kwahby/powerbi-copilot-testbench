"""Pure helpers for deploy.py: notebook settings, poller schedules and the app's build settings.

Nothing here talks to Fabric, so tests/test_deploy.py can check it without credentials.
"""

from __future__ import annotations

import json
import re
from calendar import monthrange
from datetime import date

GUID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]
MAX_TIMES_PER_SCHEDULE = 99  # Verified live: Fabric rejects 100 weekly time slots (InvalidConfiguration) although its documentation says 100
POLL_MODES = ("business-hours", "always", "none")


def python_literal(value: object) -> str:
    """A Python literal for a notebook settings line (str, bool, int or a list of str)."""
    if isinstance(value, bool):
        return "True" if value else "False"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str) or (isinstance(value, list) and all(isinstance(v, str) for v in value)):
        return json.dumps(value)
    raise TypeError(f"Unsupported setting value: {value!r}")


def set_setting(source: str, name: str, value: object) -> str:
    """Replace the value of the top-level `NAME = ...` line, keeping a trailing comment."""
    pattern = re.compile(rf"^({re.escape(name)}[ \t]*=[ \t]*)([^\r\n]*?)([ \t]+#[^\r\n]*)?$", re.M)
    matches = pattern.findall(source)
    if len(matches) != 1:
        raise ValueError(f"Expected exactly one '{name} = ...' line in the notebook, found {len(matches)}.")
    literal = python_literal(value)
    return pattern.sub(lambda m: m.group(1) + literal + (m.group(3) or ""), source, count=1)


def apply_settings(source: str, settings: dict[str, object]) -> str:
    for name, value in settings.items():
        source = set_setting(source, name, value)
    return source


def catalog_workspace_ids(option: str, workspace_id: str) -> list[str]:
    """--catalog: "all" (every workspace the runner identity can see), "workspace" (only the app's) or IDs."""
    if option == "all":
        return []
    if option == "workspace":
        return [workspace_id]
    ids = [part.strip() for part in option.split(",") if part.strip()]
    bad = [part for part in ids if not GUID.match(part)]
    if not ids or bad:
        raise ValueError(f"--catalog must be 'all', 'workspace' or comma-separated workspace IDs (bad: {bad or option}).")
    return ids


def parse_hours(text: str) -> tuple[int, int]:
    """'08:00-18:00' -> (480, 1080) minutes after midnight; the end time is included."""
    match = re.fullmatch(r"\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*", text)
    if not match:
        raise ValueError("--poll-hours must look like 08:00-18:00.")
    h1, m1, h2, m2 = (int(part) for part in match.groups())
    if h1 > 23 or h2 > 23 or m1 > 59 or m2 > 59:
        raise ValueError("--poll-hours must use times between 00:00 and 23:59.")
    start, end = h1 * 60 + m1, h2 * 60 + m2
    if end <= start:
        raise ValueError("--poll-hours must end after it starts (on the same day).")
    return start, end


def time_slots(start: int, end: int, every_minutes: int) -> list[str]:
    if every_minutes < 1:
        raise ValueError("--poll-minutes must be at least 1.")
    return [f"{t // 60:02d}:{t % 60:02d}" for t in range(start, end + 1, every_minutes)]


def schedule_configurations(mode: str, every_minutes: int, hours: str, time_zone: str, today: date) -> list[dict]:
    """Fabric job-scheduler configurations for the queue poller (a weekly schedule holds at most 99 times in practice)."""
    if mode not in POLL_MODES:
        raise ValueError(f"--poll must be one of {', '.join(POLL_MODES)}.")
    if mode == "none":
        return []
    window = {
        "startDateTime": f"{today.isoformat()}T00:00:00",
        "endDateTime": f"{today.replace(year=today.year + 1, day=min(today.day, monthrange(today.year + 1, today.month)[1])).isoformat()}T23:59:00",
        "localTimeZoneId": time_zone,
    }
    if mode == "always":
        if every_minutes < 1:
            raise ValueError("--poll-minutes must be at least 1.")
        return [{"type": "Cron", "interval": every_minutes, **window}]
    slots = time_slots(*parse_hours(hours), every_minutes)
    return [
        {"type": "Weekly", "weekdays": WEEKDAYS, "times": slots[i:i + MAX_TIMES_PER_SCHEDULE], **window}
        for i in range(0, len(slots), MAX_TIMES_PER_SCHEDULE)
    ]


def schedule_hint(mode: str, every_minutes: int, hours: str, time_zone: str, runner_name: str) -> str:
    """The app shows this while the runner is asleep."""
    if mode == "none":
        return f"No queue poller schedule is set. Run the {runner_name} notebook in Fabric to process queued work."
    if mode == "always":
        return f"Queued work starts within {every_minutes} minutes, when the queue poller notebook next checks."
    start, end = parse_hours(hours)
    window = f"{start // 60:02d}:{start % 60:02d}-{end // 60:02d}:{end % 60:02d}"
    return (f"Queued work starts within {every_minutes} minutes on weekdays {window} ({time_zone}). "
            f"At other times, run the {runner_name} notebook in Fabric.")


UNSAFE_ENV = re.compile(r"[\"$`\\\r\n]")


def env_label(text: str) -> str:
    """Make a display label safe for a double-quoted .env value (Vite expands $ and reads escapes)."""
    return UNSAFE_ENV.sub("", text).strip()


def env_file(values: dict[str, str]) -> str:
    lines = ["# Written by deploy/deploy.py. Build-time settings for the Fabric build; do not commit."]
    for key, value in values.items():
        if UNSAFE_ENV.search(value):
            raise ValueError(f"{key} contains a character that cannot go in a .env file: {value!r}")
        lines.append(f'{key}="{value}"')
    return "\n".join(lines) + "\n"


def notebook_url(workspace_id: str, notebook_id: str) -> str:
    return f"https://app.fabric.microsoft.com/groups/{workspace_id}/synapsenotebooks/{notebook_id}"


def sql_location(databases: list[dict], app_name: str) -> tuple[str, str] | None:
    """(server, database) of the app's SQL database from GET /workspaces/{id}/sqlDatabases."""
    for item in databases:
        props = item.get("properties") or {}
        if item.get("displayName") == app_name and props.get("serverFqdn") and props.get("databaseName"):
            return props["serverFqdn"].split(",")[0].strip(), props["databaseName"]
    return None


def deployment_for(deployments: dict, workspace_id: str, item_name: str) -> dict | None:
    """The Rayfin deployment record (rayfin/.deployments.json) for this workspace and app."""
    records = (deployments or {}).get("deployments") or {}
    for record in records.values():
        if record.get("fabricWorkspaceId") == workspace_id and record.get("itemName", item_name) == item_name:
            return record
    return None
