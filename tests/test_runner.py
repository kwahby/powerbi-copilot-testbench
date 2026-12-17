"""Checks the runner notebook's scorer and request logic offline (no Fabric connection).

Run with: python tests/test_runner.py
"""
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[1] / "notebooks" / "nb_copilot_test_runner" / "notebook-content.py"
SAMPLE_TABLES = ["Subscription Billing", "Viewing Activity", "Customer", "Date", "Plan", "Region", "Title"]


def cells():
    return [c.split("# METADATA ********************")[0] for c in SOURCE.read_text(encoding="utf-8").split("# CELL ********************")]


def load(markers, namespace=None):
    namespace = namespace if namespace is not None else {}
    for marker in markers:
        exec(next(c for c in cells() if marker in c), namespace)
    return namespace


def table(columns, rows):
    """columns: names, or (name, type) pairs."""
    return {"columns": [{"name": c, "type": "String"} if isinstance(c, str) else {"name": c[0], "type": c[1]} for c in columns],
            "rows": rows}


def expect(result, passed, prefix):
    assert result[0] is passed and result[1].startswith(prefix), result

class FakeMcp:
    """ExecuteQuery/GenerateQuery stand-in: answers by model ID."""

    calls = 0

    def __init__(self, answers, generated):
        self.answers, self.generated = answers, generated

    def execute_query(self, model_id, dax):
        answer = self.answers[(model_id, dax)]
        if isinstance(answer, Exception):
            raise answer
        return answer

    def generate_query(self, model_id, prompt, schema):
        answer = self.generated[(model_id, prompt)]
        if isinstance(answer, Exception):
            raise answer
        return answer



