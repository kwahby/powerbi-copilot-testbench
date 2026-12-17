"""Checks deploy/settings.py and the deploy script's offline parts (no Fabric connection, no packages needed).

Run with: python tests/test_deploy.py
"""
import ast
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "deploy"))
import settings as cfg  # noqa: E402

RUNNER = (ROOT / "notebooks" / "nb_copilot_test_runner" / "notebook-content.py").read_text(encoding="utf-8")
POLLER = (ROOT / "notebooks" / "nb_copilot_queue_poller" / "notebook-content.py").read_text(encoding="utf-8")
WS = "11111111-2222-3333-4444-555555555555"


def raises(action, text):
    try:
        action()
    except ValueError as error:
        assert text in str(error), error
        return
    raise AssertionError(f"expected ValueError containing {text!r}")


def line(source, name):
    return next(row for row in source.splitlines() if row.startswith(f"{name} ="))


def test_notebook_settings():
    runner = cfg.apply_settings(RUNNER, {
        "APP_NAME": "My Bench", "APP_SQL_SERVER": "abc.database.fabric.microsoft.com",
        "APP_SQL_DATABASE": "My Bench-123", "CATALOG_WORKSPACE_IDS": [WS]})
    assert line(runner, "APP_NAME") == 'APP_NAME = "My Bench"'
    assert line(runner, "CATALOG_WORKSPACE_IDS").startswith(f'CATALOG_WORKSPACE_IDS = ["{WS}"]')
    assert line(runner, "APP_SQL_SERVER").startswith('APP_SQL_SERVER = "abc.database.fabric.microsoft.com"    # e.g.')
    assert line(runner, "APP_SQL_DATABASE").startswith('APP_SQL_DATABASE = "My Bench-123"  # e.g.')
    assert runner.count("\n") == RUNNER.count("\n")
    compile(runner, "runner", "exec")

    poller = cfg.apply_settings(POLLER, {"APP_NAME": 'Quote "bench"', "RUNNER_NOTEBOOK": "nb_copilot_test_runner"})
    assert ast.literal_eval(line(poller, "APP_NAME").split("=", 1)[1].split("#")[0].strip()) == 'Quote "bench"'
    assert "# keep in sync" in line(poller, "RUNNER_KEY")
    compile(poller, "poller", "exec")

    # An empty list means "all workspaces"; the indented parameter cell must not count as a settings line.
    assert line(cfg.set_setting(RUNNER, "CATALOG_WORKSPACE_IDS", []), "CATALOG_WORKSPACE_IDS").startswith(
        "CATALOG_WORKSPACE_IDS = []")
    raises(lambda: cfg.set_setting(RUNNER, "NOT_A_SETTING", "x"), "found 0")
    raises(lambda: cfg.set_setting("A = 1\nA = 2\n", "A", 3), "found 2")
    try:
        cfg.python_literal({"a": 1})
    except TypeError:
        pass
    else:
        raise AssertionError("dicts are not supported")


def test_catalog():
    assert cfg.catalog_workspace_ids("all", WS) == []
    assert cfg.catalog_workspace_ids("workspace", WS) == [WS]
    other = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    assert cfg.catalog_workspace_ids(f" {WS}, {other} ", WS) == [WS, other]
    raises(lambda: cfg.catalog_workspace_ids("Sales", WS), "--catalog")
    raises(lambda: cfg.catalog_workspace_ids(",", WS), "--catalog")


