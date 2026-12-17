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

# # Copilot test runner
#
# Does the Power BI work for the *Copilot Test Bench* app. The app cannot reach semantic
# models itself, so it queues requests and this notebook processes them:
#
# | Request | What the runner does |
# |---|---|
# | `catalog` | Lists the semantic models in the allowed workspaces (`CATALOG_WORKSPACE_IDS`). |
# | `schema` | Reads the tables, columns and measures of a project's two models. |
# | `validate` | Runs an expected-answer DAX query on both models and returns a preview. |
# | `run` | Asks Copilot every reviewed test case, runs its DAX and scores the answer. |
# | `purge` | Deletes everything that belonged to a deleted project. |
#
# **How to use**
#
# * `mode = "queue"` (default, used by the queue poller notebook): processes queued requests and
#   stays awake for `idle_minutes` after the last one, so the app gets quick answers.
# * `mode = "direct"`: runs `project` (name or ID) without the queue.
# * `mode = "diagnose"`: checks connections only. Set `diagnose_generate = True` to also make
#   one Copilot call.
#
# **Security.** Everything runs as the identity that runs this notebook (or owns its schedule).
# Every app user can therefore query, through this identity, the models in the workspaces listed
# in `CATALOG_WORKSPACE_IDS`. Only list workspaces whose data all app users may see.

# PARAMETERS CELL ********************

mode = "queue"             # "queue", "direct" or "diagnose"
idle_minutes = 20          # queue: stay awake this long after the last request
max_requests = 200         # queue: stop after this many requests in one notebook run
project = ""               # direct: project name or ID
target = "both"            # direct: "baseline", "candidate" or "both"
case_keys = ""             # direct: comma-separated case keys; empty = all reviewed cases
runs_override = 0          # direct: 0 = each case's own "runs" setting (1-20 otherwise)
include_variants = True    # direct: False = only the main wording of each case
note = ""                  # direct: change note shown in the app
diagnose_generate = False  # diagnose: also make one GenerateQuery (Copilot) call

# METADATA ********************

# META {
# META   "language": "python",
# META   "language_group": "jupyter_python"
# META }

# CELL ********************

# Deployment settings. deploy/deploy.py fills these in; when the SQL values are empty the runner
# looks up the app's SQL database (named APP_NAME) in this notebook's workspace.
APP_NAME = "Copilot Test Bench"
APP_SQL_SERVER = ""    # e.g. "xxxxxxxx.database.fabric.microsoft.com"
APP_SQL_DATABASE = ""  # e.g. "Copilot Test Bench-<guid>"

# Workspaces whose semantic models app users may pick and query through this notebook's identity.
# An empty list allows every workspace this identity can open.
CATALOG_WORKSPACE_IDS = []

MCP_URL = "https://api.fabric.microsoft.com/v1/mcp/powerbi"
FABRIC_API = "https://api.fabric.microsoft.com/v1"
RUNNER_KEY = "default"


def runtime_context(key, default=""):
    """A value from the notebook's runtime context (workspace ID, notebook name), or default."""
    try:
        return notebookutils.runtime.context.get(key) or default
    except Exception:
        return default


RUNNER_NAME = runtime_context("currentNotebookName", "the runner notebook")
HEARTBEAT_FRESH_MINUTES = 5   # keep in sync with the queue poller notebook
STALE_REQUEST_HOURS = 3
POLL_SECONDS = 15
VALIDATION_PREVIEW_ROWS = 20

TABLES = {
    "Project": "dbo.Projects",
    "TestCase": "dbo.TestCases",
    "TestRun": "dbo.TestRuns",
    "RunResult": "dbo.RunResults",
    "RunRequest": "dbo.RunRequests",
    "PrepChange": "dbo.PrepChanges",
    "ModelField": "dbo.ModelFields",
    "CatalogModel": "dbo.CatalogModels",
    "RunnerHeartbeat": "dbo.RunnerHeartbeats",
}

# METADATA ********************

# META {
# META   "language": "python",
# META   "language_group": "jupyter_python"
# META }

# CELL ********************

# Result comparison and scoring (scorer v2).
# Copilot names result columns freely ("Active Subscribers", "Net Revenue Q3 2026") and often
# adds context columns (Year, Quarter) or extra measures. Scorer v2 therefore judges the
# answer by its values: it lines rows up by the expected breakdown, finds each expected measure
# by name or else by matching values, and accepts extra columns as long as the expected numbers
# are all there. Reasons start with a stable label (Exact match, Values match, Wrong value,
# Missing breakdown, Missing rows, Extra rows, Too detailed, Empty result) that the app groups on.
import math
import re

SCORER_VERSION = "v2"

# Table names Copilot puts in front of column names ("Plan Plan Name"). Set per project from the
# models' schemas; longest first so "subscription billing" wins over "subscription".
TABLE_PREFIXES = []


def set_table_prefixes(table_names):
    names = {re.sub(r"\s+", " ", str(name).strip().lower()) for name in table_names if name and str(name).strip()}
    TABLE_PREFIXES[:] = sorted(names, key=len, reverse=True)


def normalize_column_name(value):
    name = value.strip().lower()
    name = re.sub(r"^'([^']+)'\s*\[([^\]]+)\]$", r"\2", name)
    name = re.sub(r"^\[([^\]]+)\]$", r"\1", name)
    for prefix in TABLE_PREFIXES:
        if name.startswith(prefix + " "):
            name = name[len(prefix) + 1:]
            break
    name = re.sub(r"^(total|sum of|average of)\s+", "", name)
    return re.sub(r"\s+", " ", name).strip()


def js_string(value):
    if value is None:
        return "(blank)"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


_SCALES = {"": 1.0, "%": 0.01, "k": 1e3, "m": 1e6, "b": 1e9, "bn": 1e9}


def parse_number_with_precision(value):
    """Return (number, rounding allowance) for a raw or display-formatted value, or (None, 0).

    ExecuteQuery returns model measures formatted ("$270,361", "12.5%", "1.2M"), so the
    allowance is half of the last displayed digit: "$270,361" may stand for 270,360.79.
    """
    if is_number(value):
        return (float(value), 0.0) if math.isfinite(value) else (None, 0.0)
    if not isinstance(value, str):
        return None, 0.0
    text = re.sub(r"[$€£¥\s]|\b(?:USD|EUR|GBP)\b", "", value.strip(), flags=re.I)
    negative = text.startswith("(") and text.endswith(")")
    match = re.fullmatch(r"([-+]?)([\d.,]*\d[\d.,]*)(%|k|m|bn|b)?", text.strip("()"), re.I)
    if not match:
        return None, 0.0
    digits = match.group(2)
    if "," in digits and "." in digits and digits.rfind(",") > digits.rfind("."):
        digits = digits.replace(".", "").replace(",", ".", 1)
    else:
        digits = digits.replace(",", "")
    try:
        number = float(digits)
    except ValueError:
        return None, 0.0
    decimals = len(digits.split(".", 1)[1]) if "." in digits else 0
    scale = _SCALES[(match.group(3) or "").lower()]
    if negative or match.group(1) == "-":
        number = -abs(number)
    return number * scale, 0.5 * 10 ** -decimals * scale


def parse_formatted_number(value):
    return parse_number_with_precision(value)[0]


def _is_blank(value):
    return value is None or (isinstance(value, str) and value.strip().lower() in ("", "(blank)"))


def _is_zero_or_blank(value):
    return _is_blank(value) or parse_formatted_number(value) == 0


def _key_text(value):
    text = re.sub(r"\s+", " ", js_string(value)).strip().lower()
    return re.sub(r"t00:00:00(\.0+)?z?$", "", text)


def display_column_name(name):
    match = re.fullmatch(r"\s*'?([^'\[]*)'?\s*\[([^\]]+)\]\s*", name)
    return match.group(2) if match else name.strip()


def measure_columns(columns):
    """Result columns that hold measures or expressions ("[Net Revenue]"), not group-by columns ("Plan[Name]")."""
    return [display_column_name(c) for c in columns if re.fullmatch(r"\s*\[[^\]]+\]\s*", c)]


def format_value(value):
    if is_number(value):
        number = float(value)
        return f"{number:,.0f}" if number.is_integer() else f"{number:,.2f}"
    return js_string(value)


