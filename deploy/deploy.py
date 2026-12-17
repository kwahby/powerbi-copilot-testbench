"""Deploy the Copilot Test Bench to a Microsoft Fabric workspace.

One command sets up everything:
  1. the workspace (created on --capacity-id when it does not exist),
  2. optionally the Contoso Media sample: a lakehouse with synthetic data and two Direct Lake semantic models
     ("Contoso Media - Baseline" and "Contoso Media - Tuned"),
  3. the runner and queue poller notebooks,
  4. the app (a Fabric app item with its SQL database, deployed with the Rayfin CLI),
  5. the poller schedule, and
  6. one runner session so the app answers right away.

Re-running updates matching items; stop the runner and poller first. Example:

  python deploy/deploy.py --workspace "Copilot Test Bench" --capacity-id <capacity guid> --with-sample

Prerequisites (see README.md): Azure CLI signed in (`az login`), Node.js 22 or 24, Python 3.12+, and the
Rayfin CLI signed in (`cd app && npx rayfin login`).
"""

from __future__ import annotations

import argparse
import base64
import importlib.util
import json
import platform
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import date
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
import settings as cfg  # noqa: E402

try:
    import requests
    from azure.identity import AzureCliCredential
except ImportError:  # pragma: no cover - message for a missing `pip install`
    sys.exit("Missing Python packages. Run: python -m pip install -r deploy/requirements.txt")

ROOT = Path(__file__).resolve().parents[1]
APP_DIR = ROOT / "app"
FRONTEND_ENV = APP_DIR / "packages" / "frontend" / ".env.production.local"
RAYFIN_YML = APP_DIR / "rayfin" / "rayfin.yml"
RAYFIN_DEPLOYMENTS = APP_DIR / "rayfin" / ".deployments.json"
NOTEBOOKS = ROOT / "notebooks"
SAMPLE = ROOT / "sample"

FABRIC_API = "https://api.fabric.microsoft.com/v1"
PBI_API = "https://api.powerbi.com/v1.0/myorg"
ONELAKE = "https://onelake.dfs.fabric.microsoft.com"
SCOPES = {
    "fabric": "https://api.fabric.microsoft.com/.default",
    "pbi": "https://analysis.windows.net/powerbi/api/.default",
    "storage": "https://storage.azure.com/.default",
}

RUNNER = "nb_copilot_test_runner"
POLLER = "nb_copilot_queue_poller"
NOTEBOOK_DESCRIPTIONS = {
    RUNNER: "Copilot Test Bench: runs the app's queued requests (model lists, expected-answer checks, Copilot test runs).",
    POLLER: f"Copilot Test Bench: starts {RUNNER} when the app has queued work and the runner is asleep.",
}
SAMPLE_LAKEHOUSE = "lh_contoso_media"
SAMPLE_TABLES = ["dim_date", "dim_region", "dim_plan", "dim_customer", "dim_title",
                 "fact_subscription_billing", "fact_viewing_daily"]
UPLOAD_CHUNK = 8 * 1024 * 1024


class DeployError(RuntimeError):
    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


def step(message: str) -> None:
    print(f"\n==> {message}", flush=True)


def info(message: str) -> None:
    print(f"    {message}", flush=True)


# --------------------------------------------------------------------------- Fabric REST client