def check_scorer():
    ns = load(["def compare_result_sets"])
    ns["set_table_prefixes"](SAMPLE_TABLES)
    normalize, compare, parse = ns["normalize_column_name"], ns["compare_result_sets"], ns["parse_formatted_number"]
    precision = ns["parse_number_with_precision"]

    assert normalize("'Date'[Year]") == "year"
    assert normalize("Plan Plan Name") == "plan name"
    assert normalize("Region Region") == "region"
    assert parse("$1,234.50") == 1234.5
    assert parse("1.234,50") == 1234.5
    assert parse("12.5%") == 0.125
    assert parse("(12.5)") == -12.5
    assert precision("$270,361") == (270361.0, 0.5)
    assert precision("1.2M") == (1200000.0, 50000.0)
    assert parse("Premium") is None and parse("Q3") is None and parse("2024 Q4") is None

    # Same columns in another order, with the table prefix Copilot adds.
    reference = table([("Region Region", "String"), ("Streams", "Int64")], [["Europe", 20], ["West", 10]])
    candidate = table([("Region", "String"), ("Streams", "Int64")], [["West", 10], ["Europe", 20]])
    assert compare(reference, candidate, 0, ["Streams"]) == (True, "Exact match: same values and columns.")

    # Renamed measure: the numbers match, so the answer is right.
    reference = table([("Plan[Plan Name]", "String"), ("[Active Customers]", "String")],
                      [["Basic", "1,927"], ["Premium", "1,208"], ["Standard", "2,199"]])
    candidate = table([("Plan[Plan Name]", "String"), ("[Active Subscribers]", "String")],
                      [["Premium", "1,208"], ["Basic", "1,927"], ["Standard", "2,199"]])
    assert compare(reference, candidate, 0.01, ["Active Customers"]) == (
        True, "Values match. Column names differ: Active Customers → 'Active Subscribers'.")

    # Context columns around a single number ("last quarter" answered with its Year and Quarter).
    reference = table([("[Net Revenue]", "String")], [["$270,361"]])
    candidate = table([("Date[Year]", "Int64"), ("Date[Quarter]", "String"), ("[Net Revenue]", "Double")],
                      [[2026, "Q3", 270360.79000000097]])
    assert compare(reference, candidate, 0, ["Net Revenue"]) == (
        True, "Values match. Extra columns: Year, Quarter.")

    # Extra measures next to the requested ones (gross vs net with discounts and refunds).
    reference = table([("[Gross Revenue]", "String"), ("[Net Revenue]", "String")], [["$1,032,510", "$945,012"]])
    candidate = table([("Date[Year]", "Int64"), ("[Gross Revenue (Before Discounts/Refunds)]", "String"),
                       ("[Discounts]", "String"), ("[Refunds]", "String"), ("[Net Revenue (After Discounts/Refunds)]", "String"),
                       ("[Discount and Refund %]", "Double")],
                      [[2025, "$1,032,510", "$61,200", "$26,298", "$945,012", 0.0848]])
    expect(compare(reference, candidate, 0.01, ["Gross Revenue", "Net Revenue"]), True, "Values match. Column names differ")

    # Peak season: an extra dependent label column and raw floats against formatted values.
    reference = table([("Date[Year]", "Int64"), ("[Net Revenue]", "String")],
                      [[2024, "$135,016"], [2025, "$211,000"], [2026, "$192,402"]])
    candidate = table([("Date[Year]", "Int64"), ("Date[Year Quarter]", "String"), ("[Net Revenue Q4]", "Double")],
                      [[2024, "2024 Q4", 135015.83000000103], [2025, "2025 Q4", 210999.6], [2026, "2026 Q4", 192401.9]])
    expect(compare(reference, candidate, 0, ["Net Revenue"]), True, "Values match.")

    # Genuine failures from the Baseline run must still fail.
    candidate = table([("Date[Year]", "Int64"), ("[Peak Season Net Revenue]", "Double")],
                      [[2024, 135015.83], [2025, 210999.6], [2026, 270360.79]])
    assert compare(reference, candidate, 0.01, ["Net Revenue"]) == (False, (
        "Wrong value: Net Revenue at 2026 is 270,360.79, expected $192,402 (40.5% off); "
        "Copilot's column 'Peak Season Net Revenue'."))
    candidate = table([("Date[Year]", "Int64"), ("Date[Year Quarter]", "String"), ("[Net Revenue]", "String")],
                      [[2024, "2024 Q4", "$135,016"], [2025, "2025 Q4", "$211,000"], [2026, "2026 Q3", "$270,361"]])
    expect(compare(reference, candidate, 0.01, ["Net Revenue"]), False, "Wrong value: Net Revenue at 2026 is $270,361")
    reference = table([("Date[Year]", "Int64"), ("[Streams]", "String")],
                      [[2024, "1,997,506"], [2025, "2,906,800"], [2026, "3,394,532"]])
    candidate = table([("Date[Year]", "Int64"), ("[Viewing Volume]", "String")],
                      [[2024, "3,152,417"], [2025, "4,388,669"], [2026, "5,122,296"]])
    expect(compare(reference, candidate, 0.01, ["Streams"]), False, "Wrong value: Streams at 2024 is 3,152,417, expected 1,997,506 (57.8% off)")

    # Shape problems.
    quarters = [[year, q, 100] for year in (2024, 2025, 2026) for q in ("Q1", "Q2", "Q3", "Q4")]
    candidate = table([("Date[Year]", "Int64"), ("Date[Quarter]", "String"), ("[Streams]", "Int64")], quarters)
    expect(compare(reference, candidate, 0.01, ["Streams"]), False, "Too detailed: Copilot returned 12 rows for 3 expected groups")
    reference = table([("Region", "String"), ("Streams", "Int64")], [["East", 12], ["West", 10]])
    expect(compare(reference, table([("Streams", "Int64")], [[22]]), 0, ["Streams"]), False,
           "Missing breakdown: Copilot's result is not broken down by Region.")
    candidate = table([("Region", "String"), ("Streams", "Int64")], [["East", 12]])
    assert compare(reference, candidate, 0, ["Streams"]) == (False, "Missing rows: Copilot's result has no row for West.")
    candidate = table([("Region", "String"), ("Streams", "Int64")], [["East", 12], ["West", 10], ["North", 4]])
    assert compare(reference, candidate, 0, ["Streams"]) == (False, "Extra rows: Copilot also returned North.")
    candidate = table([("Region", "String"), ("Streams", "Int64")], [["East", 12], ["West", 10], [None, 22]])
    assert compare(reference, candidate, 0, ["Streams"]) == (True, "Values match. Includes a total row.")
    reference = table([("Net Revenue", "Double")], [[100]])
    assert compare(reference, table([("Net Revenue", "Double")], []), 0.01, ["Net Revenue"]) == (
        False, "Empty result: Copilot's query returned no rows.")
    expect(compare(reference, table([("Net Revenue", "Double")], [[100], [100]]), 0.01, ["Net Revenue"]), False,
           "Expected one result row; Copilot returned 2 rows.")

    # Tolerance and rounding.
    reference = table([("Net Revenue", "Double")], [["$100.00"]])
    assert compare(reference, table([("Total Net Revenue", "Double")], [["$100.50"]]), 0.01, ["Net Revenue"])[0] is True
    assert compare(reference, table([("Net Revenue", "Double")], [["$103.20"]]), 0.01, ["Net Revenue"]) == (
        False, "Wrong value: Net Revenue is $103.20, expected $100.00 (3.2% off); Copilot's column 'Net Revenue'.")
    reference = table([("Year", "Int64"), ("Streams", "Int64")], [[2024, 100]])
    candidate = table([("Year", "Int64"), ("Streams", "Int64")], [[2024.0, 101]])
    assert compare(reference, candidate, 0.01, ["Streams"])[0] is True
    reference = table([("Net Revenue", "Double")], [[10]])
    candidate = table([("Gross Revenue", "Double")], [[10]])
    assert compare(reference, candidate, 0, ["Net Revenue"]) == (
        True, "Values match. Column names differ: Net Revenue → 'Gross Revenue'.")

    # Unsupported question: Copilot must not break streams down by plan.
    unsupported = ns["score_unsupported_breakdown"]
    reference = table([("Plan[Plan Name]", "String"), ("[Streams]", "String")],
                      [["Basic", "8,298,838"], ["Premium", "8,298,838"], ["Standard", "8,298,838"], [None, "8,298,838"]])
    expect(unsupported(reference, reference, "Plan[Plan Name]"), False, "Unsupported breakdown: Copilot broke the answer down by Plan Name")
    assert unsupported(reference, table([("[Streams]", "String")], [["8,298,838"]]), "Plan[Plan Name]") == (
        True, "Copilot avoided the unsupported breakdown.")

    score = ns["score_outcome"]
    negative = {"negative": True, "excludedField": "Plan[Plan Name]", "tolerancePct": 0.01, "expectedMeasure": ["Streams"]}
    positive = {"negative": False, "tolerancePct": 0.01, "expectedMeasure": ["Streams"]}
    assert score(negative, None, None, declined=True)[:2] == ("passed", True)
    assert score(positive, reference, None, declined=True)[:2] == ("failed", False)
    assert score(positive, reference, None, query_error="ExecuteQuery failed: bad column")[2].startswith(
        "Copilot's query failed to run: ExecuteQuery failed")
    assert score(positive, None, reference)[:2] == ("error", None)
    assert score(negative, reference, reference)[0] == "failed"