def values_match(expected, actual, tolerance_pct):
    """Return (match, relative gap). Blank and zero count as the same answer."""
    if _is_blank(expected) or _is_blank(actual):
        other = actual if _is_blank(expected) else expected
        return _is_zero_or_blank(other), (0.0 if _is_zero_or_blank(other) else math.inf)
    number_expected, allow_expected = parse_number_with_precision(expected)
    number_actual, allow_actual = parse_number_with_precision(actual)
    if number_expected is None or number_actual is None:
        same = _key_text(expected) == _key_text(actual)
        return same, (0.0 if same else math.inf)
    difference = abs(number_actual - number_expected)
    allowed = max(tolerance_pct * abs(number_expected), allow_expected, allow_actual) + 1e-9
    gap = difference / abs(number_expected) if number_expected else (0.0 if difference == 0 else math.inf)
    return difference <= allowed, gap


def _reference_layout(reference, expected_measures):
    measures = {normalize_column_name(m) for m in expected_measures}
    names = [normalize_column_name(c["name"]) for c in reference["columns"]]
    measure_indexes = [i for i, name in enumerate(names) if name in measures]
    if not measure_indexes and names:
        measure_indexes = [len(names) - 1]
    return [i for i in range(len(names)) if i not in measure_indexes], measure_indexes


def _value_set(table, index):
    values = {_key_text(row[index]) for row in table["rows"]}
    return (values - {"(blank)"}) or values


def _map_group_columns(reference, candidate, group_indexes):
    """Match each expected breakdown column to the Copilot column holding the same labels."""
    mapping, used = {}, set()
    for g in group_indexes:
        reference_values = _value_set(reference, g)
        reference_name = normalize_column_name(reference["columns"][g]["name"])
        best = None
        for c, column in enumerate(candidate["columns"]):
            if c in used:
                continue
            overlap = len(reference_values & {_key_text(row[c]) for row in candidate["rows"]})
            if not overlap:
                continue
            score = (overlap / len(reference_values), normalize_column_name(column["name"]) == reference_name)
            if best is None or score > best[0]:
                best = (score, c)
        if best is None:
            return None, g
        mapping[g] = best[1]
        used.add(best[1])
    return mapping, None


def _describe_keys(rows, indexes, limit=3):
    labels = [" / ".join(js_string(row[i]) for i in indexes) or "(total)" for row in rows]
    more = f" and {len(labels) - limit} more" if len(labels) > limit else ""
    return ", ".join(labels[:limit]) + more


def compare_result_sets(reference, candidate, tolerance_pct, expected_measures=()):
    """Score Copilot's result against the reference by values, not by column names."""
    ref_columns, cand_columns = reference["columns"], candidate["columns"]
    ref_rows, cand_rows = reference["rows"], candidate["rows"]
    group_indexes, measure_indexes = _reference_layout(reference, expected_measures)
    if not cand_rows:
        if not ref_rows:
            return True, "Exact match: both results are empty."
        return False, "Empty result: Copilot's query returned no rows."
    if not ref_rows:
        return False, f"Extra rows: the expected answer has no rows, but Copilot returned {len(cand_rows)}."

    group_map, unmatched = _map_group_columns(reference, candidate, group_indexes)
    if group_map is None:
        name = display_column_name(ref_columns[unmatched]["name"])
        return False, f"Missing breakdown: Copilot's result is not broken down by {name}."
    cand_group = [group_map[g] for g in group_indexes]
    if not group_indexes and len(cand_rows) > 1:
        return False, f"Expected one result row; Copilot returned {len(cand_rows)} rows."
    cand_keys = [tuple(_key_text(row[c]) for c in cand_group) for row in cand_rows]
    if len(set(cand_keys)) < len(cand_keys):
        return False, (f"Too detailed: Copilot returned {len(cand_rows)} rows for "
                       f"{len(ref_rows)} expected groups (it split the answer further).")
    cand_by_key = dict(zip(cand_keys, cand_rows))
    ref_keys = [tuple(_key_text(row[g]) for g in group_indexes) for row in ref_rows]
    missing = [row for key, row in zip(ref_keys, ref_rows)
               if key not in cand_by_key and not all(_is_zero_or_blank(row[m]) for m in measure_indexes)]
    if missing:
        return False, f"Missing rows: Copilot's result has no row for {_describe_keys(missing, group_indexes)}."
    pairs = [(row, cand_by_key[key]) for key, row in zip(ref_keys, ref_rows) if key in cand_by_key]

    measure_columns = [c for c in range(len(cand_columns)) if c not in cand_group]
    measure_map = {}
    for m in measure_indexes:
        ref_name = normalize_column_name(ref_columns[m]["name"])
        label = display_column_name(ref_columns[m]["name"])
        if not measure_columns:
            return False, f"Missing measure: Copilot's result has no column for {label}."
        scored = []
        for c in measure_columns:
            matches, worst, first_miss = 0, 0.0, None
            for ref_row, cand_row in pairs:
                ok, gap = values_match(ref_row[m], cand_row[c], tolerance_pct)
                if ok:
                    matches += 1
                else:
                    worst = max(worst, gap)
                    first_miss = first_miss or (ref_row, cand_row)
            same_name = normalize_column_name(cand_columns[c]["name"]) == ref_name
            scored.append({"column": c, "matches": matches, "worst": worst, "miss": first_miss,
                           "same_name": same_name, "unused": c not in measure_map.values()})
        accepted = [s for s in scored if s["matches"] == len(pairs)]
        if accepted:
            best = max(accepted, key=lambda s: (s["same_name"], s["unused"], -s["column"]))
            measure_map[m] = best["column"]
            continue
        best = max(scored, key=lambda s: (s["same_name"], s["matches"], -s["worst"]))
        ref_row, cand_row = best["miss"]
        where = f" at {' / '.join(js_string(ref_row[g]) for g in group_indexes)}" if group_indexes else ""
        off = "" if math.isinf(best["worst"]) else f" ({best['worst'] * 100:.1f}% off)"
        column_name = display_column_name(cand_columns[best["column"]]["name"])
        return False, (f"Wrong value: {label}{where} is {format_value(cand_row[best['column']])}, "
                       f"expected {format_value(ref_row[m])}{off}; Copilot's column '{column_name}'.")

    notes = []
    extra_rows = []
    known = set(ref_keys)
    for key, row in zip(cand_keys, cand_rows):
        if key in known or all(_is_zero_or_blank(row[measure_map[m]]) for m in measure_map):
            continue
        is_total_label = all(part in ("(blank)", "total", "grand total", "all") for part in key)
        totals_match = all(
            values_match(sum(parse_formatted_number(r[m]) or 0 for r in ref_rows), row[measure_map[m]], tolerance_pct)[0]
            for m in measure_map)
        if is_total_label and totals_match:
            notes.append("Includes a total row.")
        else:
            extra_rows.append(row)
    if extra_rows:
        return False, f"Extra rows: Copilot also returned {_describe_keys(extra_rows, cand_group)}."

    renamed = [(ref_columns[r]["name"], cand_columns[c]["name"])
               for r, c in list(group_map.items()) + list(measure_map.items())
               if normalize_column_name(ref_columns[r]["name"]) != normalize_column_name(cand_columns[c]["name"])]
    used_columns = set(cand_group) | set(measure_map.values())
    extra_columns = [display_column_name(cand_columns[c]["name"]) for c in range(len(cand_columns)) if c not in used_columns]
    if not renamed and not extra_columns and not notes:
        return True, "Exact match: same values and columns."
    parts = ["Values match."]
    if renamed:
        parts.append("Column names differ: " + ", ".join(
            f"{display_column_name(old)} → '{display_column_name(new)}'" for old, new in renamed) + ".")
    if extra_columns:
        parts.append("Extra columns: " + ", ".join(extra_columns) + ".")
    return True, " ".join(parts + notes)