class Fabric:
    def __init__(self, tenant_id: str | None) -> None:
        self.credential = AzureCliCredential(tenant_id=tenant_id) if tenant_id else AzureCliCredential()
        self._tokens: dict[str, object] = {}

    def token(self, audience: str) -> str:
        cached = self._tokens.get(audience)
        if cached is None or cached.expires_on - time.time() < 300:
            try:
                cached = self.credential.get_token(SCOPES[audience])
            except Exception as error:  # azure-identity raises several types here
                raise DeployError(f"Could not get an Azure CLI token ({audience}). Run `az login` first. {error}") from error
            self._tokens[audience] = cached
        return cached.token

    def request(self, method: str, url: str, audience: str = "fabric", retries: int = 4, **kwargs) -> requests.Response:
        headers = {"Authorization": f"Bearer {self.token(audience)}", **kwargs.pop("headers", {})}
        safe_to_retry = method.upper() in {"GET", "HEAD"}
        for attempt in range(retries + 1):
            try:
                response = requests.request(method, url, headers=headers, timeout=300, **kwargs)
            except (requests.ConnectionError, requests.Timeout) as error:
                if not safe_to_retry or attempt == retries:
                    raise DeployError(
                        f"{method} {url.split('?')[0]} could not be confirmed. "
                        "Inspect the resource before retrying a write; it may already have succeeded."
                    ) from error
                time.sleep(5 * (attempt + 1))
                continue
            if (response.status_code == 429 or (safe_to_retry and response.status_code >= 500)) and attempt < retries:
                time.sleep(min(int(response.headers.get("Retry-After") or 10), 60))
                continue
            break
        if response.status_code >= 400:
            raise DeployError(f"{method} {url.split('?')[0]} failed with {response.status_code}: {response.text[:800]}",
                              response.status_code)
        return response

    def get_all(self, url: str, audience: str = "fabric") -> list[dict]:
        values: list[dict] = []
        while url:
            body = self.request("GET", url, audience).json()
            values += body.get("value", [])
            url = body.get("continuationUri")
        return values

    def wait(self, response: requests.Response, what: str, timeout_s: int = 1800) -> None:
        """Wait for a long-running Fabric operation (202 + Location)."""
        if response.status_code != 202:
            return
        location = response.headers.get("Location")
        if not location:
            operation_id = response.headers.get("x-ms-operation-id")
            if not operation_id:
                raise DeployError(f"{what} was accepted, but no operation URL was returned. "
                                  "Completion is unknown; inspect Fabric before retrying.")
            location = f"{FABRIC_API}/operations/{operation_id}"
        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            time.sleep(int(response.headers.get("Retry-After") or 3))
            response = self.request("GET", location)
            state = response.json()
            status = state.get("status")
            if status == "Succeeded":
                return
            if status in {"Failed", "Undefined", "Cancelled"}:
                raise DeployError(f"{what} failed: {json.dumps(state.get('error') or state)[:800]}")
            if status not in {"NotStarted", "Running"}:
                raise DeployError(f"{what} returned an unrecognized operation state: {status!r}.")
        raise DeployError(f"{what} did not finish within {timeout_s // 60} minutes.")


def retry(action, what: str, attempts: int = 8, delay_s: int = 15):
    """For calls that fail for a short while after an item is created."""
    for attempt in range(1, attempts + 1):
        try:
            return action()
        except DeployError as error:
            if error.status != 404 or attempt == attempts:
                raise
            info(f"{what} is not ready yet ({str(error)[:120]}...); retrying in {delay_s}s.")
            time.sleep(delay_s)


def find_item(fabric: Fabric, workspace_id: str, item_type: str, name: str) -> dict | None:
    items = fabric.get_all(f"{FABRIC_API}/workspaces/{workspace_id}/items?type={item_type}")
    return next((item for item in items if item["displayName"] == name), None)


def upsert_item(fabric: Fabric, workspace_id: str, item_type: str, name: str, definition: dict,
                description: str) -> str:
    existing = find_item(fabric, workspace_id, item_type, name)
    if existing:
        response = fabric.request("POST", f"{FABRIC_API}/workspaces/{workspace_id}/items/{existing['id']}/updateDefinition",
                                  json={"definition": definition})
        fabric.wait(response, f"Updating {name}")
        info(f"Updated {item_type} '{name}'.")
        return existing["id"]
    response = fabric.request("POST", f"{FABRIC_API}/workspaces/{workspace_id}/items", json={
        "displayName": name, "type": item_type, "description": description, "definition": definition})
    fabric.wait(response, f"Creating {name}")
    if response.status_code == 201:
        item_id = response.json()["id"]
    else:
        item = retry(lambda: find_item(fabric, workspace_id, item_type, name) or _missing(name), f"{name}", 6, 5)
        item_id = item["id"]
    info(f"Created {item_type} '{name}'.")
    return item_id


