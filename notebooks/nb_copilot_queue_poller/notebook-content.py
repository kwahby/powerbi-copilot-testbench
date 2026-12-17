# Fabric notebook source

# METADATA ********************

# META {
# META   "kernel_info": {
# META     "name": "jupyter",
# META     "jupyter_kernel_name": "python3.11"
# META   },
# META   "dependencies": {}
# META }

# MARKDOWN ********************

# # Copilot test queue poller
#
# Runs on a schedule (deploy/deploy.py sets it; by default every 5 minutes on weekdays,
# 08:00-18:00). It checks the *Copilot Test Bench* app for requests (model lists, schema reads,
# expected-answer checks and test runs) and, when one is waiting and the runner is asleep, starts
# the runner notebook with `mode = "queue"`. The runner then stays awake for 20 minutes after its
# last request, so the app gets answers within seconds while someone is working in it. This
# notebook asks Copilot nothing.
#
# * Nothing queued: exits in seconds.
# * The runner is awake: exits, because the runner picks up the request itself.
# * To pause automatic pickup, turn off this notebook's schedule (Settings > Schedule).

# CELL ********************

# Deployment settings. deploy/deploy.py fills these in; when the SQL values are empty the poller
# looks up the app's SQL database (named APP_NAME) in this notebook's workspace.
APP_NAME = "Copilot Test Bench"
APP_SQL_SERVER = ""
APP_SQL_DATABASE = ""
RUNNER_NOTEBOOK = "nb_copilot_test_runner"
RUNNER_KEY = "default"  # keep in sync with the runner
RUNNER_TIMEOUT_SECONDS = 3 * 60 * 60
HEARTBEAT_FRESH_MINUTES = 5  # keep in sync with the runner

# METADATA ********************

# META {
# META   "language": "python",
# META   "language_group": "jupyter_python"
# META }

# CELL ********************

import json
import struct

import pyodbc
import requests

WORKSPACE_ID = notebookutils.runtime.context.get("currentWorkspaceId")


def app_db_location():
    if APP_SQL_SERVER and APP_SQL_DATABASE:
        return APP_SQL_SERVER, APP_SQL_DATABASE
    errors = []
    for audience in ("https://api.fabric.microsoft.com", "pbi"):
        try:
            response = requests.get(
                f"https://api.fabric.microsoft.com/v1/workspaces/{WORKSPACE_ID}/sqlDatabases",
                headers={"Authorization": f"Bearer {notebookutils.credentials.getToken(audience)}"}, timeout=60)
            response.raise_for_status()
        except Exception as error:
            errors.append(f"{audience}: {error}")
            continue
        for item in response.json().get("value") or []:
            properties = item.get("properties") or {}
            server = (properties.get("serverFqdn") or "").split(",")[0].strip()
            if item.get("displayName") == APP_NAME and server and properties.get("databaseName"):
                return server, properties["databaseName"]
        errors.append(f"no SQL database named '{APP_NAME}'")
        break
    raise RuntimeError("Could not find the app database (" + " | ".join(errors) + "). "
                       "Set APP_NAME, or APP_SQL_SERVER and APP_SQL_DATABASE, in the settings cell.")


def connect_app_db():
    server, database = app_db_location()
    drivers = sorted(d for d in pyodbc.drivers() if "ODBC Driver" in d and "SQL Server" in d)
    if not drivers:
        raise RuntimeError(f"No SQL Server ODBC driver is installed (found {pyodbc.drivers()}).")
    errors = []
    for audience in ("https://database.windows.net/", "sql"):
        try:
            token = notebookutils.credentials.getToken(audience).encode("utf-16-le")
            return pyodbc.connect(
                f"Driver={{{drivers[-1]}}};Server=tcp:{server},1433;Database={{{database}}};"
                "Encrypt=yes;TrustServerCertificate=no;Connection Timeout=60",
                attrs_before={1256: struct.pack(f"<I{len(token)}s", len(token), token)},
            )
        except Exception as error:
            errors.append(f"{audience}: {error}")
    raise RuntimeError("Could not connect to the app database. " + " | ".join(errors))


db = connect_app_db()
cursor = db.cursor()
queued = cursor.execute("SELECT COUNT(*) FROM dbo.RunRequests WHERE status = 'queued'").fetchone()[0]
awake = cursor.execute(
    "SELECT COUNT(*) FROM dbo.RunnerHeartbeats WHERE runnerKey = ? AND state <> 'stopped' "
    "AND lastSeenAt >= DATEADD(minute, ?, SYSUTCDATETIME())",
    RUNNER_KEY, -HEARTBEAT_FRESH_MINUTES,
).fetchone()[0]
db.close()
queued, awake = int(queued or 0), int(awake or 0)

if not queued:
    outcome = {"action": "idle", "queued": 0, "runnerAwake": bool(awake)}
elif awake:
    outcome = {"action": "runner awake", "queued": queued}
else:
    print(f"{queued} queued request(s); starting {RUNNER_NOTEBOOK}.")
    result = notebookutils.notebook.run(RUNNER_NOTEBOOK, RUNNER_TIMEOUT_SECONDS, {"mode": "queue"}, WORKSPACE_ID)
    outcome = {"action": "ran", "queued": queued, "runner": result}
print(json.dumps(outcome, default=str))

# METADATA ********************

# META {
# META   "language": "python",
# META   "language_group": "jupyter_python"
# META }

# CELL ********************

notebookutils.notebook.exit(json.dumps(outcome, default=str))

# METADATA ********************

# META {
# META   "language": "python",
# META   "language_group": "jupyter_python"
# META }