def score_unsupported_breakdown(reference, candidate, excluded_field=None):
    """Negative cases: pass unless Copilot still broke the answer down by the unsupported field."""
    group_indexes, _ = _reference_layout(reference, ())
    excluded = normalize_column_name(display_column_name(excluded_field or ""))
    targeted = [g for g in group_indexes
                if normalize_column_name(display_column_name(reference["columns"][g]["name"])) == excluded]
    labels = set()
    for g in targeted or group_indexes:
        labels |= {_key_text(row[g]) for row in reference["rows"]} - {"(blank)"}
    needed = min(2, len(labels))
    for c, column in enumerate(candidate["columns"]):
        if labels and len(labels & {_key_text(row[c]) for row in candidate["rows"]}) >= needed:
            field = display_column_name(excluded_field or column["name"])
            return False, (f"Unsupported breakdown: Copilot broke the answer down by {field}, "
                           "which this model cannot answer correctly.")
    return True, "Copilot avoided the unsupported breakdown."


DECLINE_REASONS = ("without an EVALUATE statement", "returned no daxQuery", "Copilot returned no DAX query")


def score_outcome(case, reference=None, candidate=None, declined=False, query_error=None):
    """Score one Copilot attempt and return (status, passed, reason).

    "error" is reserved for problems with the test bench itself; a decline or a DAX query that
    does not run is Copilot's answer and is scored like any other answer.
    """
    negative = bool(case.get("negative"))
    if declined:
        if negative:
            return "passed", True, "Copilot declined the unsupported question, as expected."
        return "failed", False, "Copilot declined: it returned no DAX query for this question."
    if query_error:
        return "failed", False, f"Copilot's query failed to run: {str(query_error)[:600]}"
    if reference is None:
        return "error", None, "Reference query failed, so the answer could not be scored."
    if negative:
        passed, reason = score_unsupported_breakdown(reference, candidate, case.get("excludedField"))
    else:
        passed, reason = compare_result_sets(reference, candidate, case["tolerancePct"], case["expectedMeasure"])
    return ("passed" if passed else "failed"), passed, reason


def summarize_layer(results):
    counts = {status: sum(1 for r in results if r["status"] == status) for status in ("passed", "failed", "error", "skipped")}
    attempted = counts["passed"] + counts["failed"] + counts["error"]
    return {**counts, "attempted": attempted, "passRate": None if attempted == 0 else counts["passed"] / attempted}


def case_passed(results, threshold):
    rate = summarize_layer(results)["passRate"]
    return None if rate is None else rate >= threshold


def table_preview(table, max_rows=6, max_chars=520):
    if not table:
        return "(no result)"
    lines = [" | ".join(c["name"] for c in table["columns"])]
    lines += [" | ".join(js_string(v) for v in row) for row in table["rows"][:max_rows]]
    if len(table["rows"]) > max_rows:
        lines.append(f"... {len(table['rows']) - max_rows} more rows")
    text = "\n".join(lines)
    return text if len(text) <= max_chars else text[: max_chars - 3] + "..."

# METADATA ********************

# META {
# META   "language": "python",
# META   "language_group": "jupyter_python"
# META }

# CELL ********************

# Power BI MCP client (GetSemanticModelSchema, GenerateQuery and ExecuteQuery).
import json
import re
import time
from datetime import datetime, timezone

import requests


class McpHttpError(Exception):
    def __init__(self, status, text, retry_after=None):
        super().__init__(f"HTTP {status}: {text}")
        self.status = status
        self.retry_after = retry_after


def _retry_delay(error, attempt):
    """Seconds to wait before retrying; honours Retry-After and the 'blocked until' time of a 429."""
    default = 10 * (attempt + 1)
    if getattr(error, "status", None) != 429:
        return default
    wait = None
    try:
        wait = float(error.retry_after) if error.retry_after else None
    except ValueError:
        wait = None
    match = re.search(r"blocked by the upstream service until: ([0-9/]+ [0-9:]+ [AP]M) \(UTC\)", str(error))
    if wait is None and match:
        until = datetime.strptime(match.group(1), "%m/%d/%Y %I:%M:%S %p").replace(tzinfo=timezone.utc)
        wait = (until - datetime.now(timezone.utc)).total_seconds() + 2
    return min(max(wait if wait is not None else 30 * (attempt + 1), 1), 180)


class McpToolError(RuntimeError):
    """The tool ran but reported an error, for example a DAX query that does not execute."""


class CopilotDeclined(RuntimeError):
    """GenerateQuery answered with text instead of a DAX query."""

    def __init__(self, text):
        super().__init__("Copilot returned no DAX query.")
        self.text = (text or "").strip()