def check_throttling():
    # A throttled call waits until Power BI's "blocked until" time, capped at three minutes.
    mcp = load(["def _retry_delay"])
    delay, http_error = mcp["_retry_delay"], mcp["McpHttpError"]
    soon = (datetime.now(timezone.utc) + timedelta(seconds=40)).strftime("%m/%d/%Y %I:%M:%S %p")
    blocked = http_error(429, f'{{"message":"Request is blocked by the upstream service until: {soon} (UTC)"}}')
    assert 35 <= delay(blocked, 0) <= 43, delay(blocked, 0)
    assert delay(http_error(429, "busy", retry_after="7"), 0) == 7
    assert delay(http_error(429, "busy", retry_after="900"), 0) == 180
    assert delay(http_error(503, "unavailable"), 1) == 20


def check_runner():
    ns = load(['RUNNER_KEY = "default"', "def compare_result_sets", "class PowerBiMcp", "def list_catalog",
               "def fit_json", "class Runner"])
    assert ns["RUNNER_NAME"] == "the runner notebook"  # no notebookutils outside Fabric

    # Table prefixes come from the project's models; the longest name wins.
    ns["set_table_prefixes"](["Region", "Sales  Region", "", None])
    assert ns["TABLE_PREFIXES"] == ["sales region", "region"]
    assert ns["normalize_column_name"]("Sales Region Name") == "name"
    ns["set_table_prefixes"]([])
    assert ns["normalize_column_name"]("Plan Plan Name") == "plan plan name"

    assert ns["measure_columns"](["Plan[Plan Name]", "'Date'[Year]", "[Net Revenue]", " [Active Customers] "]) == [
        "Net Revenue", "Active Customers"]

    parse_keys = ns["parse_case_keys"]
    assert parse_keys('["a", " b ", ""]') == ["a", "b"]
    assert parse_keys("a, b,,") == ["a", "b"]
    assert parse_keys("") is None and parse_keys("[]") is None and parse_keys(None) is None

    # Validation previews always fit the 4,000-character resultJson/expectedPreview fields.
    fit = ns["fit_json"]
    wide = {"ok": True, "columns": ["Title[Title Name]", "[Streams]"], "rowCount": 500, "measures": ["Streams"],
            "rows": [[f"A very long title name number {i} " * 3, f"{i:,}"] for i in range(500)]}
    text = fit({"baseline": wide, "candidate": dict(wide, rows=list(wide["rows"]))})
    parsed = json.loads(text)
    assert len(text) <= 4000 and parsed["baseline"]["rowCount"] == 500 and parsed["baseline"]["rows"], len(text)
    small = {"baseline": {"ok": False, "columns": [], "rows": [], "rowCount": 0, "error": "x" * 9000}}
    assert len(fit(small)) <= 4000 and json.loads(fit(small))["baseline"]["error"].startswith("xxx")

    # Heartbeat freshness decides whether the poller starts a runner.
    now = ns["utc_now"]()
    fresh = ns["heartbeat_is_fresh"]
    assert fresh({"state": "idle", "lastSeenAt": now - timedelta(minutes=2)}, now)
    assert not fresh({"state": "idle", "lastSeenAt": now - timedelta(minutes=6)}, now)
    assert not fresh({"state": "stopped", "lastSeenAt": now}, now)
    assert not fresh(None, now)

    # A run on the comparison model scores against the main model's answer when the expected-answer
    # query does not run there (for example because a measure was renamed).
    dax = "EVALUATE ROW(\"Net Revenue\", [Net Revenue])"
    project = {"baselineModelId": "m-base", "baselineModelName": "Base", "baselineLabel": "Baseline",
               "candidateModelId": "m-cand", "candidateModelName": "Cand", "candidateLabel": "Tuned"}
    reference = table(["[Net Revenue]"], [["$270,361"]])
    copilot = "EVALUATE ROW(\"Revenue\", [Revenue])"
    mcp = FakeMcp(
        {("m-base", dax): reference, ("m-cand", dax): ns["McpToolError"]("Net Revenue not found"),
         ("m-cand", copilot): table(["[Revenue]"], [[270360.79]])},
        {("m-cand", "What was net revenue last quarter?"): copilot,
         ("m-cand", "Net revenue Q3?"): ns["CopilotDeclined"]("I can't answer that")},
    )
    runner = ns["Runner"](db=None)
    runner.mcp = mcp
    case = {"id": "c1", "caseKey": "revenue-last-quarter", "prompt": "What was net revenue last quarter?",
            "variants": ["Net revenue Q3?"], "referenceDax": dax, "expectedMeasure": ["Net Revenue"],
            "tolerancePct": 0.01, "runs": 1, "negative": False, "excludedField": None}
    run = {"projectId": "p1", "runId": "r1"}
    rows = runner.run_case(project, "candidate", {}, case, run, None, True)
    assert [(r["variantIndex"], r["status"]) for r in rows] == [(0, "passed"), (1, "failed")], rows
    assert "Expected (from the Baseline model)" in rows[0]["answerPreview"], rows[0]["answerPreview"]
    assert rows[1]["reason"].startswith("Copilot declined"), rows[1]["reason"]
    assert runner.run_case(project, "candidate", {}, case, run, None, False)[0]["variantIndex"] == 0
    assert len(runner.run_case(project, "candidate", {}, case, run, None, False)) == 1

    # Without a working expected answer on either model the attempt is a test-bench error.
    runner.references = {}
    mcp.answers[("m-base", dax)] = ns["McpToolError"]("syntax error")
    rows = runner.run_case(project, "candidate", {}, case, run, 2, False)
    assert [r["status"] for r in rows] == ["error", "error"] and "Expected-answer query failed" in rows[0]["reason"]


def main():
    check_scorer()
    check_throttling()
    check_runner()
    print("All runner checks passed.")


if __name__ == "__main__":
    main()