def _missing(name: str):
    raise DeployError(f"{name} is not listed yet", 404)


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


# --------------------------------------------------------------------------- local tools


def tool(name: str) -> str:
    path = shutil.which(name)
    if not path:
        hints = {"npm": "Install Node.js 22 or 24.", "npx": "Install Node.js 22 or 24.",
                 "az": "Install the Azure CLI and run `az login`."}
        raise DeployError(f"`{name}` was not found on PATH. {hints.get(name, '')}")
    return path


def run(command: list[str], cwd: Path, capture: bool = False) -> subprocess.CompletedProcess:
    result = subprocess.run(command, cwd=cwd, text=True, capture_output=capture, encoding="utf-8", errors="replace")
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "")[-1500:] if capture else "See the output above."
        shown = " ".join([Path(command[0]).stem, *command[1:3]])
        raise DeployError(f"`{shown} ...` failed with exit code {result.returncode}. {detail}")
    return result


def az_tenant() -> str:
    result = run([tool("az"), "account", "show", "--query", "tenantId", "--output", "tsv"], ROOT, capture=True)
    tenant = result.stdout.strip()
    if not cfg.GUID.fullmatch(tenant):
        raise DeployError("Could not determine the Azure CLI tenant. Run `az login --tenant <tenant-id>` first.")
    return tenant


def detect_time_zone() -> str:
    """The Windows time zone ID Fabric schedules use; UTC when it cannot be read."""
    if platform.system() == "Windows":
        try:
            result = subprocess.run(["tzutil", "/g"], capture_output=True, text=True, timeout=10)
            if result.returncode == 0 and result.stdout.strip():
                return result.stdout.strip()
        except OSError:
            pass
    return "UTC"


def ensure_node_modules() -> None:
    if (APP_DIR / "node_modules" / ".bin").exists():
        return
    step("Installing the app's npm packages (npm ci)")
    run([tool("npm"), "ci", "--no-audit", "--no-fund"], APP_DIR)


def rayfin_login(tenant_id: str | None) -> None:
    result = subprocess.run([tool("npx"), "rayfin", "login", "status", "--json"], cwd=APP_DIR,
                            capture_output=True, text=True, encoding="utf-8", errors="replace")
    status = {}
    for line in reversed(result.stdout.splitlines()):
        if line.strip().startswith("{"):
            try:
                status = json.loads(line)
            except json.JSONDecodeError:
                pass
            break
    if result.returncode != 0 or status.get("status") != "ok":
        raise DeployError("The Rayfin CLI is not signed in. Run `npx rayfin login` in the app folder, then run "
                          "this script again.")
    if tenant_id and status.get("tenant") and status["tenant"].lower() != tenant_id.lower():
        raise DeployError(f"The Rayfin CLI is signed in to tenant {status['tenant']}, but this deployment targets "
                          f"{tenant_id}. Run `npx rayfin login --tenant {tenant_id}` in the app folder.")


# --------------------------------------------------------------------------- deployment steps