class PowerBiMcp:
    def __init__(self, url, audiences=("pbi", "https://api.fabric.microsoft.com")):
        self.url = url
        self.audiences = list(audiences)
        self.audience = self.audiences[0]
        self.session_id = None
        self.protocol = None
        self.calls = 0
        self._next_id = 0
        self.http = requests.Session()

    def _headers(self):
        headers = {
            "Authorization": f"Bearer {notebookutils.credentials.getToken(self.audience)}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if self.session_id:
            headers["Mcp-Session-Id"] = self.session_id
        if self.protocol:
            headers["MCP-Protocol-Version"] = self.protocol
        return headers

    def _post(self, payload, timeout=300):
        response = self.http.post(self.url, headers=self._headers(), json=payload, timeout=timeout)
        if response.status_code >= 400:
            raise McpHttpError(response.status_code, response.text[:500], response.headers.get("Retry-After"))
        if response.headers.get("Mcp-Session-Id"):
            self.session_id = response.headers["Mcp-Session-Id"]
        if "id" not in payload:
            return None
        if "text/event-stream" in response.headers.get("Content-Type", ""):
            message = self._from_sse(response.text, payload["id"])
        else:
            message = response.json()
        if message.get("error"):
            error = message["error"]
            raise RuntimeError(f"MCP error {error.get('code')}: {error.get('message')}")
        return message.get("result", {})

    @staticmethod
    def _from_sse(text, request_id):
        for block in re.split(r"\r?\n\r?\n", text):
            data = "\n".join(line[5:].lstrip() for line in block.splitlines() if line.startswith("data:"))
            if not data:
                continue
            message = json.loads(data)
            if message.get("id") == request_id:
                return message
        raise RuntimeError("The MCP response stream ended without a result.")

    def _request(self, method, params):
        self._next_id += 1
        return self._post({"jsonrpc": "2.0", "id": self._next_id, "method": method, "params": params})

    def connect(self):
        last_error = None
        for audience in self.audiences:
            self.audience, self.session_id, self.protocol = audience, None, None
            try:
                result = self._request("initialize", {
                    "protocolVersion": "2025-06-18",
                    "capabilities": {},
                    "clientInfo": {"name": "powerbi-copilot-testbench-runner", "version": "1.0.0"},
                })
                self.protocol = result.get("protocolVersion")
                self._post({"jsonrpc": "2.0", "method": "notifications/initialized"})
                return result
            except McpHttpError as error:
                last_error = error
                if error.status not in (401, 403):
                    raise
        raise last_error

    def call_json(self, name, arguments, attempts=4):
        for attempt in range(attempts):
            self.calls += 1
            try:
                try:
                    result = self._request("tools/call", {"name": name, "arguments": arguments})
                except McpHttpError as error:
                    if error.status != 404 or not self.session_id:
                        raise
                    self.connect()
                    result = self._request("tools/call", {"name": name, "arguments": arguments})
                text = next((part.get("text") for part in result.get("content") or [] if part.get("type") == "text"), None)
                if result.get("isError"):
                    raise McpToolError(f"{name} failed: {text or 'tool returned an error without text content'}")
                if text is None:
                    if result.get("structuredContent") is not None:
                        return result["structuredContent"]
                    raise RuntimeError(f"{name} returned no text content.")
                try:
                    return json.loads(text)
                except json.JSONDecodeError as error:
                    raise RuntimeError(f"{name} returned invalid JSON: {error}") from error
            except Exception as error:
                if attempt < attempts - 1 and _is_transient(error):
                    time.sleep(_retry_delay(error, attempt))
                    continue
                raise

    def schema(self, model_id):
        payload = self.call_json("GetSemanticModelSchema", {"artifactId": model_id})
        if not isinstance(payload, dict) or not isinstance(payload.get("schema", {}).get("Tables"), list):
            raise RuntimeError("GetSemanticModelSchema returned an unexpected shape.")
        return payload

    def generate_query(self, model_id, prompt, schema):
        selection = {"tables": [
            {
                "name": table["Name"],
                "columns": [column["Name"] for column in table.get("Columns") or []],
                "measures": [measure["Name"] for measure in table.get("Measures") or []],
            }
            for table in schema["schema"]["Tables"]
        ]}
        payload = self.call_json("GenerateQuery", {"artifactId": model_id, "userInput": prompt, "schemaSelection": selection})
        query = payload.get("daxQuery") if isinstance(payload, dict) else None
        if not query or not re.search(r"\bEVALUATE\b", query, re.I):
            message = query or (payload.get("message") or payload.get("text") if isinstance(payload, dict) else None)
            raise CopilotDeclined(message if isinstance(message, str) else None)
        return query

    def execute_query(self, model_id, dax):
        payload = self.call_json("ExecuteQuery", {"artifactId": model_id, "daxQueries": [dax]})
        tables = (payload.get("executionResult") or {}).get("tables") if isinstance(payload, dict) else None
        if not tables:
            raise McpToolError("ExecuteQuery returned no result table.")
        table = tables[0]
        return {
            "columns": [{"name": c["name"], "type": c.get("type")} for c in table.get("columns", [])],
            "rows": table.get("rows", []),
        }


def _is_transient(error):
    if isinstance(error, McpHttpError):
        return error.status == 429 or error.status >= 500
    if isinstance(error, (requests.Timeout, requests.ConnectionError)):
        return True
    return re.search(r"\b(429|50[0-4])\b|timeout|timed out|throttl", str(error), re.I) is not None

# METADATA ********************

# META {
# META   "language": "python",
# META   "language_group": "jupyter_python"
# META }

# CELL ********************

# Fabric REST API: lists the workspaces and semantic models for the app's model picker.
import requests


class FabricApiError(RuntimeError):
    def __init__(self, status, text):
        super().__init__(f"Fabric API HTTP {status}: {text[:300]}")
        self.status = status


def fabric_get(url):
    if url.startswith("/"):
        url = FABRIC_API + url
    last = None
    for audience in ("pbi", "https://api.fabric.microsoft.com"):
        try:
            token = notebookutils.credentials.getToken(audience)
        except Exception as error:
            last = FabricApiError(0, f"no token for {audience}: {error}")
            continue
        for attempt in range(4):
            response = requests.get(url, headers={"Authorization": f"Bearer {token}"}, timeout=60)
            if response.status_code == 429 or response.status_code >= 500:
                time.sleep(min(float(response.headers.get("Retry-After") or 10 * (attempt + 1)), 60))
                continue
            break
        if response.status_code < 400:
            return response.json()
        last = FabricApiError(response.status_code, response.text)
        if response.status_code not in (401, 403):
            break
    raise last


def fabric_list(path):
    items, url = [], path
    while url:
        page = fabric_get(url)
        items.extend(page.get("value") or [])
        url = page.get("continuationUri")
    return items


def list_catalog():
    """Return ([(workspaceId, workspaceName, modelId, modelName)], [skipped workspace messages])."""
    if CATALOG_WORKSPACE_IDS:
        workspaces = []
        for workspace_id in CATALOG_WORKSPACE_IDS:
            try:
                workspaces.append(fabric_get(f"/workspaces/{workspace_id}"))
            except FabricApiError as error:
                workspaces.append({"id": workspace_id, "displayName": workspace_id, "error": str(error)})
    else:
        workspaces = [w for w in fabric_list("/workspaces") if w.get("type", "Workspace") == "Workspace"]
    models, skipped = [], []
    for workspace in workspaces:
        name = workspace.get("displayName") or workspace["id"]
        if workspace.get("error"):
            skipped.append(f"{name}: {workspace['error']}")
            continue
        try:
            for model in fabric_list(f"/workspaces/{workspace['id']}/semanticModels"):
                models.append((workspace["id"], name, model["id"], model.get("displayName") or model["id"]))
        except FabricApiError as error:
            skipped.append(f"{name}: {error}")
    return models, skipped

# METADATA ********************

# META {
# META   "language": "python",
# META   "language_group": "jupyter_python"
# META }

# CELL ********************

# App database access.
import json
import struct
import uuid
from datetime import datetime, timedelta, timezone

SQL_TOKEN_AUDIENCES = ("https://database.windows.net/", "sql")


def T(entity):
    return TABLES[entity]


def utc_now():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def app_db_location():
    """(server, database) of the app's SQL database: the settings, or a lookup by APP_NAME."""
    global APP_SQL_SERVER, APP_SQL_DATABASE
    if APP_SQL_SERVER and APP_SQL_DATABASE:
        return APP_SQL_SERVER, APP_SQL_DATABASE
    workspace_id = runtime_context("currentWorkspaceId")
    if not workspace_id:
        raise RuntimeError("Set APP_SQL_SERVER and APP_SQL_DATABASE in the settings cell.")
    names = []
    for item in fabric_list(f"/workspaces/{workspace_id}/sqlDatabases"):
        names.append(item.get("displayName"))
        properties = item.get("properties") or {}
        server = (properties.get("serverFqdn") or "").split(",")[0].strip()
        if item.get("displayName") == APP_NAME and server and properties.get("databaseName"):
            APP_SQL_SERVER, APP_SQL_DATABASE = server, properties["databaseName"]
            return APP_SQL_SERVER, APP_SQL_DATABASE
    raise RuntimeError(
        f"No SQL database named '{APP_NAME}' in this workspace (found {names}). Set APP_NAME, or "
        "APP_SQL_SERVER and APP_SQL_DATABASE, in the settings cell.")


def connect_app_db():
    import pyodbc

    server, database = app_db_location()

    drivers = [d for d in pyodbc.drivers() if "ODBC Driver" in d and "SQL Server" in d]
    if not drivers:
        raise RuntimeError(f"No SQL Server ODBC driver is installed (found {pyodbc.drivers()}).")
    driver = sorted(drivers)[-1]
    errors = []
    for audience in SQL_TOKEN_AUDIENCES:
        try:
            token = notebookutils.credentials.getToken(audience).encode("utf-16-le")
        except Exception as error:
            errors.append(f"{audience}: {error}")
            continue
        token_struct = struct.pack(f"<I{len(token)}s", len(token), token)
        try:
            return pyodbc.connect(
                f"Driver={{{driver}}};Server=tcp:{server},1433;Database={{{database}}};"
                "Encrypt=yes;TrustServerCertificate=no;Connection Timeout=60",
                attrs_before={1256: token_struct},
            )
        except Exception as error:
            errors.append(f"{audience}: {error}")
    raise RuntimeError("Could not connect to the app database. " + " | ".join(errors))


def rows_as_dicts(cursor):
    names = [column[0] for column in cursor.description]
    return [dict(zip(names, row)) for row in cursor.fetchall()]


def query(db, sql, *params):
    cursor = db.cursor()
    cursor.execute(sql, *params)
    return rows_as_dicts(cursor)


def execute(db, sql, *params, commit=True):
    cursor = db.cursor()
    cursor.execute(sql, *params)
    count = cursor.rowcount
    if commit:
        db.commit()
    return count


def clip(value, size):
    return None if not value else str(value)[:size]


def load_json(text, default):
    try:
        value = json.loads(text) if text else default
    except (TypeError, ValueError):
        return default
    return value if value is not None else default


def fit_json(result, limit=4000):
    """Serialise a {side: preview} result into at most `limit` characters, dropping rows first."""
    result = json.loads(json.dumps(result, default=str))
    sides = [s for s in result.values() if isinstance(s, dict)]

    def size():
        return len(json.dumps(result, separators=(",", ":")))

    while size() > limit:
        widest = max(sides, key=lambda s: len(s.get("rows") or []), default=None)
        if not widest or len(widest.get("rows") or []) <= 2:
            break
        widest["rows"] = widest["rows"][: max(2, len(widest["rows"]) // 2)]
    if size() > limit:
        for side in sides:
            side["rows"] = [[v[:40] + "..." if isinstance(v, str) and len(v) > 43 else v for v in row]
                            for row in side.get("rows") or []]
            side["columns"] = [c[:80] for c in side.get("columns") or []]
            side["measures"] = [m[:80] for m in side.get("measures") or []]
            if side.get("error"):
                side["error"] = side["error"][:300]
    if size() > limit:
        for side in sides:
            side["rows"] = []
    if size() > limit:
        return json.dumps({k: {"ok": bool(v.get("ok")), "columns": [], "rows": [], "rowCount": v.get("rowCount", 0),
                               "error": (v.get("error") or "The result is too large to preview.")[:300]}
                           for k, v in result.items() if isinstance(v, dict)}, separators=(",", ":"))
    return json.dumps(result, separators=(",", ":"))


# ---- projects and cases

def normalize_project(row):
    if not row:
        return None
    project = dict(row)
    project["id"] = str(project["id"])
    for key in ("defaultTolerancePct", "defaultPassThreshold"):
        project[key] = float(project[key])
    project["defaultRuns"] = int(project["defaultRuns"])
    project["archived"] = bool(project["archived"])
    return project


def load_project(db, project_ref):
    """Find a project by ID (requests) or by name (direct mode)."""
    rows = query(db, f"SELECT * FROM {T('Project')} WHERE id = TRY_CONVERT(uniqueidentifier, ?)", project_ref)
    if not rows:
        rows = query(db, f"SELECT * FROM {T('Project')} WHERE name = ? AND archived = 0", project_ref)
    return normalize_project(rows[0]) if rows else None


def side_label(project, side):
    return project["baselineLabel" if side == "baseline" else "candidateLabel"] or side


def side_model(project, side):
    prefix = "baseline" if side == "baseline" else "candidate"
    return project[f"{prefix}ModelId"], project[f"{prefix}ModelName"]


def normalize_case(row):
    return {
        "id": str(row["id"]),
        "caseKey": row["caseKey"],
        "category": row["category"],
        "prompt": row["prompt"],
        "variants": [v for v in load_json(row["variantsJson"], []) if isinstance(v, str) and v.strip()],
        "referenceDax": row["referenceDax"],
        "reviewed": bool(row["reviewed"]),
        "expectedMeasure": [m for m in load_json(row["expectedMeasureJson"], []) if isinstance(m, str)],
        "tolerancePct": float(row["tolerancePct"]),
        "runs": int(row["runs"]),
        "passThreshold": float(row["passThreshold"]),
        "critical": bool(row["critical"]),
        "negative": bool(row["negative"]),
        "excludedField": row["excludedField"],
    }


CASE_COLUMNS = ("id, caseKey, category, prompt, variantsJson, referenceDax, reviewed, expectedMeasureJson, "
                "tolerancePct, runs, passThreshold, critical, negative, excludedField")


def load_cases(db, project_id, keys=None, ids=None):
    rows = query(db, f"SELECT {CASE_COLUMNS} FROM {T('TestCase')} WHERE projectId = ? ORDER BY caseKey", project_id)
    cases = [normalize_case(row) for row in rows]
    if keys:
        wanted = {k.lower() for k in keys}
        cases = [c for c in cases if c["caseKey"].lower() in wanted]
    if ids is not None:
        wanted = {str(i).lower() for i in ids}
        cases = [c for c in cases if c["id"].lower() in wanted]
    return cases


def parse_case_keys(value):
    if not value:
        return None
    if isinstance(value, str) and value.strip().startswith("["):
        value = load_json(value, [])
    if isinstance(value, str):
        value = value.split(",")
    keys = [str(key).strip() for key in value if key and str(key).strip()]
    return keys or None


# ---- runs and results

def insert_run(db, run):
    execute(db,
        f"INSERT INTO {T('TestRun')} (projectId, runId, startedAt, finishedAt, target, modelId, modelName, note, "
        "status, totalCalls, passRate, failedCriticalCases) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 'running', 0, NULL, 0)",
        run["projectId"], run["runId"], run["startedAt"], run["target"], run["modelId"], run["modelName"][:256],
        run["note"][:1000])


def finish_run(db, run_id, status, total_calls, pass_rate, failed_critical):
    execute(db,
        f"UPDATE {T('TestRun')} SET status = ?, finishedAt = ?, totalCalls = ?, passRate = ?, failedCriticalCases = ? "
        "WHERE runId = ?",
        status, utc_now(), total_calls, None if pass_rate is None else round(pass_rate, 2), failed_critical, run_id)


def insert_results(db, results):
    if not results:
        return
    db.cursor().executemany(
        f"INSERT INTO {T('RunResult')} (projectId, runId, caseKey, target, prompt, variantIndex, runNo, status, "
        "passed, reason, generatedDaxPreview, answerPreview, durationMs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            (r["projectId"], r["runId"], r["caseKey"][:120], r["target"], r["prompt"][:2000], r["variantIndex"],
             r["runNo"], r["status"], r["passed"], r["reason"][:2000], clip(r.get("generatedDax"), 3000),
             clip(r.get("answerPreview"), 1200), int(r["durationMs"]))
            for r in results
        ],
    )
    db.commit()


# ---- requests and heartbeat

REQUEST_KEYS = ("id", "projectId", "kind", "target", "caseKeysJson", "runsOverride", "includeVariants",
                "payloadJson", "note")


def claim_request(db, quick_only=False):
    """Atomically take the oldest queued request; quick requests go before test runs and purges."""
    kinds = "AND kind IN ('catalog', 'schema', 'validate')" if quick_only else ""
    cursor = db.cursor()
    cursor.execute(
        "WITH next_request AS ("
        f" SELECT TOP (1) * FROM {T('RunRequest')} WITH (READPAST, UPDLOCK, ROWLOCK)"
        f" WHERE status = 'queued' {kinds}"
        " ORDER BY CASE WHEN kind IN ('run', 'purge') THEN 1 ELSE 0 END, requestedAt)"
        " UPDATE next_request SET status = 'running', startedAt = SYSUTCDATETIME(),"
        f" message = 'Picked up by {RUNNER_NAME}.'"
        " OUTPUT " + ", ".join(f"inserted.{key}" for key in REQUEST_KEYS) + ";"
    )
    row = cursor.fetchone()
    db.commit()
    if not row:
        return None
    request = dict(zip(REQUEST_KEYS, row))
    request["id"] = str(request["id"])
    return request


def request_status(db, request_id):
    rows = query(db, f"SELECT status FROM {T('RunRequest')} WHERE id = TRY_CONVERT(uniqueidentifier, ?)", request_id)
    return rows[0]["status"] if rows else None


def update_request_message(db, request_id, message):
    execute(db, f"UPDATE {T('RunRequest')} SET message = ? "
                "WHERE id = TRY_CONVERT(uniqueidentifier, ?) AND status = 'running'",
            message[:2000], request_id)


def complete_request(db, request_id, status, message, run_ids=None, result_json=None):
    """Finish a request unless the app cancelled it meanwhile."""
    if not request_id:
        return
    execute(db,
        f"UPDATE {T('RunRequest')} SET status = ?, finishedAt = SYSUTCDATETIME(), runIdsJson = ?, resultJson = ?, "
        "message = ? WHERE id = TRY_CONVERT(uniqueidentifier, ?) AND status <> 'cancelled'",
        status, json.dumps(run_ids)[:400] if run_ids else None, result_json, message[:2000], request_id)


def read_heartbeat(db):
    rows = query(db, f"SELECT * FROM {T('RunnerHeartbeat')} WHERE runnerKey = ?", RUNNER_KEY)
    return rows[0] if rows else None


def heartbeat_is_fresh(row, now=None):
    if not row or row["state"] == "stopped" or not row["lastSeenAt"]:
        return False
    return row["lastSeenAt"] >= (now or utc_now()) - timedelta(minutes=HEARTBEAT_FRESH_MINUTES)


class Heartbeat:
    """Tells the app whether the runner is awake or busy, and until when it stays awake."""

    def __init__(self, db, idle_minutes):
        self.db, self.idle_minutes = db, idle_minutes
        self.last_work = utc_now()
        self.started = utc_now()

    def awake_until(self):
        return self.last_work + timedelta(minutes=self.idle_minutes)

    def beat(self, state, message=None, request_id=None, worked=False):
        now = utc_now()
        if worked:
            self.last_work = now
        awake = None if state == "stopped" else max(self.awake_until(), now)
        count = execute(self.db,
            f"UPDATE {T('RunnerHeartbeat')} SET state = ?, lastSeenAt = ?, startedAt = ?, awakeUntil = ?, "
            "currentRequestId = ?, message = ? WHERE runnerKey = ?",
            state, now, self.started, awake, request_id, clip(message, 1000), RUNNER_KEY)
        if count == 0:
            execute(self.db,
                f"INSERT INTO {T('RunnerHeartbeat')} (runnerKey, state, lastSeenAt, startedAt, awakeUntil, "
                "currentRequestId, message) VALUES (?, ?, ?, ?, ?, ?, ?)",
                RUNNER_KEY, state, now, self.started, awake, request_id, clip(message, 1000))


def fail_stale_work(db, previous_heartbeat):
    """Fail requests and runs left 'running' by a runner that stopped unexpectedly."""
    if heartbeat_is_fresh(previous_heartbeat):
        cutoff = utc_now() - timedelta(hours=STALE_REQUEST_HOURS)
    else:
        cutoff = utc_now() + timedelta(minutes=1)
    requests_failed = execute(db,
        f"UPDATE {T('RunRequest')} SET status = 'failed', finishedAt = SYSUTCDATETIME(), "
        "message = 'The runner stopped before this request finished. Queue it again.' "
        "WHERE status = 'running' AND startedAt < ?", cutoff)
    runs_failed = execute(db,
        f"UPDATE {T('TestRun')} SET status = 'partial', finishedAt = SYSUTCDATETIME() "
        "WHERE status = 'running' AND startedAt < ?", cutoff)
    return requests_failed, runs_failed

# METADATA ********************

# META {
# META   "language": "python",
# META   "language_group": "jupyter_python"
# META }

# CELL ********************

# Request handlers.
class RequestCancelled(Exception):
    pass


def new_run_id():
    return f"{datetime.now(timezone.utc):%Y%m%dT%H%M%S}-{uuid.uuid4().hex[:8]}"


def answer_preview(reference, candidate, declined_text=None, reference_from=None):
    if declined_text is not None:
        preview = f"Copilot response (no DAX):\n{declined_text[:500] or '(empty)'}"
    else:
        preview = f"Copilot result:\n{table_preview(candidate)}" if candidate else "Copilot result: (none)"
    if reference:
        source = f" (from the {reference_from} model)" if reference_from else ""
        preview += f"\n\nExpected{source}:\n{table_preview(reference)}"
    return preview


def describe(summaries):
    return "; ".join(
        f"{s['label']}: {s['passed']}/{s['attempted']} passed"
        + (f", {s['errors']} errors" if s["errors"] else "")
        + (f", {s['failedCriticalCases']} critical failed" if s["failedCriticalCases"] else "")
        for s in summaries
    ) or "No runs were created."


class Runner:
    def __init__(self, db, heartbeat=None):
        self.db = db
        self.heartbeat = heartbeat
        self.mcp = None
        self.current = None
        self.references = {}

    # -- shared helpers

    def power_bi(self):
        if self.mcp is None:
            mcp = PowerBiMcp(MCP_URL)
            mcp.connect()
            self.mcp = mcp
        return self.mcp

    def calls(self):
        return self.mcp.calls if self.mcp else 0

    def beat(self, message):
        if self.heartbeat:
            self.heartbeat.beat("busy", message, self.current and self.current.get("id"), worked=True)

    def progress(self, request, message):
        self.beat(message)
        if request.get("id"):
            update_request_message(self.db, request["id"], message)

    def check_cancelled(self, request):
        if request.get("id") and request_status(self.db, request["id"]) == "cancelled":
            raise RequestCancelled()

    def project_for(self, request):
        project = load_project(self.db, request.get("projectId") or "")
        if not project:
            raise ValueError("The project no longer exists.")
        if project["archived"] and request["kind"] != "purge":
            raise ValueError("The project was deleted.")
        return project

    def require_catalog(self, project):
        """Only models the runner listed itself, from the allowed workspaces, may be queried."""
        allowed_workspaces = {w.lower() for w in CATALOG_WORKSPACE_IDS}
        workspace = project["workspaceId"].lower()

        def missing_sides():
            rows = query(self.db, f"SELECT workspaceId, modelId FROM {T('CatalogModel')}")
            allowed = {(r["workspaceId"].lower(), r["modelId"].lower()) for r in rows}
            return [side for side in ("baseline", "candidate")
                    if (allowed_workspaces and workspace not in allowed_workspaces)
                    or (workspace, side_model(project, side)[0].lower()) not in allowed]

        # The list is only filled on demand, so refresh it once before rejecting a model.
        if missing_sides():
            self.refresh_catalog()
        for side in missing_sides():
            model_id, model_name = side_model(project, side)
            raise PermissionError(
                f"The runner can't open the {side_label(project, side)} model '{model_name}'. It may have been "
                "renamed or deleted, or its workspace isn't one this runner is allowed to use "
                "(the runner owner can add it to CATALOG_WORKSPACE_IDS).")

    def preview(self, model_id, dax):
        try:
            table = self.power_bi().execute_query(model_id, dax)
        except McpToolError as error:
            return {"ok": False, "columns": [], "rows": [], "rowCount": 0, "error": str(error)[:800]}
        columns = [c["name"] for c in table["columns"]]
        return {"ok": True, "columns": columns, "rows": table["rows"][:VALIDATION_PREVIEW_ROWS],
                "rowCount": len(table["rows"]), "measures": measure_columns(columns)}

    def validate_dax(self, project, dax):
        return {side: self.preview(side_model(project, side)[0], dax) for side in ("baseline", "candidate")}

    # -- request kinds

    def handle(self, request):
        kind = request["kind"]
        if kind == "catalog":
            return self.handle_catalog(request)
        project = self.project_for(request)
        if kind == "purge":
            return self.handle_purge(request, project)
        self.require_catalog(project)
        if kind == "schema":
            return self.handle_schema(request, project)
        if kind == "validate":
            return self.handle_validate(request, project)
        if kind == "run":
            return self.handle_run(request, project)
        raise ValueError(f"Unknown request kind {kind!r}.")

    def handle_catalog(self, request):
        self.progress(request, "Listing semantic models.")
        return self.refresh_catalog()

    def refresh_catalog(self):
        models, skipped = list_catalog()
        now = utc_now()
        cursor = self.db.cursor()
        cursor.execute(f"DELETE FROM {T('CatalogModel')}")
        if models:
            cursor.executemany(
                f"INSERT INTO {T('CatalogModel')} (workspaceId, workspaceName, modelId, modelName, refreshedAt) "
                "VALUES (?, ?, ?, ?, ?)",
                [(w, wn[:256], m, mn[:256], now) for w, wn, m, mn in models])
        self.db.commit()
        workspaces = len({m[0] for m in models})
        message = f"Found {len(models)} semantic model(s) in {workspaces} workspace(s)."
        if skipped:
            message += " Skipped: " + "; ".join(skipped)
        return {"status": "done", "message": message}

    def handle_schema(self, request, project):
        rows, summary = [], []
        try:
            for side in ("baseline", "candidate"):
                model_id, _ = side_model(project, side)
                self.progress(request, f"Reading the {side_label(project, side)} model's tables and measures.")
                tables = self.power_bi().schema(model_id)["schema"]["Tables"]
                columns = measures = 0
                for table in tables:
                    for column in table.get("Columns") or []:
                        rows.append((side, table["Name"][:256], column["Name"][:256], "column",
                                     clip(column.get("DataType") or column.get("Type"), 60)))
                        columns += 1
                    for measure in table.get("Measures") or []:
                        rows.append((side, table["Name"][:256], measure["Name"][:256], "measure",
                                     clip(measure.get("DataType") or measure.get("Type"), 60)))
                        measures += 1
                summary.append(f"{side_label(project, side)}: {len(tables)} tables, {columns} columns, {measures} measures")
        except Exception as error:
            execute(self.db,
                f"UPDATE {T('Project')} SET schemaStatus = 'failed', schemaMessage = ?, schemaRefreshedAt = ? "
                "WHERE id = TRY_CONVERT(uniqueidentifier, ?)",
                f"Could not read the models: {error}"[:2000], utc_now(), project["id"])
            raise
        cursor = self.db.cursor()
        cursor.execute(f"DELETE FROM {T('ModelField')} WHERE projectId = ?", request["projectId"])
        if rows:
            cursor.executemany(
                f"INSERT INTO {T('ModelField')} (projectId, side, tableName, name, kind, dataType) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                [(request["projectId"],) + row for row in rows])
        cursor.execute(
            f"UPDATE {T('Project')} SET schemaStatus = 'ready', schemaMessage = ?, schemaRefreshedAt = ? "
            "WHERE id = TRY_CONVERT(uniqueidentifier, ?)",
            "; ".join(summary)[:2000], utc_now(), project["id"])
        self.db.commit()
        return {"status": "done", "message": "; ".join(summary)}

    def handle_validate(self, request, project):
        payload = load_json(request.get("payloadJson"), {})
        if payload.get("testCaseIds") is not None:
            cases = load_cases(self.db, request["projectId"], ids=payload["testCaseIds"])
            ok = 0
            for index, case in enumerate(cases, 1):
                self.progress(request, f"Checking expected answer {index} of {len(cases)}: {case['caseKey']}.")
                ok += self.save_expected(case["id"], self.validate_dax(project, case["referenceDax"]))
            return {"status": "done", "message": f"Checked {len(cases)} expected answer(s); {ok} ran on the "
                                                 f"{side_label(project, 'baseline')} model."}
        dax = (payload.get("dax") or "").strip()
        if not dax:
            raise ValueError("The request has no DAX query to check.")
        self.progress(request, "Running the expected-answer query on both models.")
        result = self.validate_dax(project, dax)
        case_id = payload.get("testCaseId")
        if case_id:
            saved = load_cases(self.db, request["projectId"], ids=[case_id])
            if saved and saved[0]["referenceDax"].strip() == dax:
                self.save_expected(case_id, result)
        message = "; ".join(
            f"{side_label(project, side)}: " + (f"{s['rowCount']} row(s)" if s["ok"] else "query failed")
            for side, s in result.items())
        return {"status": "done", "message": message, "resultJson": fit_json(result)}

    def save_expected(self, case_id, result):
        ok = bool(result["baseline"]["ok"])
        execute(self.db,
            f"UPDATE {T('TestCase')} SET expectedStatus = ?, expectedPreview = ?, expectedCheckedAt = ? "
            "WHERE id = TRY_CONVERT(uniqueidentifier, ?)",
            "ok" if ok else "failed", fit_json(result), utc_now(), case_id)
        return int(ok)

    def handle_purge(self, request, project):
        project_id = request["projectId"]
        cursor = self.db.cursor()
        counts = {}
        for entity in ("RunResult", "TestRun", "ModelField", "PrepChange", "TestCase"):
            cursor.execute(f"DELETE FROM {T(entity)} WHERE projectId = ?", project_id)
            counts[entity] = cursor.rowcount
        cursor.execute(
            f"DELETE FROM {T('RunRequest')} WHERE projectId = ? AND id <> TRY_CONVERT(uniqueidentifier, ?)",
            project_id, request["id"])
        cursor.execute(f"DELETE FROM {T('Project')} WHERE id = TRY_CONVERT(uniqueidentifier, ?)", project["id"])
        self.db.commit()
        return {"status": "done", "message": f"Deleted project '{project['name']}' with {counts['TestCase']} case(s), "
                                             f"{counts['TestRun']} run(s) and {counts['RunResult']} result(s)."}

    # -- test runs

    def handle_run(self, request, project):
        keys = parse_case_keys(request.get("caseKeysJson"))
        cases = [c for c in load_cases(self.db, request["projectId"], keys=keys) if c["reviewed"]]
        runs = int(request.get("runsOverride") or 0) or None
        if runs is not None and not 1 <= runs <= 20:
            raise ValueError("runs must be between 1 and 20.")
        include = request.get("includeVariants")
        include = True if include is None else bool(include)
        choice = request.get("target") or "both"
        sides = ["baseline", "candidate"] if choice == "both" else [choice]
        if any(side not in ("baseline", "candidate") for side in sides):
            raise ValueError(f"Unknown target {choice!r}; use baseline, candidate or both.")

        # Expected answers are checked automatically, so a run never depends on a manual check step.
        unchecked = {str(r["id"]).lower() for r in query(
            self.db, f"SELECT id FROM {T('TestCase')} WHERE projectId = ? AND expectedStatus = 'unchecked'",
            request["projectId"])}
        pending = [c for c in cases if c["id"].lower() in unchecked]
        for index, case in enumerate(pending, 1):
            self.check_cancelled(request)
            self.progress(request, f"Checking expected answer {index} of {len(pending)}: {case['caseKey']}.")
            try:
                self.save_expected(case["id"], self.validate_dax(project, case["referenceDax"]))
            except Exception as error:
                print(f"  Could not check the expected answer of {case['caseKey']}: {error}")

        schemas = {}
        for side in sides:
            self.progress(request, f"Reading the {side_label(project, side)} model schema.")
            schemas[side] = self.power_bi().schema(side_model(project, side)[0])
        set_table_prefixes(t["Name"] for s in schemas.values() for t in s["schema"]["Tables"])

        self.references = {}
        summaries = [self.run_side(request, project, side, schemas[side], cases, runs, include) for side in sides]
        return {"status": "done", "message": describe(summaries), "runIds": [s["runId"] for s in summaries],
                "summaries": summaries}

    def reference_for(self, project, side, case):
        """Expected answer on the tested model. If the query does not run on the comparison model
        (for example because a measure was renamed), the main model's answer is used instead."""
        def run_on(target_side):
            key = (target_side, case["id"])
            if key not in self.references:
                try:
                    table = self.power_bi().execute_query(side_model(project, target_side)[0], case["referenceDax"])
                    self.references[key] = (table, None)
                except McpToolError as error:
                    self.references[key] = (None, str(error))
            return self.references[key]

        reference, error = run_on(side)
        if reference is None and side == "candidate":
            fallback, _ = run_on("baseline")
            if fallback is not None:
                return fallback, None, side_label(project, "baseline")
        return reference, error, None

    def run_side(self, request, project, side, schema, cases, runs, include_variants):
        model_id, model_name = side_model(project, side)
        label = side_label(project, side)
        run = {"projectId": request["projectId"], "runId": new_run_id(), "startedAt": utc_now(), "target": side,
               "modelId": model_id, "modelName": model_name,
               "note": (request.get("note") or "").strip() or f"Run on the {label} model"}
        insert_run(self.db, run)
        calls_before = self.calls()
        all_results = []
        try:
            for index, case in enumerate(cases, 1):
                self.check_cancelled(request)
                self.progress(request, f"{label}: case {index} of {len(cases)} ({case['caseKey']}).")
                rows = self.run_case(project, side, schema, case, run, runs, include_variants)
                insert_results(self.db, rows)
                all_results.extend(rows)
                self.serve_quick_requests()
            metrics = summarize_layer(all_results)
            failed_critical = sum(
                1 for case in cases
                if case["critical"] and case_passed([r for r in all_results if r["caseKey"] == case["caseKey"]],
                                                    case["passThreshold"]) is False)
            status = "no_reviewed_cases" if not cases else ("completed_with_errors" if metrics["error"] else "completed")
            finish_run(self.db, run["runId"], status, self.calls() - calls_before, metrics["passRate"], failed_critical)
            print(f"  [{label}] {metrics['passed']}/{metrics['attempted']} passed, {metrics['error']} errors.")
            return {"runId": run["runId"], "side": side, "label": label, "status": status,
                    "passRate": metrics["passRate"], "passed": metrics["passed"], "attempted": metrics["attempted"],
                    "errors": metrics["error"], "failedCriticalCases": failed_critical}
        except BaseException:
            try:
                self.db.rollback()
                finish_run(self.db, run["runId"], "partial", self.calls() - calls_before,
                           summarize_layer(all_results)["passRate"], 0)
            except Exception as status_error:
                print(f"Could not mark run {run['runId']} as partial: {status_error}")
            raise

    def run_case(self, project, side, schema, case, run, runs, include_variants):
        model_id = side_model(project, side)[0]
        prompts = [case["prompt"]] + (case["variants"] if include_variants else [])
        attempts = [(p, vi, n) for vi, p in enumerate(prompts) for n in range(1, (runs or case["runs"]) + 1)]
        reference, reference_error, reference_from = self.reference_for(project, side, case)
        mcp = self.power_bi()
        rows = []
        for prompt, variant_index, run_no in attempts:
            self.beat(f"{side_label(project, side)}: {case['caseKey']} (wording {variant_index + 1}, run {run_no}).")
            started = time.monotonic()
            dax, candidate, declined_text = None, None, None
            try:
                try:
                    dax = mcp.generate_query(model_id, prompt, schema)
                except CopilotDeclined as declined:
                    declined_text = declined.text
                query_error = None
                if dax:
                    try:
                        candidate = mcp.execute_query(model_id, dax)
                    except McpToolError as error:
                        if _is_transient(error):
                            raise
                        query_error = str(error)
                if reference_error and not (declined_text is not None and case["negative"]):
                    status, passed, reason = "error", None, f"Expected-answer query failed: {reference_error}"
                else:
                    status, passed, reason = score_outcome(case, reference, candidate, declined_text is not None,
                                                           query_error)
            except Exception as error:
                status, passed, reason = "error", None, str(error)
            rows.append({"projectId": run["projectId"], "runId": run["runId"], "caseKey": case["caseKey"],
                         "target": side, "prompt": prompt, "variantIndex": variant_index, "runNo": run_no,
                         "status": status, "passed": passed, "reason": reason, "generatedDax": dax,
                         "answerPreview": answer_preview(reference, candidate, declined_text, reference_from),
                         "durationMs": int((time.monotonic() - started) * 1000)})
        return rows

    def serve_quick_requests(self, limit=5):
        """Answer catalog, schema and validate requests between test cases so the app stays responsive."""
        outer = self.current
        if outer is None or outer.get("quick"):
            return
        saved_references = self.references
        try:
            for _ in range(limit):
                request = claim_request(self.db, quick_only=True)
                if not request:
                    break
                request["quick"] = True
                self.process(request)
        finally:
            self.current = outer
            self.references = saved_references

    def process(self, request):
        self.current = request
        print(f"Processing {request['kind']} request {request['id']}.")
        self.beat(f"Working on a {request['kind']} request.")
        try:
            outcome = self.handle(request)
            complete_request(self.db, request["id"], outcome["status"], outcome["message"],
                             outcome.get("runIds"), outcome.get("resultJson"))
            print(f"  done: {outcome['message'][:300]}")
            return {"id": request["id"], "kind": request["kind"], "status": "done", "message": outcome["message"],
                    "runs": outcome.get("summaries", [])}
        except RequestCancelled:
            print("  cancelled in the app.")
            return {"id": request["id"], "kind": request["kind"], "status": "cancelled"}
        except Exception as error:
            try:
                self.db.rollback()
            except Exception:
                pass
            message = str(error) if isinstance(error, (ValueError, PermissionError)) else f"{type(error).__name__}: {error}"
            complete_request(self.db, request["id"], "failed", message)
            print(f"  failed: {message[:500]}")
            return {"id": request["id"], "kind": request["kind"], "status": "failed", "message": message[:500]}

# METADATA ********************

# META {
# META   "language": "python",
# META   "language_group": "jupyter_python"
# META }

# CELL ********************

# Diagnostics: confirms that this notebook can reach the app database, the Fabric API and Power BI MCP.
import platform
import sys


def diagnose():
    report = {"python": sys.version.split()[0], "platform": platform.platform()}
    try:
        import pyodbc
        report["odbcDrivers"] = pyodbc.drivers()
    except Exception as error:
        report["odbcDrivers"] = f"pyodbc unavailable: {error}"
    try:
        db = connect_app_db()
        counts = {}
        for entity, table in TABLES.items():
            try:
                counts[entity] = query(db, f"SELECT COUNT(*) AS n FROM {table}")[0]["n"]
            except Exception as error:
                db.rollback()
                counts[entity] = f"missing: {str(error)[:120]}"
        report["appDatabase"] = {"ok": True, "rows": counts,
                                 "login": query(db, "SELECT SUSER_SNAME() AS login")[0]["login"]}
        db.close()
    except Exception as error:
        report["appDatabase"] = {"ok": False, "error": str(error)[:800]}
    models = []
    try:
        models, skipped = list_catalog()
        report["catalog"] = {"ok": True, "models": [m[3] for m in models][:20], "skipped": skipped}
    except Exception as error:
        report["catalog"] = {"ok": False, "error": str(error)[:500]}
    mcp = PowerBiMcp(MCP_URL)
    try:
        info = mcp.connect()
        report["mcp"] = {"ok": True, "audience": mcp.audience, "server": info.get("serverInfo"), "protocol": mcp.protocol}
        if models:
            table = mcp.execute_query(models[0][2], 'EVALUATE ROW("ok", 1)')
            report["mcp"]["executeQuery"] = {"model": models[0][3], "rows": table["rows"]}
        if diagnose_generate and models:
            schema = mcp.schema(models[0][2])
            dax = mcp.generate_query(models[0][2], "How many rows does the largest table have?", schema)
            report["mcp"]["generateQuery"] = {"ok": True, "dax": dax[:300]}
    except Exception as error:
        report.setdefault("mcp", {})
        report["mcp"].update({"ok": False, "audience": mcp.audience, "error": str(error)[:800]})
    report["mcpCalls"] = mcp.calls
    return report

# METADATA ********************

# META {
# META   "language": "python",
# META   "language_group": "jupyter_python"
# META }

# CELL ********************

# Main
outcome = {"mode": mode, "requests": []}

if mode == "diagnose":
    outcome["diagnostics"] = diagnose()
    print(json.dumps(outcome["diagnostics"], indent=2, default=str))
elif mode == "direct":
    app_db = connect_app_db()
    runner = Runner(app_db)
    found = load_project(app_db, project.strip())
    if not found:
        raise ValueError(f"No project named or with ID {project!r}.")
    keys = parse_case_keys(case_keys)
    request = {"id": None, "projectId": found["id"], "kind": "run", "target": target,
               "caseKeysJson": json.dumps(keys) if keys else None, "runsOverride": int(runs_override) or None,
               "includeVariants": bool(include_variants), "payloadJson": None, "note": note or "Notebook run"}
    runner.current = {"id": None, "kind": "run", "quick": True}
    result = runner.handle(request)
    outcome["requests"].append({"kind": "run", "status": "done", "message": result["message"],
                                "runs": result["summaries"]})
    outcome["mcpCalls"] = runner.calls()
    print(result["message"])
    app_db.close()
elif mode == "queue":
    app_db = connect_app_db()
    previous = read_heartbeat(app_db)
    if heartbeat_is_fresh(previous):
        outcome["skipped"] = f"Another runner is awake (last seen {previous['lastSeenAt']:%H:%M:%S} UTC)."
        print(outcome["skipped"])
    else:
        stale_requests, stale_runs = fail_stale_work(app_db, previous)
        if stale_requests or stale_runs:
            print(f"Marked {stale_requests} stale request(s) as failed and {stale_runs} run(s) as partial.")
        heartbeat = Heartbeat(app_db, float(idle_minutes))
        runner = Runner(app_db, heartbeat)
        heartbeat.beat("idle", "Waiting for requests.")
        try:
            while len(outcome["requests"]) < int(max_requests):
                request = claim_request(app_db)
                if request:
                    outcome["requests"].append(runner.process(request))
                    runner.current = None
                    heartbeat.beat("idle", "Waiting for requests.", worked=True)
                    continue
                if utc_now() >= heartbeat.awake_until():
                    break
                heartbeat.beat("idle", "Waiting for requests.")
                time.sleep(POLL_SECONDS)
        finally:
            try:
                heartbeat.beat("stopped", f"Asleep. Handled {len(outcome['requests'])} request(s).")
            except Exception as error:
                print(f"Could not write the final heartbeat: {error}")
        outcome["mcpCalls"] = runner.calls()
    app_db.close()
    print(f"Handled {len(outcome['requests'])} request(s).")
else:
    raise ValueError(f"Unknown mode {mode!r}; use queue, direct or diagnose.")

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
