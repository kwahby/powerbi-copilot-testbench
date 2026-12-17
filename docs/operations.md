# Running and maintaining the bench

## First use

Open the app from its Fabric workspace item. The Fabric-hosted sign-in is
preferable to a direct static-hosting link, especially where browsers block
sign-in popups.

Choose **New project**, then **Refresh list**. That adds a catalog request to the
database, not a browser-side request under your Power BI identity. The runner
lists ordinary workspaces and semantic models it can access. Initially the list
can be empty until the runner processes this request. All Workspaces remains
the default; personal workspaces and workspaces with no discoverable models
are not shown. Discovery is not a guarantee of Build/query permission.

Pick two models in one workspace. After the runner reads their schemas, define
test cases with expected DAX. Exact model names are not required by the app;
the chosen IDs are saved with the project. Renamed or removed fields can make
the expected DAX fail and must be reviewed.

## Test cases and expected answers

A case contains its primary prompt, alternative wordings, reference DAX,
expected measure names, tolerance, repeats, pass threshold, and inclusion flag.
Mark cases included in runs only after reviewing their ground truth.
The **Re-check all** action is for manual troubleshooting; routine save/import
already queues checks, and unchecked cases are checked before running.

Expected DAX executes against each model being tested. If it cannot execute
on the candidate, the runner can fall back to the baseline reference and
records that fact. This assumes comparable data and calculations. It is not a
general equivalence checker for models with different business definitions.

Numbers use relative tolerance (`0.01` means 1%) plus the precision implied by
formatted values. Missing groups or extra rows are failures even when some
individual numbers match. A case passes when its passed fraction meets its
threshold: `0.67` requires at least 7 of 9, not 6 of 9.

A negative case declares an unsupported breakdown and the excluded field.
Use it to check that Copilot declines/explains the limitation rather than
inventing a relationship. Review the result, not only its score.

Import/export uses JSON. The top-level object is
`{"version": 2, "cases": [...]}`; a bare array is also accepted.
`app/packages/frontend/src/data/sample-project.json` is a complete example.
The extra `project` field in that sample is ignored by case import.
Imports update cases by `caseKey`; export a copy before bulk changes.

## Running and reviewing

Queue a run from **Runs**, choosing the model side(s), wordings and repeat
count. Start with one case, main wording only, one attempt per model.
Queued work is picked up according to the displayed schedule. While awake,
the runner polls every 15 seconds. The app polls active state every 8 seconds
while its tab is visible and fetches result changes as cases finish.

Cancel requests through the app; the runner observes cancellation at its
checkpoints, not by interrupting an in-flight model request. Do not start a
second runner to make an already running request go faster.

Review individual attempts and distinguish:

- **Copilot failure:** wrong table/value, unsupported answer, or generated DAX
  that the model cannot execute.
- **Bench/setup error:** authentication, unavailable endpoint, or invalid
  expected-answer DAX. Fix the setup/reference before judging the model.

Wording suggestions are deterministic rules based on the failure class and
simple parsing of the reference DAX. **Add as wording** saves another prompt;
it does not repair the original result, change the semantic model, or prove
the new prompt will pass. Use the prep log to record manual model changes,
then rerun the same reviewed cases.

## Upgrading

Use the same tenant, workspace and app name for an in-place upgrade.
Deploying to another workspace should use a separate clone to avoid mixing
local deployment state.

1. Disable the poller notebook's schedules in Fabric and wait for active runs
   and the runner's idle window to finish.
2. Export any cases you want to preserve and review changes to SQL entities.
   The deploy script is not a database backup or migration rollback system.
3. Rerun the deployment command with the desired catalog/schedule settings.
   Omit `--with-sample` to leave sample data and model preparation untouched.
4. Read back the schedules, open the app and check its heartbeat and a small run.

The deploy script modifies uploaded notebook definitions, not source notebook
settings. It writes ignored `.env.production.local` and Rayfin deployment
records. Rayfin may append a hosting redirect URI to `app/rayfin/rayfin.yml`.
Keep that deployment-specific URI local; remove it from any public commit.
`--skip-app` leaves the currently deployed frontend unchanged, including its
schedule hint and sample IDs.

The script stops on missing SQL configuration, inactive capacity, ambiguous
resource names, failed operations or failed schedule read-back. If an HTTP write
times out, it may have succeeded. Inspect Fabric before retrying; the script
does not blindly repeat uncertain create/update requests.

## Troubleshooting

| Symptom | Check |
|---|---|
| Runner asleep / refresh waiting | Capacity is active, poller schedules are enabled and in their time window, end date has not passed, and no notebook job failed. Run the runner manually outside the schedule window. |
| Only one workspace | Current deployed `CATALOG_WORKSPACE_IDS`, runner identity and its permissions; then refresh the catalog. `[]` means All Workspaces. |
| SQL login or missing database | Azure and Rayfin account/tenant match; notebook owner has access to the app database; deployed SQL server/database settings point at the app's database. |
| MCP authorization or tool missing | Tenant endpoint setting, Build permission, supported region, Copilot configuration and compatibility with the earlier consumption MCP endpoint. Fabric IQ is not a drop-in replacement for this runner's `GenerateQuery` contract. |
| Wrong expected answer | Review the DAX, data refresh time, selected models and reference fallback. Do not change the scorer to hide incorrect ground truth. |
| Query failed | Inspect the stored generated DAX. Syntax errors can originate in query generation; the runner sends that DAX unchanged. |
| No progress in a hidden browser tab | Polling pauses when the tab is hidden. Bring it to the foreground. |
| Access error on a discovered model | Catalog visibility does not imply Build permission. Test under the runner identity. |
| Script fails on package installation | Use supported Node/Python versions and check access to the public npm registry and PyPI (or a proxy that mirrors them). Keep the lockfile; Rayfin 2.1.0 does not require an npm token. |

For notebook diagnostics, set `mode = "diagnose"` and leave
`diagnose_generate = False`. It checks SQL, the catalog and MCP, and executes
`EVALUATE ROW("ok", 1)` on the first discovered model when available.
Read the diagnostic JSON: a completed notebook job can still report
`appDatabase.ok = false` or `mcp.ok = false`. It does not generate a prompt by
default. With All Workspaces it can inspect a model outside the app workspace,
so run it only under an appropriate identity.

## Pausing and cleanup

Disable poller schedules to stop automatic pickup. Wait for in-flight work to
finish and explicitly pause the capacity in Azure if you want to stop compute
billing. Data/storage charges can remain. The deployment never changes a
capacity's power state.

Deleting a project in the app queues removal of its cases/results; it does not
delete semantic models. Deleting a dedicated verification workspace in Fabric
removes the app, notebooks, SQL database, sample lakehouse and models together.
Only delete a workspace after confirming it contains no shared/user artifacts.