def resolve_workspace(fabric: Fabric, args) -> dict:
    step("Workspace")
    if args.capacity_id:
        require_active_capacity(fabric, args.capacity_id)
    if args.workspace_id:
        workspace = fabric.request("GET", f"{FABRIC_API}/workspaces/{args.workspace_id}").json()
    else:
        matches = [w for w in fabric.get_all(f"{FABRIC_API}/workspaces")
                   if w.get("displayName") == args.workspace and w.get("type") == "Workspace"]
        if len(matches) > 1:
            raise DeployError("More than one workspace matches this name. Use --workspace-id.")
        workspace = matches[0] if matches else None
        if workspace is None:
            if not args.capacity_id:
                raise DeployError(f"Workspace '{args.workspace}' was not found. Pass --capacity-id to create it.")
            workspace = fabric.request("POST", f"{FABRIC_API}/workspaces", json={
                "displayName": args.workspace, "capacityId": args.capacity_id,
                "description": "Copilot Test Bench: automated Power BI Copilot tests."}).json()
            info(f"Created workspace '{args.workspace}'.")
    if not workspace.get("capacityId"):
        if not args.capacity_id:
            raise DeployError("The workspace is not on a Fabric capacity. Pass --capacity-id to assign one.")
        response = fabric.request("POST", f"{FABRIC_API}/workspaces/{workspace['id']}/assignToCapacity",
                                  json={"capacityId": args.capacity_id})
        fabric.wait(response, "Assigning the capacity")
        workspace = fabric.request("GET", f"{FABRIC_API}/workspaces/{workspace['id']}").json()
        if workspace.get("capacityId") != args.capacity_id:
            raise DeployError("The capacity assignment has not been confirmed. Inspect the workspace before retrying.")
        info("Assigned the workspace to the capacity.")
    elif args.capacity_id and workspace["capacityId"].lower() != args.capacity_id.lower():
        raise DeployError("The workspace uses a different capacity than --capacity-id. Nothing was reassigned.")
    if not args.capacity_id:
        require_active_capacity(fabric, workspace["capacityId"])
    info(f"{workspace['displayName']} ({workspace['id']})")
    return workspace


def require_active_capacity(fabric: Fabric, capacity_id: str) -> None:
    capacity = fabric.request("GET", f"{FABRIC_API}/capacities/{capacity_id}").json()
    if capacity.get("state") != "Active":
        raise DeployError(f"Capacity '{capacity.get('displayName', capacity_id)}' is not active "
                          f"(state: {capacity.get('state')}). Resume it explicitly before deploying.")


def require_idle_notebooks(fabric: Fabric, workspace_id: str) -> None:
    for name in (RUNNER, POLLER):
        notebook = find_item(fabric, workspace_id, "Notebook", name)
        if notebook:
            jobs = fabric.get_all(f"{FABRIC_API}/workspaces/{workspace_id}/items/{notebook['id']}/jobs/instances")
            if any(job.get("status") in {"NotStarted", "InProgress"} for job in jobs):
                raise DeployError(f"'{name}' is active. Wait for it to finish and disable the poller schedule "
                                  "before redeploying; this script does not interrupt work.")


def upload_file(fabric: Fabric, workspace_id: str, item_id: str, relative_path: str, data: bytes) -> None:
    url = f"{ONELAKE}/{workspace_id}/{item_id}/{relative_path}"
    headers = {"x-ms-version": "2023-11-03"}
    fabric.request("PUT", f"{url}?resource=file", "storage", headers=headers)
    position = 0
    for start in range(0, len(data), UPLOAD_CHUNK):
        chunk = data[start:start + UPLOAD_CHUNK]
        fabric.request("PATCH", f"{url}?action=append&position={position}", "storage", data=chunk,
                       headers={**headers, "Content-Type": "application/octet-stream"})
        position += len(chunk)
    fabric.request("PATCH", f"{url}?action=flush&position={position}", "storage", headers=headers)


def refresh_model(fabric: Fabric, workspace_id: str, model_id: str, name: str) -> None:
    url = f"{PBI_API}/groups/{workspace_id}/datasets/{model_id}/refreshes"
    response = retry(lambda: fabric.request("POST", url, "pbi", json={"type": "full"}),
                     f"Refreshing {name}", 8, 15)
    location = response.headers.get("Location")
    request_id = urlparse(location).path.rstrip("/").rsplit("/", 1)[-1] if location else response.headers.get("x-ms-request-id")
    if not request_id:
        raise DeployError(f"Refresh for {name} was submitted without a request ID. Inspect refresh history before retrying.")
    deadline = time.monotonic() + 20 * 60
    while time.monotonic() < deadline:
        time.sleep(5)
        history = fabric.request("GET", url, "pbi").json().get("value") or []
        current = next((entry for entry in history if entry.get("requestId") == request_id), {})
        status = current.get("status")
        if status == "Completed":
            info(f"Refreshed '{name}'.")
            return
        if status in {"Failed", "Disabled", "Cancelled"}:
            raise DeployError(f"Refreshing {name} failed: {current.get('serviceExceptionJson') or current}")
    raise DeployError(f"Refreshing {name} did not finish within 20 minutes.")


