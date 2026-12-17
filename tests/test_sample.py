"""Generate the actual sample and both model definitions in a temporary directory."""

import importlib.util
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import pyarrow.compute as pc
import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("build_model", ROOT / "sample" / "build_model.py")
model = importlib.util.module_from_spec(spec)
spec.loader.exec_module(model)


def main():
    with tempfile.TemporaryDirectory(prefix="copilot-sample-check-") as directory:
        output = Path(directory)
        generated = subprocess.run(
            [sys.executable, str(ROOT / "sample" / "generate_data.py"), "--out", str(output / "data")],
            check=True, capture_output=True, text=True,
        )
        summary = json.loads(generated.stdout)
        assert summary["_checks"]["net_revenue_total"] == 2180101.98
        assert summary["_checks"]["gross_revenue_total"] == 2379839.11
        assert summary["_checks"]["streams_total"] == 8298838
        data = {path.stem: pq.read_table(path) for path in (output / "data").glob("*.parquet")}
        assert len(data) == 7
        assert pc.count_distinct(data["fact_subscription_billing"]["customer_key"]).as_py() == 14427
        assert pc.max(data["fact_viewing_daily"]["viewing_date"]).as_py().isoformat() == "2026-11-30"

        for variant in ("baseline", "tuned"):
            folder = output / variant
            model.build("11111111-2222-3333-4444-555555555555",
                        "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", folder, variant)
            expression = (folder / "definition" / "expressions.tmdl").read_text()
            assert "11111111-2222-3333-4444-555555555555/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" in expression
            for table in (folder / "definition" / "tables").glob("*.tmdl"):
                text = table.read_text()
                entity = re.search(r"entityName: (\w+)", text).group(1)
                assert entity in data, entity
                assert "schemaName:" not in text
                for column in re.findall(r"sourceColumn: (\w+)", text):
                    assert column in data[entity].column_names, (entity, column)

        baseline = output / "baseline" / "definition"
        tuned = output / "tuned" / "definition"
        for table in (baseline / "tables").glob("*.tmdl"):
            stripped = lambda text: "\n".join(line for line in text.splitlines()
                                              if not line.lstrip().startswith("///"))
            assert stripped(table.read_text()) == stripped((tuned / "tables" / table.name).read_text()), table.name
        assert (baseline / "relationships.tmdl").read_text() == (tuned / "relationships.tmdl").read_text()
        assert not (baseline / "cultures").exists()
        assert "CustomInstructions" in (tuned / "cultures" / "en-US.tmdl").read_text()
        cases = json.loads((ROOT / "app" / "packages" / "frontend" / "src" / "data" / "sample-project.json").read_text())
        measures = set()
        for table in (baseline / "tables").glob("*.tmdl"):
            measures.update(re.findall(r"measure '([^']+)' =", table.read_text()))
        assert len(cases["cases"]) == 8
        for case in cases["cases"]:
            assert set(case["expectedMeasures"]).issubset(measures), case["caseKey"]
        print("Sample data, equivalent model calculations, and case measures checked.")


if __name__ == "__main__":
    main()