def test_schedules():
    today = date(2026, 2, 28)
    business = cfg.schedule_configurations("business-hours", 5, "08:00-18:00", "W. Europe Standard Time", today)
    assert [len(s["times"]) for s in business] == [99, 22]
    assert business[0]["times"][:2] == ["08:00", "08:05"] and business[1]["times"][-1] == "18:00"
    assert all(s["type"] == "Weekly" and s["weekdays"] == cfg.WEEKDAYS for s in business)
    assert business[0]["startDateTime"] == "2026-02-28T00:00:00"
    assert business[0]["endDateTime"] == "2027-02-28T23:59:00"
    assert business[0]["localTimeZoneId"] == "W. Europe Standard Time"

    assert len(cfg.schedule_configurations("business-hours", 15, "09:00-17:00", "UTC", today)[0]["times"]) == 33
    leap = cfg.schedule_configurations("always", 10, "08:00-18:00", "UTC", date(2028, 2, 29))
    assert leap == [{"type": "Cron", "interval": 10, "startDateTime": "2028-02-29T00:00:00",
                     "endDateTime": "2029-02-28T23:59:00", "localTimeZoneId": "UTC"}]
    assert cfg.schedule_configurations("none", 5, "bad", "UTC", today) == []
    assert cfg.schedule_configurations("always", 5, "", "UTC", date(2026, 12, 31))[0]["endDateTime"] == (
        "2027-12-31T23:59:00")

    raises(lambda: cfg.schedule_configurations("hourly", 5, "08:00-18:00", "UTC", today), "--poll")
    raises(lambda: cfg.schedule_configurations("business-hours", 0, "08:00-18:00", "UTC", today), "--poll-minutes")
    raises(lambda: cfg.schedule_configurations("always", 0, "08:00-18:00", "UTC", today), "--poll-minutes")
    raises(lambda: cfg.parse_hours("8-18"), "08:00-18:00")
    raises(lambda: cfg.parse_hours("18:00-08:00"), "end after")
    raises(lambda: cfg.parse_hours("08:00-24:00"), "between")
    assert cfg.parse_hours(" 7:30 - 19:45 ") == (450, 1185)

    assert "weekdays 08:00-18:00 (UTC)" in cfg.schedule_hint("business-hours", 5, "08:00-18:00", "UTC", "nb")
    assert "within 10 minutes" in cfg.schedule_hint("always", 10, "", "UTC", "nb")
    assert "Run the nb notebook" in cfg.schedule_hint("none", 5, "", "UTC", "nb")


def test_env_file():
    assert cfg.env_label(' Team "A" $HOME `x`\\ \n') == "Team A HOME x"
    text = cfg.env_file({"VITE_A": "one", "VITE_B": "Contoso Media - Demo"})
    assert text.startswith("# Written by deploy/deploy.py")
    assert 'VITE_A="one"\nVITE_B="Contoso Media - Demo"\n' in text
    raises(lambda: cfg.env_file({"VITE_A": "$secret"}), "VITE_A")
    raises(lambda: cfg.env_file({"VITE_A": "line\nbreak"}), "VITE_A")


def test_lookups():
    databases = [
        {"displayName": "Other", "properties": {"serverFqdn": "x.database.fabric.microsoft.com,1433", "databaseName": "Other-1"}},
        {"displayName": "Copilot Test Bench", "properties": {}},
        {"displayName": "Copilot Test Bench",
         "properties": {"serverFqdn": "srv.database.fabric.microsoft.com,1433", "databaseName": "Copilot Test Bench-9"}},
    ]
    assert cfg.sql_location(databases, "Copilot Test Bench") == ("srv.database.fabric.microsoft.com", "Copilot Test Bench-9")
    assert cfg.sql_location(databases, "Missing") is None
    assert cfg.sql_location([], "Copilot Test Bench") is None

    deployments = {"deployments": {
        "Other": {"fabricWorkspaceId": "other", "itemName": "Copilot Test Bench"},
        "Mine": {"fabricWorkspaceId": WS, "itemName": "Copilot Test Bench", "hostingUrl": "https://example"},
    }}
    assert cfg.deployment_for(deployments, WS, "Copilot Test Bench")["hostingUrl"] == "https://example"
    assert cfg.deployment_for(deployments, WS, "Another App") is None
    assert cfg.deployment_for({}, WS, "Copilot Test Bench") is None
    assert cfg.notebook_url(WS, "nb").endswith(f"/groups/{WS}/synapsenotebooks/nb")


def test_deploy_script_parses():
    compile((ROOT / "deploy" / "deploy.py").read_text(encoding="utf-8"), "deploy.py", "exec")


if __name__ == "__main__":
    for name, check in list(globals().items()):
        if name.startswith("test_"):
            check()
    print("All deploy checks passed.")