def load_build_model():
    spec = importlib.util.spec_from_file_location("sample_build_model", SAMPLE / "build_model.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def deploy_sample(fabric: Fabric, workspace: dict) -> dict:
    step("Sample: Contoso Media data and semantic models")
    ws = workspace["id"]
    lakehouse = find_item(fabric, ws, "Lakehouse", SAMPLE_LAKEHOUSE)
    if lakehouse is None:
        response = fabric.request("POST", f"{FABRIC_API}/workspaces/{ws}/lakehouses", json={
            "displayName": SAMPLE_LAKEHOUSE, "description": "Copilot Test Bench sample: synthetic Contoso Media data."})
        fabric.wait(response, "Creating the sample lakehouse")
        lakehouse = retry(lambda: find_item(fabric, ws, "Lakehouse", SAMPLE_LAKEHOUSE) or _missing(SAMPLE_LAKEHOUSE),
                          "The lakehouse", 6, 5)
        info(f"Created lakehouse '{SAMPLE_LAKEHOUSE}'.")
    lakehouse_id = lakehouse["id"]

    with tempfile.TemporaryDirectory(prefix="copilot-testbench-") as tmp:
        tmp_dir = Path(tmp)
        info("Generating synthetic data...")
        result = run([sys.executable, str(SAMPLE / "generate_data.py"), "--out", str(tmp_dir / "data")], ROOT,
                     capture=True)
        checks = json.loads(result.stdout).get("_checks", {})
        info(f"Net revenue total {checks.get('net_revenue_total'):,}; streams {checks.get('streams_total'):,}.")

        for table in SAMPLE_TABLES:
            data = (tmp_dir / "data" / f"{table}.parquet").read_bytes()
            retry(lambda: upload_file(fabric, ws, lakehouse_id, f"Files/raw/{table}.parquet", data),
                  "OneLake", 8, 15)
        info(f"Uploaded {len(SAMPLE_TABLES)} Parquet files to Files/raw.")
        for table in SAMPLE_TABLES:
            def load(table=table):
                response = fabric.request("POST", f"{FABRIC_API}/workspaces/{ws}/lakehouses/{lakehouse_id}/tables/{table}/load",
                                          json={"relativePath": f"Files/raw/{table}.parquet", "pathType": "File",
                                                "mode": "Overwrite", "formatOptions": {"format": "Parquet"}})
                fabric.wait(response, f"Loading {table}")
            retry(load, f"Loading {table}", 6, 20)
        info(f"Loaded {len(SAMPLE_TABLES)} Delta tables.")

        build_model = load_build_model()
        model_ids = {}
        for variant in ("baseline", "tuned"):
            name = build_model.VARIANTS[variant]["displayName"]
            out = tmp_dir / f"{variant}.SemanticModel"
            build_model.build(ws, lakehouse_id, out, variant)
            parts = [{"path": path.relative_to(out).as_posix(), "payload": b64(path.read_bytes()),
                      "payloadType": "InlineBase64"} for path in sorted(out.rglob("*")) if path.is_file()]
            description = ("Contoso Media sample without Prep data for AI." if variant == "baseline" else
                           "Contoso Media sample with Prep data for AI: descriptions, synonyms and AI instructions.")
            model_ids[variant] = upsert_item(fabric, ws, "SemanticModel", name, {"format": "TMDL", "parts": parts},
                                             description)
            refresh_model(fabric, ws, model_ids[variant], name)

    return {"workspaceId": ws, "workspaceName": workspace["displayName"],
            "baselineModelId": model_ids["baseline"], "candidateModelId": model_ids["tuned"]}


def existing_sample(fabric: Fabric, workspace: dict) -> dict | None:
    """Keep offering the sample project on redeploys without --with-sample."""
    models = {item["displayName"]: item["id"] for item in
              fabric.get_all(f"{FABRIC_API}/workspaces/{workspace['id']}/items?type=SemanticModel")}
    variants = load_build_model().VARIANTS
    baseline, tuned = models.get(variants["baseline"]["displayName"]), models.get(variants["tuned"]["displayName"])
    if not (baseline and tuned):
        return None
    return {"workspaceId": workspace["id"], "workspaceName": workspace["displayName"],
            "baselineModelId": baseline, "candidateModelId": tuned}


def notebook_sources(app_name: str, catalog: list[str], sql: tuple[str, str] | None) -> dict[str, str]:
    server, database = sql or ("", "")
    common = {"APP_NAME": app_name, "APP_SQL_SERVER": server, "APP_SQL_DATABASE": database}
    runner = (NOTEBOOKS / RUNNER / "notebook-content.py").read_text(encoding="utf-8")
    poller = (NOTEBOOKS / POLLER / "notebook-content.py").read_text(encoding="utf-8")
    return {
        RUNNER: cfg.apply_settings(runner, {**common, "CATALOG_WORKSPACE_IDS": catalog}),
        POLLER: cfg.apply_settings(poller, {**common, "RUNNER_NOTEBOOK": RUNNER}),
    }


def deploy_notebooks(fabric: Fabric, workspace_id: str, sources: dict[str, str]) -> dict[str, str]:
    ids = {}
    for name, source in sources.items():
        definition = {"format": "fabricGitSource", "parts": [
            {"path": "notebook-content.py", "payload": b64(source.encode("utf-8")), "payloadType": "InlineBase64"}]}
        ids[name] = upsert_item(fabric, workspace_id, "Notebook", name, definition, NOTEBOOK_DESCRIPTIONS[name])
    return ids


def write_frontend_env(workspace_id: str, runner_id: str, hint: str, sample: dict | None) -> None:
    values = {
        "VITE_RUNNER_NOTEBOOK_NAME": RUNNER,
        "VITE_RUNNER_NOTEBOOK_URL": cfg.notebook_url(workspace_id, runner_id),
        "VITE_RUNNER_SCHEDULE_HINT": cfg.env_label(hint),
    }
    if sample:
        values.update({
            "VITE_SAMPLE_WORKSPACE_ID": sample["workspaceId"],
            "VITE_SAMPLE_WORKSPACE_NAME": cfg.env_label(sample["workspaceName"]),
            "VITE_SAMPLE_BASELINE_MODEL_ID": sample["baselineModelId"],
            "VITE_SAMPLE_CANDIDATE_MODEL_ID": sample["candidateModelId"],
        })
    FRONTEND_ENV.write_text(cfg.env_file(values), encoding="utf-8", newline="\n")
    info(f"Wrote {FRONTEND_ENV.relative_to(ROOT).as_posix()}.")


def deploy_app(args, workspace_id: str) -> dict:
    step(f"App: '{args.app_name}' (Rayfin CLI)")
    for attempt in (1, 2):
        before = RAYFIN_YML.read_bytes()
        command = [tool("npx"), "rayfin", "up", "--workspace-id", workspace_id,
                   "--item-name", args.app_name]
        if args.tenant_id:
            command += ["--tenant", args.tenant_id]
        if args.yes:
            command.append("--yes")
        run(command, APP_DIR)
        if RAYFIN_YML.read_bytes() == before or attempt == 2:
            break
        info("Rayfin added the app's address to rayfin/rayfin.yml (allowedRedirectUris); deploying again to apply it.")
    deployments = json.loads(RAYFIN_DEPLOYMENTS.read_text(encoding="utf-8")) if RAYFIN_DEPLOYMENTS.exists() else {}
    record = cfg.deployment_for(deployments, workspace_id, args.app_name)
    if not record:
        raise DeployError("The Rayfin CLI finished but rayfin/.deployments.json has no record for this workspace.")
    return record


def find_app_database(fabric: Fabric, workspace_id: str, app_name: str) -> tuple[str, str]:
    for _ in range(6):
        location = cfg.sql_location(fabric.get_all(f"{FABRIC_API}/workspaces/{workspace_id}/sqlDatabases"), app_name)
        if location:
            return location
        time.sleep(10)
    raise DeployError(f"The SQL database for '{app_name}' was not found. The deployment is incomplete. "
                      "Check the app's data-service deployment before starting the notebooks.")


def set_poller_schedules(fabric: Fabric, workspace_id: str, poller_id: str, configurations: list[dict]) -> None:
    base = f"{FABRIC_API}/workspaces/{workspace_id}/items/{poller_id}/jobs/RunNotebook/schedules"
    for schedule in fabric.get_all(base):
        fabric.request("DELETE", f"{base}/{schedule['id']}")
    for configuration in configurations:
        fabric.request("POST", base, json={"enabled": True, "configuration": configuration})
    actual = fabric.get_all(base)
    expected = [json.dumps(config, sort_keys=True) for config in configurations]
    observed = [json.dumps({key: schedule.get("configuration", {}).get(key) for key in configurations[0]}, sort_keys=True)
                for schedule in actual] if configurations else []
    if len(actual) != len(configurations) or sorted(observed) != sorted(expected) or any(
        not schedule.get("enabled") for schedule in actual
    ):
        raise DeployError("Poller schedule read-back did not match the requested configuration.")


def start_runner(fabric: Fabric, workspace_id: str, runner_id: str) -> str:
    base = f"{FABRIC_API}/workspaces/{workspace_id}/items/{runner_id}/jobs/instances"
    active = [job for job in fabric.get_all(base) if job.get("status") in {"NotStarted", "InProgress"}]
    if active:
        return "already running"
    response = fabric.request("POST", f"{base}?jobType=RunNotebook",
                              json={"executionData": {"parameters": {"mode": {"value": "queue", "type": "string"}}}})
    location = response.headers.get("Location")
    if not location:
        raise DeployError("The runner start was submitted without a job URL. Inspect notebook run history.")
    job = fabric.request("GET", location).json()
    if job.get("status") in {"Failed", "Cancelled"}:
        raise DeployError(f"The runner failed to start: {job.get('failureReason') or job}")
    return f"submitted (job state: {job.get('status', 'unknown')}); check the app heartbeat to confirm readiness"


# --------------------------------------------------------------------------- main


def parse_args(argv: list[str] | None = None):
    parser = argparse.ArgumentParser(
        description="Deploy the Copilot Test Bench (app, notebooks, poller schedule and optional sample) to Fabric.",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--workspace", help="workspace name; created when missing (needs --capacity-id)")
    target.add_argument("--workspace-id", help="ID of an existing workspace")
    parser.add_argument("--capacity-id", help="Fabric capacity for a new workspace, or for a workspace without one")
    parser.add_argument("--tenant-id", help="Entra tenant ID, when your account can sign in to several tenants")
    parser.add_argument("--app-name", default="Copilot Test Bench", help="display name of the app item and its database")
    parser.add_argument("--with-sample", action="store_true",
                        help="also create the Contoso Media sample (lakehouse, data, Baseline and Tuned models)")
    parser.add_argument("--catalog", default="all",
                        help="models the app can pick from: 'all' workspaces the runner identity can see, "
                             "'workspace' (only this one) or comma-separated workspace IDs")
    parser.add_argument("--poll", choices=cfg.POLL_MODES, default="business-hours",
                        help="when the queue poller checks for work")
    parser.add_argument("--poll-minutes", type=int, default=5, help="minutes between poller checks")
    parser.add_argument("--poll-hours", default="08:00-18:00", help="daily window for --poll business-hours (Mon-Fri)")
    parser.add_argument("--time-zone", help="Windows time zone ID for the schedule (default: this computer's, else UTC)")
    parser.add_argument("--skip-app", action="store_true",
                        help="update only notebooks, schedule and sample; leave the app as deployed")
    parser.add_argument("--no-start-runner", action="store_true", help="do not start a runner session at the end")
    parser.add_argument("--yes", "-y", action="store_true", help="accept the Rayfin CLI's confirmation prompts")
    args = parser.parse_args(argv)
    args.time_zone = args.time_zone or detect_time_zone()
    for name in ("workspace_id", "capacity_id", "tenant_id"):
        value = getattr(args, name)
        if value and not cfg.GUID.fullmatch(value):
            parser.error(f"--{name.replace('_', '-')} must be a GUID.")
    if not args.app_name.strip() or (args.workspace is not None and not args.workspace.strip()):
        parser.error("Workspace and app names cannot be blank.")
    try:  # validate the options before anything is deployed
        cfg.schedule_configurations(args.poll, args.poll_minutes, args.poll_hours, args.time_zone, date.today())
        if args.catalog not in ("all", "workspace"):
            cfg.catalog_workspace_ids(args.catalog, "")
    except ValueError as error:
        parser.error(str(error))
    return args


def main(argv: list[str] | None = None) -> int:
    if sys.version_info < (3, 12):
        raise DeployError("Python 3.12 or later is required.")
    args = parse_args(argv)
    started = time.monotonic()

    step("Checking sign-in")
    args.tenant_id = args.tenant_id or az_tenant()
    fabric = Fabric(args.tenant_id)
    fabric.token("fabric")
    info(f"Azure CLI tenant: {args.tenant_id}")
    if not args.skip_app:
        ensure_node_modules()
        rayfin_login(args.tenant_id)
        info("Rayfin CLI signed in.")

    workspace = resolve_workspace(fabric, args)
    ws = workspace["id"]
    require_idle_notebooks(fabric, ws)
    sample = deploy_sample(fabric, workspace) if args.with_sample else existing_sample(fabric, workspace)
    catalog = cfg.catalog_workspace_ids(args.catalog, ws)

    step("Notebooks")
    sql = find_app_database(fabric, ws, args.app_name) if args.skip_app else None
    notebook_ids = deploy_notebooks(fabric, ws, notebook_sources(args.app_name, catalog, sql))
    hint = cfg.schedule_hint(args.poll, args.poll_minutes, args.poll_hours, args.time_zone, RUNNER)

    deployment = None
    if not args.skip_app:
        write_frontend_env(ws, notebook_ids[RUNNER], hint, sample)
        deployment = deploy_app(args, ws)
        step("Connecting the notebooks to the app's database")
        sql = find_app_database(fabric, ws, args.app_name)
        deploy_notebooks(fabric, ws, notebook_sources(args.app_name, catalog, sql))

    step("Queue poller schedule")
    configurations = cfg.schedule_configurations(args.poll, args.poll_minutes, args.poll_hours, args.time_zone,
                                                 date.today())
    set_poller_schedules(fabric, ws, notebook_ids[POLLER], configurations)
    info(hint if configurations else "No schedule (--poll none).")
    if configurations:
        info(f"The schedule ends on {configurations[0]['endDateTime'][:10]}; run this script again to renew it.")

    runner_state = "not started (--no-start-runner)"
    if not args.no_start_runner:
        step("Starting the runner")
        runner_state = start_runner(fabric, ws, notebook_ids[RUNNER])
        info(f"Runner {runner_state}; it stays awake for 20 minutes after its last request.")

    step(f"Deployment steps finished in {int(time.monotonic() - started) // 60} min "
         f"{int(time.monotonic() - started) % 60} s")
    info(f"Workspace: https://app.fabric.microsoft.com/groups/{ws}")
    if deployment:
        info(f"App:       {deployment.get('fabricDeepLink') or deployment.get('hostingUrl')}")
    info(f"Runner:    {cfg.notebook_url(ws, notebook_ids[RUNNER])}")
    if sample:
        info("Sample:    open the app and choose 'Create the sample project'.")
    info("Next:      follow docs/verification.md; deployment alone does not verify Copilot answers.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except DeployError as error:
        print(f"\nDeployment stopped: {error}", file=sys.stderr)
        sys.exit(1)
    except KeyboardInterrupt:
        sys.exit(130)
